import { Duration, Option } from "effect";
import { Alarm } from "./alarms.ts";
import { RuntimeDefaults } from "./defaults.ts";
import { Releasing } from "./entry-view.ts";
import type { makeReleases } from "./releases.ts";
import {
  type StreamBookmarks,
  type StreamOp,
  targetActorOption,
  targetStoreOption,
} from "./stream-bookmarks.ts";
import type { Tx } from "./tx.ts";
import { actorKey, type CallId, Command } from "./world.ts";
import {
  type ReopenReason,
  StreamPhase,
  type StreamSession,
  StreamTarget,
} from "./stream-world.ts";

const REPAIR_SPILL_THRESHOLD = 1024;

type StreamRelease = ReturnType<typeof makeReleases>;

const targetHostFields = (target: StreamTarget) => ({
  machine: StreamTarget.$is("ActorHolder")(target)
    ? Option.some(target.actor.machine)
    : Option.none<string>(),
  store: StreamTarget.$is("StoreListen")(target)
    ? Option.some(target.listenerId)
    : Option.none<string>(),
});

const collectReleasingCalls = (
  entries: Iterable<readonly [CallId, Releasing]>,
  sessionKey: string,
  into: Set<CallId>,
) => {
  for (const [call, rel] of entries)
    if (Releasing.$is("Stream")(rel) && rel.session === sessionKey) into.add(call);
};

