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

import type { StepEnd, StreamDelivery } from "./stream-deliver.ts";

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

  const { emitGap, enterReconnectingOrFlapping, enterDown, replayBuffered } = delivery;

  const signalEnd = (session: StreamSession, end: StepEnd) =>
    ({
      stop: end !== "Continue",
      refused: end === "Halt",
      session,
    }) satisfies SignalApplyResult;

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

  const replayAfterRepair = (
    prior: StreamSession,
    next: StreamSession,
    op: StreamOp,
    end: StepEnd,
    // FLOW_STATE_ALLOW_UNKNOWN: the position buffered items must pass to be delivered.
    watermark: Option.Option<unknown>,
    deliverTurn: StreamTurnDeliver,
  ) =>
    signalEnd(
      next,
      end !== "Halt" && StreamPhase.$is("Repairing")(prior.phase)
        ? replayBuffered(next, op, prior.phase.buffered, watermark, deliverTurn)
        : end,
    );

  const finishGapSignal = (
    session: StreamSession,
    op: StreamOp,
    call: CallId,
    idleDueAt: Option.Option<number>,
    wasResetPending: boolean,
    // FLOW_STATE_ALLOW_UNKNOWN: the bookmark's position after the signal.
    watermark: Option.Option<unknown>,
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

    return replayAfterRepair(
      session,
      next,
      op,
      emitGap(next, op, wasResetPending ? "Reset" : "Unproven", deliverTurn),
      watermark,
      deliverTurn,
    );
  };

  const applyLiveProof = (
    session: StreamSession,
    op: StreamOp,
    call: CallId,
    idleDueAt: Option.Option<number>,
    wasResetPending: boolean,
    proof: Option.Option<string>,
    // FLOW_STATE_ALLOW_UNKNOWN: the bookmark's position when the proof arrived.
    watermark: Option.Option<unknown>,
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

    return replayAfterRepair(
      session,
      next,
      op,
      wasResetPending ? emitGap(next, op, "Reset", deliverTurn) : ("Continue" as const),
      watermark,
      deliverTurn,
    );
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
    const overflowed = StreamPhase.$is("Repairing")(session.phase) && session.phase.overflowed;

    if (Option.isSome(sig.restartAt) && !overflowed) {
      writeBookmark(session.target, session.operation, session.keyText, (b) => ({
        ...b,
        at: sig.restartAt,
        filled: true,
        resetPending: false,
      }));

      return finishGapSignal(
        session,
        op,
        call,
        idleDueAt,
        bookmark.resetPending,
        sig.restartAt,
        deliverTurn,
      );
    }

    if (Option.isSome(sig.proof) && !overflowed)
      return applyLiveProof(
        session,
        op,
        call,
        idleDueAt,
        bookmark.resetPending,
        sig.proof,
        bookmark.at,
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

    return finishGapSignal(
      session,
      op,
      call,
      idleDueAt,
      bookmark.resetPending,
      bookmark.at,
      deliverTurn,
    );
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
