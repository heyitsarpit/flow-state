import { Option } from "effect";
import { Act } from "./evidence-of.ts";
import { FeedFailure } from "./rows.ts";
import {
  type StreamBookmarks,
  type StreamOp,
  type StreamTurnDeliver,
  targetEvidenceActor,
  targetStoreOption,
} from "./stream-bookmarks.ts";
import type { StreamSessions } from "./stream-session.ts";
import type { Tx } from "./tx.ts";
import type { CallId } from "./world.ts";
import { CatchUp, type StreamBatchItem, StreamPhase, type StreamSession } from "./stream-world.ts";

import type { StreamDelivery } from "./stream-deliver.ts";

/**
 * What applying one feed signal left: whether the batch stops, whether a turn was refused, and the
 * session after it.
 */
export type SignalApplyResult = {
  readonly stop: boolean;
  readonly refused: boolean;
  readonly session: StreamSession;
};

/**
 * A feed's lifecycle signals on a session: `Feed.ping` re-arms the idle timer, `Feed.down`
 * releases the call into a reconnect or `Down`, and `Feed.live` proves, restarts or repairs.
 */
export const makeStreamSignals = (
  tx: Tx,
  bookmarks: StreamBookmarks,
  sessions: StreamSessions,
  delivery: StreamDelivery,
) => {
  const { readBookmark, writeBookmark } = bookmarks;

  const { releaseCatchUp, releasePhaseCalls, setIdleAlarm, startRepairing } = sessions;

  const { emitGap, enterReconnectingOrFlapping, enterDown, failBatchWithDefect } = delivery;

  const activeCallForLiveSignal = (session: StreamSession) =>
    StreamPhase.$match(session.phase, {
      Connecting: ({ call }) => Option.some(call),
      Live: ({ call }) => Option.some(call),
      Repairing: ({ call, catchUp }) => {
        releaseCatchUp(session, catchUp);

        return Option.some(call);
      },
      Waiting: () => Option.none<CallId>(),
      Reconnecting: () => Option.none<CallId>(),
      Flapping: () => Option.none<CallId>(),
      Down: () => Option.none<CallId>(),
    });

  const finishGapSignal = (
    session: StreamSession,
    op: StreamOp,
    call: CallId,
    idleDueAt: Option.Option<number>,
    wasResetPending: boolean,
    deliverTurn: StreamTurnDeliver,
  ) => {
    writeBookmark(session.target, session.operation, session.keyText, (b) => ({
      ...b,
      dropAt: Option.none(),
    }));

    const next: StreamSession = {
      ...session,
      idleDueAt,
      drop: Option.none(),
      failure: Option.none(),
      phase: StreamPhase.Live({ call, proof: Option.none() }),
    };

    tx.putStream(next);

    const verdict = emitGap(next, op, wasResetPending ? "Reset" : "Unproven", deliverTurn);

    if (verdict === "Moved")
      return { stop: true, refused: false, session: next } satisfies SignalApplyResult;

    if (verdict === "Refused" || verdict === "Stopped") {
      failBatchWithDefect(next, op, deliverTurn);

      return { stop: true, refused: true, session: next } satisfies SignalApplyResult;
    }

    return { stop: false, refused: false, session: next } satisfies SignalApplyResult;
  };

  const applyLiveProof = (
    session: StreamSession,
    op: StreamOp,
    call: CallId,
    idleDueAt: Option.Option<number>,
    wasResetPending: boolean,
    proof: Option.Option<string>,
    deliverTurn: StreamTurnDeliver,
  ) => {
    writeBookmark(session.target, session.operation, session.keyText, (b) => ({
      ...b,
      filled: true,
      resetPending: false,
      dropAt: Option.none(),
    }));

    const next: StreamSession = {
      ...session,
      idleDueAt,
      drop: Option.none(),
      failure: Option.none(),
      phase: StreamPhase.Live({ call, proof }),
    };

    tx.putStream(next);

    if (wasResetPending) {
      const verdict = emitGap(next, op, "Reset", deliverTurn);

      if (verdict === "Moved")
        return { stop: true, refused: false, session: next } satisfies SignalApplyResult;

      if (verdict === "Refused" || verdict === "Stopped") {
        failBatchWithDefect(next, op, deliverTurn);

        return { stop: true, refused: true, session: next } satisfies SignalApplyResult;
      }
    }

    return { stop: false, refused: false, session: next } satisfies SignalApplyResult;
  };

  const applyLiveSignal = (
    session: StreamSession,
    op: StreamOp,
    sig: Extract<StreamBatchItem, { readonly _tag: "Signal" }>,
    deliverTurn: StreamTurnDeliver,
  ) => {
    const bookmark = readBookmark(session.target, session.operation, session.keyText);
    const activeCall = activeCallForLiveSignal(session);

    if (Option.isNone(activeCall))
      return { stop: true, refused: false, session } satisfies SignalApplyResult;

    const call = activeCall.value;
    const idleDueAt = setIdleAlarm(session, op, session.idleGraceApplied);

    if (Option.isSome(sig.restartAt)) {
      writeBookmark(session.target, session.operation, session.keyText, (b) => ({
        ...b,
        at: sig.restartAt,
        filled: true,
        resetPending: false,
      }));

      return finishGapSignal(session, op, call, idleDueAt, bookmark.resetPending, deliverTurn);
    }

    if (Option.isSome(sig.proof))
      return applyLiveProof(
        session,
        op,
        call,
        idleDueAt,
        bookmark.resetPending,
        sig.proof,
        deliverTurn,
      );

    if (Option.isSome(op.catchUp) && op.delivers === "every") {
      const prior = StreamPhase.$is("Repairing")(session.phase)
        ? Option.some(session.phase)
        : Option.none();

      const next = startRepairing(
        session,
        op,
        call,
        sig.head,
        Option.match(prior, { onNone: () => [], onSome: (p) => p.buffered }),
        Option.flatMap(prior, (p) =>
          CatchUp.$match(p.catchUp, {
            Running: ({ call: replaced }) => Option.some(replaced),
            Restarting: ({ releasing }) => Option.some(releasing),
            Idle: () => Option.none<CallId>(),
          }),
        ),
      );

      return { stop: false, refused: false, session: next } satisfies SignalApplyResult;
    }

    writeBookmark(session.target, session.operation, session.keyText, (b) => ({
      ...b,
      filled: true,
      resetPending: false,
    }));

    return finishGapSignal(session, op, call, idleDueAt, bookmark.resetPending, deliverTurn);
  };

  const applySignal = (
    session: StreamSession,
    op: StreamOp,
    sig: Extract<StreamBatchItem, { readonly _tag: "Signal" }>,
    deliverTurn: StreamTurnDeliver,
  ) => {
    if (sig.kind === "Ping") {
      const updated: StreamSession = {
        ...session,
        idleGraceApplied: false,
        idleDueAt: setIdleAlarm(session, op, false),
      };

      tx.putStream(updated);

      return { stop: false, refused: false, session: updated } satisfies SignalApplyResult;
    }

    if (sig.kind === "Down") {
      const reason = Option.getOrElse(sig.reason, () => "closed");

      tx.act(
        Act.StreamDown({
          actor: targetEvidenceActor(session.target),
          store: targetStoreOption(session.target),
          operation: session.operation,
          reason,
        }),
      );
      releasePhaseCalls(session);

      if (Option.isSome(op.reconnect))
        enterReconnectingOrFlapping(session, op, "Down", FeedFailure.Flapping(), deliverTurn);
      else
        enterDown(session, op, "Closed", FeedFailure.Closed(), FeedFailure.Closed(), deliverTurn);

      return { stop: true, refused: false, session } satisfies SignalApplyResult;
    }

    return applyLiveSignal(session, op, sig, deliverTurn);
  };

  return { applySignal };
};

/**
 * The signal steps of {@link makeStreamSignals}.
 */
export type StreamSignals = ReturnType<typeof makeStreamSignals>;
