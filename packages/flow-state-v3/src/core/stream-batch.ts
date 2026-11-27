import { Option } from "effect";
import { Releasing } from "./entry-view.ts";
import { Act } from "./evidence-of.ts";
import type { Input } from "./input.ts";
import {
  readPositionCursor,
  type StreamOp,
  type StreamBookmarks,
  type StreamTurnDeliver,
  targetEvidenceActor,
  targetStoreOption,
} from "./stream-bookmarks.ts";
import type { StreamDelivery } from "./stream-deliver.ts";
import type { StreamSignals } from "./stream-signals.ts";
import type { StreamSessions } from "./stream-session.ts";
import type { Tx } from "./tx.ts";
import { type CallId, Command } from "./world.ts";
import { StreamBatchItem, StreamPhase, type StreamSession } from "./stream-world.ts";

const REPAIR_SPILL_THRESHOLD = 1024;

/**
 * The actor a stream release's evidence names: its actor, or the store's stand-in.
 */
export const releasingEvidenceActor = (rel: Extract<Releasing, { readonly _tag: "Stream" }>) =>
  Option.getOrElse(rel.actor, () => ({
    machine: "__store__",
    name: Option.getOrElse(rel.store, () => "store"),
  }));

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

/**
 * One host pull batch into its session: the generation and holders are checked before each item,
 * data and signals are applied in order, and the pull's ack is told after the last.
 */