export const makeStreamSessions = (tx: Tx, bookmarks: StreamBookmarks, releases: StreamRelease) => {
  const { setAlarm, clearAlarm } = tx;
  const { readBookmark } = bookmarks;

  const releasingCallsFor = (session: StreamSession) => {
    const found = new Set<CallId>();

    if (StreamTarget.$is("ActorHolder")(session.target)) {
      const byActor = tx.world().releasingByActor.get(actorKey(session.target.actor));

      if (byActor !== undefined) collectReleasingCalls(byActor, session.keyTextKey, found);

      return found;
    }

    collectReleasingCalls(tx.world().releasing, session.keyTextKey, found);

    return found;
  };

  const releasingOf = (session: StreamSession) =>
    Releasing.Stream({
      session: session.keyTextKey,
      actor: targetActorOption(session.target),
      store: targetStoreOption(session.target),
      operation: session.operation,
      keyText: session.keyText,
      since: tx.env.now,
    });

  const releaseActiveCall = (session: StreamSession, call: CallId) =>
    releases.releaseCall(call, releasingOf(session));

  const awaitEndingCall = (session: StreamSession, call: CallId) =>
    releases.awaitCall(call, releasingOf(session));

  const releasePhaseCalls = (session: StreamSession) => {
    StreamPhase.$match(session.phase, {
      Waiting: () => undefined,
      Connecting: ({ call }) => releaseActiveCall(session, call),
      Live: ({ call }) => releaseActiveCall(session, call),
      Repairing: ({ call, catchUpCall }) => {
        releaseActiveCall(session, call);

        if (Option.isSome(catchUpCall)) releaseActiveCall(session, catchUpCall.value);
      },
      Reconnecting: () => undefined,
      Flapping: () => undefined,
      Down: () => undefined,
    });
  };

  const clearSessionAlarms = (session: StreamSession) => {
    const actor = targetActorOption(session.target);

    if (Option.isSome(session.idleDueAt))
      clearAlarm(Alarm.StreamIdle({ session: session.id, actor }));

    if (StreamPhase.$is("Reconnecting")(session.phase) && Option.isSome(session.phase.dueAt))
      clearAlarm(Alarm.StreamReconnect({ session: session.id, actor }));
  };

  const setIdleAlarm = (session: StreamSession, op: StreamOp, useGrace: boolean) => {
    if (Option.isNone(op.idleTimeMs)) return Option.none<number>();

    const baseMs = op.idleTimeMs.value;

    const delayMs = useGrace
      ? Math.max(baseMs, Duration.toMillis(RuntimeDefaults.streamIdleGrace))
      : baseMs;

    const dueAt = tx.env.now + delayMs;

    setAlarm(
      Alarm.StreamIdle({ session: session.id, actor: targetActorOption(session.target) }),
      dueAt,
    );

    return Option.some(dueAt);
  };

  const openSession = (
    session: StreamSession,
    op: StreamOp,
    reopenReason: ReopenReason,
    useGrace = false,
  ) => {
    const waitingCalls = releasingCallsFor(session);

    if (waitingCalls.size > 0) {
      const updated: StreamSession = {
        ...session,
        generation: session.generation + 1,
        idleDueAt: Option.none(),
        idleGraceApplied: useGrace || session.idleGraceApplied,
        latestValue: Option.none(),
        currentValue: Option.none(),
        phase: StreamPhase.Waiting({ releasingCalls: waitingCalls, reopenReason }),
      };

      clearAlarm(
        Alarm.StreamIdle({ session: session.id, actor: targetActorOption(session.target) }),
      );
      clearAlarm(
        Alarm.StreamReconnect({ session: session.id, actor: targetActorOption(session.target) }),
      );
      tx.putStream(updated);

      return updated;
    }

    const call = tx.mint("call");
    const generation = session.generation + 1;
    const bookmark = readBookmark(session.target, session.operation, session.keyText);
    const applyGrace = useGrace || session.idleGraceApplied;
    const idleDueAt = setIdleAlarm(session, op, applyGrace);

    clearAlarm(
      Alarm.StreamReconnect({ session: session.id, actor: targetActorOption(session.target) }),
    );

    const next: StreamSession = {
      ...session,
      generation,
      idleDueAt,
      idleGraceApplied: applyGrace,
      latestValue: Option.none(),
      currentValue: Option.none(),
      phase: StreamPhase.Connecting({ call, awaitingSignal: true }),
    };

    tx.putStream(next);

    const { machine, store } = targetHostFields(session.target);

    tx.command(
      Command.OpenStream({
        session: session.id,
        generation,
        call,
        attempt: session.reconnectAttempt,
        machine,
        store,
        operation: session.operation,
        input: session.input,
        from: bookmark.at,
      }),
    );

    return next;
  };

  const startRepairing = (
    session: StreamSession,
    op: StreamOp,
    call: CallId,
    // FLOW_STATE_ALLOW_UNKNOWN: optional target cursor advertised by Feed.live({ head }).
    targetHead: Option.Option<unknown>,
    initialBuffered: ReadonlyArray<{
      // FLOW_STATE_ALLOW_UNKNOWN: buffered item decoded by stream output Schema at delivery.
      readonly value: unknown;
      // FLOW_STATE_ALLOW_UNKNOWN: buffered item position cursor checked at repair completion.
      readonly pos: Option.Option<unknown>;
    }> = [],
  ) => {
    const bookmark = readBookmark(session.target, session.operation, session.keyText);
    const catchUpCall = tx.mint("call");

    const updated: StreamSession = {
      ...session,
      idleDueAt: setIdleAlarm(session, op, session.idleGraceApplied),
      phase: StreamPhase.Repairing({
        call,
        catchUpCall: Option.some(catchUpCall),
        restartingCatchUp: Option.none(),
        nextCursor: Option.none(),
        through: Option.none(),
        targetHead,
        buffered: initialBuffered,
        overflowed: initialBuffered.length >= REPAIR_SPILL_THRESHOLD,
      }),
    };

    tx.putStream(updated);

    const { machine, store } = targetHostFields(session.target);

    tx.command(
      Command.RunCatchUp({
        session: session.id,
        generation: session.generation,
        call: catchUpCall,
        machine,
        store,
        operation: session.operation,
        input: session.input,
        from: bookmark.at,
        next: Option.none(),
      }),
    );

    return updated;
  };

  return {
    releasingCallsFor,
    releaseActiveCall,
    awaitEndingCall,
    releasePhaseCalls,
    clearSessionAlarms,
    setIdleAlarm,
    openSession,
    startRepairing,
  };
};

export type StreamSessions = ReturnType<typeof makeStreamSessions>;
