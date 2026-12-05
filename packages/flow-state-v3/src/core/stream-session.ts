import { makeStreamFlags } from "./stream-flags.ts";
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
import type { Values } from "./compiled.ts";
import { pick, type Tx } from "./tx.ts";
import { actorKey, type CallId, Command } from "./world.ts";
import {
  type BufferedItem,
  CatchUp,
  type ReopenReason,
  StreamPhase,
  type StreamSession,
  StreamTarget,
} from "./stream-world.ts";

/**
 * How many items a repair buffers before it spills to a fresh catch-up.
 */
export const REPAIR_SPILL_THRESHOLD = 1024;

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

/**
 * Whether a session still takes reports from a call of a generation: only its active call does.
 */
export const sessionAcceptsCall = (
  sessionOpt: Option.Option<StreamSession>,
  call: CallId,
  generation: number,
) =>
  Option.exists(
    sessionOpt,
    (session) =>
      session.generation === generation &&
      StreamPhase.$match(session.phase, {
        Connecting: ({ call: active }) => active === call,
        Live: ({ call: active }) => active === call,
        Repairing: ({ call: active }) => active === call,
        Waiting: () => false,
        Reconnecting: () => false,
        Flapping: () => false,
        Down: () => false,
      }),
  );

export const makeStreamSessions = (tx: Tx, bookmarks: StreamBookmarks, releases: StreamRelease) => {
  const flag = makeStreamFlags(tx);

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

  const releaseCatchUp = (session: StreamSession, catchUp: CatchUp) => {
    if (CatchUp.$is("Running")(catchUp)) releaseActiveCall(session, catchUp.call);
  };

  const releasePhaseCalls = (session: StreamSession) => {
    StreamPhase.$match(session.phase, {
      Waiting: () => undefined,
      Connecting: ({ call }) => releaseActiveCall(session, call),
      Live: ({ call }) => releaseActiveCall(session, call),
      Repairing: ({ call, catchUp }) => {
        releaseActiveCall(session, call);

        releaseCatchUp(session, catchUp);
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
      flag(session.id, "RegistrationChurn");

      return Option.getOrElse(
        Option.fromUndefinedOr(tx.world().streams.get(session.id)),
        () => updated,
      );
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
      pinged: false,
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

  const openFresh = (
    target: StreamTarget,
    op: StreamOp,
    keyText: string,
    input: Values,
    keyTextKey: string,
  ) =>
    openSession(
      {
        id: tx.mint("stream"),
        keyTextKey,
        target,
        operation: op.name,
        contract: op.contract,
        key: pick(input, op.keyFields),
        keyText,
        input,
        generation: 0,
        phase: StreamPhase.Reconnecting({ dueAt: Option.none() }),
        idleDueAt: Option.none(),
        idleGraceApplied: false,
        reconnectAttempt: 0,
        reconnectSeries: Option.none(),
        reconnectCause: Option.none(),
        restoredRetryUsed: false,
        drop: Option.none(),
        failure: Option.none(),
        flags: [],
        pinged: false,
        fills: "Unheard",
        latestValue: Option.none(),
        currentValue: Option.none(),
      },
      op,
      "Initial",
      false,
    );

  const runCatchUp = (session: StreamSession, next: Option.Option<string>) => {
    const call = tx.mint("call");
    const bookmark = readBookmark(session.target, session.operation, session.keyText);
    const { machine, store } = targetHostFields(session.target);

    tx.command(
      Command.RunCatchUp({
        session: session.id,
        generation: session.generation,
        call,
        machine,
        store,
        operation: session.operation,
        input: session.input,
        from: bookmark.at,
        next,
      }),
    );

    return CatchUp.Running({ call });
  };

  const startRepairing = (
    session: StreamSession,
    op: StreamOp,
    call: CallId,
    // FLOW_STATE_ALLOW_UNKNOWN: optional target cursor advertised by Feed.live({ head }).
    targetHead: Option.Option<unknown>,
    initialBuffered: ReadonlyArray<BufferedItem>,
    replacing: Option.Option<CallId>,
  ) => {
    const updated: StreamSession = {
      ...session,
      idleDueAt: setIdleAlarm(session, op, session.idleGraceApplied),
      phase: StreamPhase.Repairing({
        call,
        catchUp: Option.match(replacing, {
          onNone: () => runCatchUp(session, Option.none()),
          onSome: (releasing) => CatchUp.Restarting({ releasing }),
        }),
        nextCursor: Option.none(),
        through: Option.none(),
        targetHead,
        buffered: initialBuffered,
        overflowed: initialBuffered.length >= REPAIR_SPILL_THRESHOLD,
      }),
    };

    tx.putStream(updated);

    return updated;
  };

  const nextCatchUpPage = (
    session: StreamSession,
    fields: Omit<Extract<StreamPhase, { readonly _tag: "Repairing" }>, "_tag" | "catchUp">,
  ) =>
    tx.putStream({
      ...session,
      phase: StreamPhase.Repairing({ ...fields, catchUp: runCatchUp(session, fields.nextCursor) }),
    });

  const catchUpSettled = (session: StreamSession, call: CallId) => {
    if (!StreamPhase.$is("Repairing")(session.phase)) return session;

    const phase = session.phase;

    if (!CatchUp.$is("Running")(phase.catchUp) || phase.catchUp.call !== call) return session;

    const updated: StreamSession = { ...session, phase: { ...phase, catchUp: CatchUp.Idle() } };
    tx.putStream(updated);

    return updated;
  };

  const stillDelivering = (session: StreamSession) => {
    const now = Option.fromUndefinedOr(tx.world().streams.get(session.id));

    return StreamPhase.$match(session.phase, {
      Connecting: ({ call }) => Option.some(call),
      Live: ({ call }) => Option.some(call),
      Repairing: ({ call }) => Option.some(call),
      Waiting: () => Option.none<CallId>(),
      Reconnecting: () => Option.none<CallId>(),
      Flapping: () => Option.none<CallId>(),
      Down: () => Option.none<CallId>(),
    }).pipe(
      Option.flatMap((call) =>
        sessionAcceptsCall(now, call, session.generation) ? now : Option.none(),
      ),
    );
  };

  const catchUpReleased = (session: StreamSession, call: CallId) => {
    if (!StreamPhase.$is("Repairing")(session.phase)) return;

    const phase = session.phase;

    if (!CatchUp.$is("Restarting")(phase.catchUp) || phase.catchUp.releasing !== call) return;

    tx.putStream({
      ...session,
      phase: { ...phase, catchUp: runCatchUp(session, phase.nextCursor) },
    });
  };

  return {
    releasingCallsFor,
    releaseActiveCall,
    releaseCatchUp,
    awaitEndingCall,
    releasePhaseCalls,
    clearSessionAlarms,
    setIdleAlarm,
    openSession,
    openFresh,
    startRepairing,
    nextCatchUpPage,
    catchUpSettled,
    catchUpReleased,
    stillDelivering,
  };
};

export type StreamSessions = ReturnType<typeof makeStreamSessions>;
