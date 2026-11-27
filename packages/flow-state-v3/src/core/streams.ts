import { Option, Result } from "effect";
import { Alarm } from "./alarms.ts";
import type { Change } from "./change.ts";
import { defect } from "./defect.ts";
import { Releasing } from "./entry-view.ts";
import { Act } from "./evidence-of.ts";
import { CallResult, type Input } from "./input.ts";
import { readKeyOf } from "./placings.ts";
import type { makeReleases } from "./releases.ts";
import { FeedFailure } from "./rows.ts";
import {
  isActiveOpenPhase,
  makeStreamBookmarks,
  streamSessionKey,
  type StreamOp,
  type StreamTurnDeliver,
} from "./stream-bookmarks.ts";
import { makeStreamBatches, sessionAcceptsCall } from "./stream-batch.ts";
import { makeStreamDelivery } from "./stream-deliver.ts";
import { makeStreamPlacements } from "./stream-place.ts";
import { makeStreamRefetch } from "./stream-refetch.ts";
import { makeStreamRepair } from "./stream-repair.ts";
import { makeStreamSessions } from "./stream-session.ts";
import { makeStreamSignals } from "./stream-signals.ts";
import { pick, type Tx } from "./tx.ts";
import { type CallId, Command, OwnedBy, type Incarnation } from "./world.ts";
import {
  StreamPhase,
  type StreamSession,
  type StreamSessionId,
  StreamTarget,
} from "./stream-world.ts";

export { streamSessionKey, type StreamTurnDeliver } from "./stream-bookmarks.ts";

type StreamRelease = ReturnType<typeof makeReleases>;

/**
 * Pure stream session state machine owning `World.streams`, `streamByKey`, `streamCallOwner`,
 * `streamHolders`, `streamsOfActor`, `flappingSessions`, `streamsByContractKey`, `storeOperations`,
 * `streamPlacementIssues`, and slice bookmarks on `Incarnation` / `Instance`.
 */