export const makeStreamBatches = (
  tx: Tx,
  bookmarks: StreamBookmarks,
  sessions: StreamSessions,
  delivery: StreamDelivery,
  signals: StreamSignals,
) => {
  const { opOfTarget } = bookmarks;
  const { setIdleAlarm, startRepairing } = sessions;
  const { deliverEveryChunk, deliverLatestChunk } = delivery;
  const { applySignal } = signals;

  const discardBatchTail = (
    sessionOpt: Option.Option<StreamSession>,
    call: CallId,
    remainingItems: ReadonlyArray<StreamBatchItem>,
  ) => {
    const remainingData = remainingItems.filter(StreamBatchItem.$is("Data")).length;
    const count = remainingData > 0 ? remainingData : remainingItems.length;

    if (Option.isSome(sessionOpt)) {
      tx.act(
        Act.DiscardedOnRelease({
          actor: targetEvidenceActor(sessionOpt.value.target),
          store: targetStoreOption(sessionOpt.value.target),
          operation: sessionOpt.value.operation,
          count,
        }),
      );

      return;
    }

    const rel = tx.world().releasing.get(call);

    if (rel !== undefined && Releasing.$is("Stream")(rel))
      tx.act(
        Act.DiscardedOnRelease({
          actor: releasingEvidenceActor(rel),
          store: rel.store,
          operation: rel.operation,
          count,
        }),
      );
  };

  const processRepairingData = (
    session: StreamSession,
    repairPhase: Extract<StreamPhase, { readonly _tag: "Repairing" }>,
    op: StreamOp,
    // FLOW_STATE_ALLOW_UNKNOWN: decoded chunk data checked dynamically for optional position cursor.
    val: unknown,
  ) => {
    const pos = readPositionCursor(op, val);

    const overflowed =
      repairPhase.overflowed || repairPhase.buffered.length >= REPAIR_SPILL_THRESHOLD;

    const buffered = overflowed
      ? repairPhase.buffered
      : [...repairPhase.buffered, { value: val, pos }];

    tx.putStream({
      ...session,
      idleDueAt: setIdleAlarm(session, op, session.idleGraceApplied),
      phase: { ...repairPhase, buffered, overflowed },
    });
  };

  const advanceOpenSessionForData = (
    session: StreamSession,
    op: StreamOp,
    // FLOW_STATE_ALLOW_UNKNOWN: decoded chunk data checked dynamically for optional position cursor.
    val: unknown,
  ) => {
    if (StreamPhase.$is("Connecting")(session.phase)) {
      const call = session.phase.call;

      if (op.delivers === "every" && Option.isSome(op.catchUp)) {
        const pos = readPositionCursor(op, val);

        startRepairing(session, op, call, Option.none(), [{ value: val, pos }], Option.none());

        return Option.none<StreamSession>();
      }

      const enteredLive: StreamSession = {
        ...session,
        idleDueAt: setIdleAlarm(session, op, session.idleGraceApplied),
        phase: StreamPhase.Live({ call, proof: Option.none() }),
      };

      tx.putStream(enteredLive);

      return Option.some(enteredLive);
    }

    const refreshed: StreamSession = {
      ...session,
      idleDueAt: setIdleAlarm(session, op, session.idleGraceApplied),
    };

    tx.putStream(refreshed);

    return Option.some(refreshed);
  };

  const processBatchData = (
    session: StreamSession,
    op: StreamOp,
    // FLOW_STATE_ALLOW_UNKNOWN: decoded chunk data typed by contract output Schema.
    val: unknown,
    deliverTurn: StreamTurnDeliver,
  ) => {
    if (StreamPhase.$is("Repairing")(session.phase)) {
      processRepairingData(session, session.phase, op, val);

      return true;
    }

    const updated = advanceOpenSessionForData(session, op, val);

    if (Option.isNone(updated)) return true;

    const out =
      op.delivers === "latest"
        ? deliverLatestChunk(updated.value, op, val, deliverTurn)
        : deliverEveryChunk(updated.value, op, val, deliverTurn, true);

    return out.ok;
  };

  const stepSignalItem = (
    session: StreamSession,
    op: StreamOp,
    item: Extract<StreamBatchItem, { readonly _tag: "Signal" }>,
    call: CallId,
    remainingItems: ReadonlyArray<StreamBatchItem>,
    deliverTurn: StreamTurnDeliver,
  ) => {
    const sigOut = applySignal(session, op, item, deliverTurn);

    if (sigOut.refused) return "Halted" as const;

    if (sigOut.stop) {
      if (remainingItems.some(StreamBatchItem.$is("Data")))
        discardBatchTail(Option.some(session), call, remainingItems);

      return "AckAndStop" as const;
    }

    return "Continue" as const;
  };

  const stepOneBatchItem = (
    input: Extract<Input, { readonly _tag: "StreamBatch" }>,
    index: number,
    deliverTurn: StreamTurnDeliver,
  ) => {
    const sessionOpt = Option.fromUndefinedOr(tx.world().streams.get(input.session));

    const holdersCount = Option.match(sessionOpt, {
      onNone: () => 0,
      onSome: (s) => tx.world().streamHolders.get(s.keyTextKey)?.size ?? 0,
    });

    if (
      !sessionAcceptsCall(sessionOpt, input.call, input.generation) ||
      Option.isNone(sessionOpt) ||
      holdersCount === 0
    ) {
      discardBatchTail(sessionOpt, input.call, input.items.slice(index));

      return "AckAndStop" as const;
    }

    const session = sessionOpt.value;
    const opOpt = opOfTarget(session.target, session.operation);

    if (Option.isNone(opOpt)) return "AckAndStop" as const;

    const item = input.items[index];

    if (item === undefined) return "Continue" as const;

    if (StreamBatchItem.$is("Signal")(item))
      return stepSignalItem(
        session,
        opOpt.value,
        item,
        input.call,
        input.items.slice(index + 1),
        deliverTurn,
      );

    return processBatchData(session, opOpt.value, tx.env.admit(item.value), deliverTurn)
      ? ("Continue" as const)
      : ("Halted" as const);
  };

  const stepStreamBatch = (
    input: Extract<Input, { readonly _tag: "StreamBatch" }>,
    deliverTurn: StreamTurnDeliver,
  ) => {
    for (let i = 0; i < input.items.length; i += 1) {
      const outcome = stepOneBatchItem(input, i, deliverTurn);

      if (outcome === "Halted") return;

      if (outcome === "AckAndStop") break;
    }

    tx.command(Command.AckStreamPull({ ack: input.ack }));
  };

  return { stepStreamBatch };
};