export const makeStreams = (
  tx: Tx,
  releases: StreamRelease,
  apply: (incarnation: Incarnation, change: Change) => void,
) => {
  const bookmarks = makeStreamBookmarks(tx, apply);
  const sessions = makeStreamSessions(tx, bookmarks, releases);
  const delivery = makeStreamDelivery(tx, bookmarks, sessions);
  const repair = makeStreamRepair(tx, bookmarks, sessions, delivery);
  const placements = makeStreamPlacements(tx, bookmarks, sessions);
  const refetches = makeStreamRefetch(tx, bookmarks, sessions);
  const signals = makeStreamSignals(tx, bookmarks, sessions, delivery);
  const { stepStreamBatch } = makeStreamBatches(tx, bookmarks, sessions, delivery, signals);

  const { opOfTarget } = bookmarks;

  const { releaseActiveCall, awaitEndingCall, releasePhaseCalls, clearSessionAlarms, openSession } =
    sessions;

  const { enterReconnectingOrFlapping, enterDown, shouldReconnectError } = delivery;

  const runtimeEnds = () => {
    for (const session of tx.world().streams.values()) {
      clearSessionAlarms(session);
      releasePhaseCalls(session);
    }

    tx.clearStreams();
  };

  const ownsCall = (call: CallId) => {
    const rel = tx.world().releasing.get(call);

    return (
      (rel !== undefined && Releasing.$is("Stream")(rel)) || tx.world().streamCallOwner.has(call)
    );
  };

  const restartCatchUpOnRelease = (
    call: CallId,
    session: StreamSession,
    phase: Extract<StreamPhase, { readonly _tag: "Repairing" }>,
  ) => {
    const nextCall = tx.mint("call");
    const bm = bookmarks.readBookmark(session.target, session.operation, session.keyText);

    const updated: StreamSession = {
      ...session,
      phase: { ...phase, catchUpCall: Option.some(nextCall), restartingCatchUp: Option.none() },
    };

    tx.putStream(updated);

    const machine = StreamTarget.$is("ActorHolder")(updated.target)
      ? Option.some(updated.target.actor.machine)
      : Option.none<string>();

    const store = StreamTarget.$is("StoreListen")(updated.target)
      ? Option.some(updated.target.listenerId)
      : Option.none<string>();

    tx.command(
      Command.RunCatchUp({
        session: updated.id,
        generation: updated.generation,
        call: nextCall,
        machine,
        store,
        operation: updated.operation,
        input: updated.input,
        from: bm.at,
        next: phase.nextCursor,
      }),
    );
    void call;
  };

  const handleReleasedStreamSettled = (
    call: CallId,
    endedRel: Extract<Releasing, { readonly _tag: "Stream" }>,
    open: boolean,
  ) => {
    const sid = tx.world().streamByKey.get(endedRel.session);
    const session = sid === undefined ? undefined : tx.world().streams.get(sid);

    if (session === undefined) return;

    if (StreamPhase.$is("Waiting")(session.phase)) {
      const remaining = new Set(session.phase.releasingCalls);
      remaining.delete(call);

      if (remaining.size === 0 && open) {
        const op = opOfTarget(session.target, session.operation);

        if (Option.isSome(op))
          openSession(session, op.value, session.phase.reopenReason, session.idleGraceApplied);
      } else
        tx.putStream({
          ...session,
          phase: StreamPhase.Waiting({
            releasingCalls: remaining,
            reopenReason: session.phase.reopenReason,
          }),
        });

      return;
    }

    if (
      StreamPhase.$is("Repairing")(session.phase) &&
      Option.contains(session.phase.restartingCatchUp, call)
    )
      restartCatchUpOnRelease(call, session, session.phase);
  };

  const endActive = (
    session: StreamSession,
    op: StreamOp,
    result: CallResult,
    open: boolean,
    deliverTurn: StreamTurnDeliver,
  ) => {
    if (StreamPhase.$is("Repairing")(session.phase) && Option.isSome(session.phase.catchUpCall))
      releaseActiveCall(session, session.phase.catchUpCall.value);

    clearSessionAlarms(session);

    const onError = (
      reason: string,
      // FLOW_STATE_ALLOW_UNKNOWN: feed failure value checked against user while predicate.
      error: unknown,
    ) => {
      const check = shouldReconnectError(op, error);

      if (Result.isFailure(check))
        enterDown(
          session,
          op,
          "Defect",
          FeedFailure.Defect({ cause: check.failure }),
          FeedFailure.Defect({ cause: check.failure }),
          deliverTurn,
        );
      else if (check.success && open)
        enterReconnectingOrFlapping(session, op, "Error", error, deliverTurn);
      else enterDown(session, op, reason, error, error, deliverTurn);
    };

    CallResult.$match(result, {
      Success: () =>
        enterDown(session, op, "Closed", FeedFailure.Closed(), FeedFailure.Closed(), deliverTurn),
      Defect: ({ cause }) => {
        if (open) tx.act(Act.Defect());
        enterDown(
          session,
          op,
          "Defect",
          FeedFailure.Defect({ cause }),
          FeedFailure.Defect({ cause }),
          deliverTurn,
        );
      },
      Interrupted: () =>
        enterDown(
          session,
          op,
          "Interrupted",
          FeedFailure.Interrupted(),
          FeedFailure.Interrupted(),
          deliverTurn,
        ),
      Failure: ({ reason, error }) => onError(reason, error),
      Unknown: ({ reason, error }) => onError(reason, error),
    });
  };

  const settled = (
    call: CallId,
    result: CallResult,
    open: boolean,
    deliverTurn: StreamTurnDeliver,
  ) => {
    const endedRel = releases.ended(call);

    if (Option.isSome(endedRel)) {
      if (!Releasing.$is("Stream")(endedRel.value)) return false;

      handleReleasedStreamSettled(call, endedRel.value, open);

      return true;
    }

    const sid = tx.world().streamCallOwner.get(call);
    const session = sid === undefined ? undefined : tx.world().streams.get(sid);

    if (session === undefined) return false;

    const op = opOfTarget(session.target, session.operation);

    if (Option.isNone(op)) return true;

    if (
      StreamPhase.$is("Repairing")(session.phase) &&
      Option.contains(session.phase.catchUpCall, call)
    ) {
      repair.handleCatchUpSettled(session, op.value, result, deliverTurn);

      return true;
    }

    endActive(session, op.value, result, open, deliverTurn);

    return true;
  };

  const streamEnded = (
    input: Extract<Input, { readonly _tag: "StreamEnded" }>,
    open: boolean,
    deliverTurn: StreamTurnDeliver,
  ) => {
    const sessionOpt = Option.fromUndefinedOr(tx.world().streams.get(input.session));

    if (!sessionAcceptsCall(sessionOpt, input.call, input.generation) || Option.isNone(sessionOpt))
      return;

    const session = sessionOpt.value;
    const op = opOfTarget(session.target, session.operation);

    if (Option.isNone(op)) return;

    awaitEndingCall(session, input.call);
    endActive(session, op.value, input.result, open, deliverTurn);
  };

  const alarmDue = (alarm: Alarm, deliverTurn: StreamTurnDeliver) => {
    const noop = () => undefined;

    Alarm.$match(alarm, {
      Bound: noop,
      Silent: noop,
      Release: noop,
      Collect: noop,
      Grace: noop,
      ProviderGrace: noop,
      Schedule: noop,
      StreamIdle: ({ session: sid }) => {
        const session = tx.world().streams.get(sid);

        if (session === undefined || !isActiveOpenPhase(session.phase)) return;

        const op = opOfTarget(session.target, session.operation);

        if (Option.isNone(op)) return;

        releasePhaseCalls(session);
        enterReconnectingOrFlapping(
          { ...session, idleDueAt: Option.none() },
          op.value,
          "Silent",
          FeedFailure.Silent(),
          deliverTurn,
        );
      },
      StreamReconnect: ({ session: sid }) => {
        const session = tx.world().streams.get(sid);

        if (session === undefined || !StreamPhase.$is("Reconnecting")(session.phase)) return;

        const op = opOfTarget(session.target, session.operation);

        if (Option.isNone(op)) return;

        openSession(
          { ...session, phase: StreamPhase.Reconnecting({ dueAt: Option.none() }) },
          op.value,
          "Reconnect",
          false,
        );
      },
    });
  };

  const reopenWaitingOnResume = (call: CallId) => {
    const rel = tx.world().releasing.get(call);

    if (rel === undefined || !Releasing.$is("Stream")(rel)) return;

    const rSid = tx.world().streamByKey.get(rel.session);
    const session = rSid === undefined ? undefined : tx.world().streams.get(rSid);

    if (session === undefined || !StreamPhase.$is("Waiting")(session.phase)) return;

    tx.putStream({
      ...session,
      idleGraceApplied: true,
      phase: StreamPhase.Waiting({
        releasingCalls: session.phase.releasingCalls,
        reopenReason: "PageResume",
      }),
    });
  };

  const pageResumed = (calls: ReadonlyArray<CallId>) => {
    const matchedSessions = new Set<StreamSessionId>();

    for (const c of new Set(calls)) {
      const sid = tx.world().streamCallOwner.get(c);

      if (sid !== undefined) matchedSessions.add(sid);
      reopenWaitingOnResume(c);
    }

    for (const sid of matchedSessions) {
      const session = tx.world().streams.get(sid);

      if (session === undefined || !isActiveOpenPhase(session.phase)) continue;

      const op = opOfTarget(session.target, session.operation);

      if (Option.isNone(op)) continue;

      clearSessionAlarms(session);
      releasePhaseCalls(session);
      openSession(
        {
          ...session,
          idleGraceApplied: true,
          reconnectAttempt: 0,
          reconnectSeries: Option.none(),
          reconnectCause: Option.none(),
          restoredRetryUsed: false,
        },
        op.value,
        "PageResume",
        true,
      );
    }
  };

  const connectionRestored = () => {
    for (const sid of Array.from(tx.world().flappingSessions.values())) {
      const session = tx.world().streams.get(sid);

      if (
        session === undefined ||
        !StreamPhase.$is("Flapping")(session.phase) ||
        session.restoredRetryUsed
      )
        continue;

      const op = opOfTarget(session.target, session.operation);

      if (Option.isNone(op)) continue;

      openSession(
        {
          ...session,
          reconnectAttempt: 0,
          reconnectSeries: Option.none(),
          restoredRetryUsed: true,
          failure: Option.none(),
          drop: Option.none(),
        },
        op.value,
        "Restored",
        false,
      );
    }
  };

  const openStoreListen = (input: Extract<Input, { readonly _tag: "OpenStoreListen" }>) => {
    const admittedInput = tx.env.admit(input.input);
    const op = input.compiled;
    const kt = readKeyOf(op, admittedInput);

    if (Option.isNone(kt)) return defect(`invalid StoreListen input key for operation ${op.name}`);

    const target = input.target;
    const sKey = streamSessionKey(target, op.name, kt.value);

    tx.putStoreOperation(target.listenerId, op);

    const holders = new Map(tx.world().streamHolders.get(sKey));
    holders.set(target.listenerId, {
      life: tx.mintIncarnation().id,
      actor: { machine: "__store__", name: target.scopeKey },
      subject: Option.none(),
      operation: op.name,
      holderKey: Option.some(target.listenerId),
      owner: OwnedBy.Root(),
      keyText: kt.value,
      input: admittedInput,
    });
    tx.setStreamHolders(sKey, holders);

    if (tx.world().streamByKey.has(sKey)) return;

    openSession(
      {
        id: tx.mint("stream"),
        keyTextKey: sKey,
        target,
        operation: op.name,
        contract: op.contract,
        key: pick(admittedInput, op.keyFields),
        keyText: kt.value,
        input: admittedInput,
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
        latestValue: Option.none(),
        currentValue: Option.none(),
      },
      op,
      "Initial",
      false,
    );
  };

  const closeStoreListen = (listenerId: string) => {
    for (const session of tx.world().streams.values()) {
      if (!StreamTarget.$is("StoreListen")(session.target)) continue;

      if (session.target.listenerId !== listenerId) continue;

      clearSessionAlarms(session);
      releasePhaseCalls(session);
      tx.setStreamHolders(session.keyTextKey, new Map());
      tx.dropStream(session.id);
      tx.command(Command.NotifyStoreGap({ listenerId, reason: "Closed" }));
    }

    tx.dropStoreOperation(listenerId);
  };

  return {
    ...placements,
    ...refetches,
    runtimeEnds,
    stepStreamBatch,
    ownsCall,
    settled,
    streamEnded,
    alarmDue,
    pageResumed,
    connectionRestored,
    openStoreListen,
    closeStoreListen,
  };
};

/**
 * Pure stream session state machine interface.
 */
export type StreamSteps = ReturnType<typeof makeStreams>;
