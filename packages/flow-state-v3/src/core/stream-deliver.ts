import { Equal, Hash, Option, Predicate, Result } from "effect";
import { Alarm } from "./alarms.ts";
import { callSlot, type Mapping, ReconnectSchedule } from "./compiled.ts";
import { Act } from "./evidence-of.ts";
import { FeedFailure } from "./rows.ts";
import {
  readPositionCursor,
  type StreamBookmarks,
  type StreamOp,
  type StreamTurnDeliver,
  targetActorOption,
  targetEvidenceActor,
  targetStoreOption,
} from "./stream-bookmarks.ts";
import type { StreamSessions } from "./stream-session.ts";
import type { Tx } from "./tx.ts";
import { type CallId, Command } from "./world.ts";
import {
  type ReconnectCause,
  type StreamBatchItem,
  StreamFlapCause,
  StreamPhase,
  type StreamSession,
  StreamTarget,
} from "./stream-world.ts";

export type ChunkDeliveryResult = {
  readonly ok: boolean;
  readonly session: StreamSession;
};

export type SignalApplyResult = {
  readonly stop: boolean;
  readonly refused: boolean;
  readonly session: StreamSession;
};

type ReconnectSeriesType =
  StreamSession["reconnectSeries"] extends Option.Option<infer S> ? S : never;

type DelayStep = {
  readonly dueAt: number;
  readonly series: Option.Option<ReconnectSeriesType>;
};

const failureFromCause = (flapped: StreamFlapCause) =>
  StreamFlapCause.$match(flapped, {
    Closed: () => FeedFailure.Closed(),
    Silent: () => FeedFailure.Silent(),
    Flapping: () => FeedFailure.Flapping(),
  });

const stepBackoffDelay = (
  tx: Tx,
  session: StreamSession,
  baseMs: number,
  factor: number,
  maxMs: number,
  attempts: Option.Option<number>,
) => {
  if (Option.isSome(attempts) && session.reconnectAttempt >= attempts.value)
    return Option.none<DelayStep>();

  const raw = Math.min(maxMs, baseMs * factor ** session.reconnectAttempt);

  const h =
    (Hash.string(`${tx.env.seed}:${session.id}:${session.reconnectAttempt}`) >>> 0) / 0x1_0000_0000;

  const ms = Math.round(raw * (0.8 + 0.2 * h));

  return Option.some<DelayStep>({ dueAt: tx.env.now + Math.max(0, ms), series: Option.none() });
};

export const makeStreamDelivery = (
  tx: Tx,
  bookmarks: StreamBookmarks,
  sessions: StreamSessions,
) => {
  const { setAlarm } = tx;
  const { readBookmark, writeBookmark } = bookmarks;

  const { releaseActiveCall, releasePhaseCalls, clearSessionAlarms, setIdleAlarm, startRepairing } =
    sessions;

  const mapAndDeliver = (
    session: StreamSession,
    mapping: Mapping,
    // FLOW_STATE_ALLOW_UNKNOWN: stream item or failure payload typed at contract outcome mapper.
    value: unknown,
    deliverTurn: StreamTurnDeliver,
  ) => {
    if (!StreamTarget.$is("ActorHolder")(session.target)) return "Accepted" as const;

    const actor = session.target.actor;

    if (Option.isNone(mapping.from))
      return deliverTurn(actor, session.target.subject, mapping.event, {});

    const mapped = callSlot(mapping.from.value, value, {
      input: session.input,
      key: session.key,
      attempt: undefined,
      progress: undefined,
      placeholder: false,
    });

    if (Result.isFailure(mapped)) {
      tx.refuse(
        actor,
        { code: "Defect", slot: Option.some(mapped.failure) },
        Option.some({ operation: session.operation, attempt: Option.none() }),
      );

      return "Refused" as const;
    }

    return deliverTurn(actor, session.target.subject, mapping.event, mapped.success);
  };

  const emitGap = (
    session: StreamSession,
    op: StreamOp,
    kind: "Unproven" | "Lost" | "Reset",
    deliverTurn: StreamTurnDeliver,
  ) => {
    if (StreamTarget.$is("StoreListen")(session.target)) {
      tx.command(Command.NotifyStoreGap({ listenerId: session.target.listenerId, reason: kind }));

      return "Accepted" as const;
    }

    const mapping = op.missed.get(kind);

    if (mapping === undefined || Option.isNone(mapping)) return "Accepted" as const;

    return mapAndDeliver(session, mapping.value, {}, deliverTurn);
  };

  const emitFailure = (
    session: StreamSession,
    op: StreamOp,
    tag: string,
    // FLOW_STATE_ALLOW_UNKNOWN: failure payload emitted by contract outcome mapper.
    payload: unknown,
    deliverTurn: StreamTurnDeliver,
  ) => {
    if (StreamTarget.$is("StoreListen")(session.target)) {
      tx.command(Command.NotifyStoreGap({ listenerId: session.target.listenerId, reason: tag }));

      return "Accepted" as const;
    }

    const mapping = op.failure.get(tag);

    if (mapping === undefined || Option.isNone(mapping)) return "Accepted" as const;

    return mapAndDeliver(session, mapping.value, payload, deliverTurn);
  };

  const nextReconnectDelay = (session: StreamSession, schedule: ReconnectSchedule) =>
    ReconnectSchedule.$match(schedule, {
      Backoff: ({ baseMs, factor, maxMs, attempts }) =>
        stepBackoffDelay(tx, session, baseMs, factor, maxMs, attempts),
      Series: ({ series }) => {
        const activeSeries = Option.getOrElse(session.reconnectSeries, () => series);

        const stepped = tx.env.step({
          id: session.id,
          series: activeSeries,
          attempt: session.reconnectAttempt + 1,
          armedAt: tx.env.now,
          now: tx.env.now,
        });

        return Option.map(stepped, ({ ms }) => ({
          dueAt: tx.env.now + Math.max(0, ms),
          series: Option.some(activeSeries),
        }));
      },
    });

  const enterReconnectingOrFlapping = (
    session: StreamSession,
    op: StreamOp,
    cause: ReconnectCause,
    // FLOW_STATE_ALLOW_UNKNOWN: error payload carried onto row while reconnecting.
    failurePayload: unknown,
    deliverTurn: StreamTurnDeliver,
  ) => {
    clearSessionAlarms(session);

    const scheduleOpt = Option.flatMap(op.reconnect, (r) => r.schedule);
    const delayOpt = Option.flatMap(scheduleOpt, (s) => nextReconnectDelay(session, s));

    writeBookmark(session.target, session.operation, session.keyText, (b) => ({
      ...b,
      dropAt: Option.some(tx.env.now),
    }));

    if (Option.isSome(delayOpt)) {
      const dueAt = delayOpt.value.dueAt;

      const updated: StreamSession = {
        ...session,
        idleDueAt: Option.none(),
        idleGraceApplied: false,
        latestValue: Option.none(),
        currentValue: Option.none(),
        reconnectAttempt: session.reconnectAttempt + 1,
        reconnectSeries: delayOpt.value.series,
        reconnectCause: Option.some(cause),
        failure: Option.some(failurePayload),
        drop: Option.some({ at: tx.env.now }),
        phase: StreamPhase.Reconnecting({ dueAt: Option.some(dueAt) }),
      };

      tx.putStream(updated);
      setAlarm(
        Alarm.StreamReconnect({ session: session.id, actor: targetActorOption(session.target) }),
        dueAt,
      );

      return;
    }

    const silentExhaust = cause === "Silent";
    const flapCause = silentExhaust ? StreamFlapCause.Silent() : StreamFlapCause.Flapping();

    const updated: StreamSession = {
      ...session,
      idleDueAt: Option.none(),
      idleGraceApplied: false,
      latestValue: Option.none(),
      currentValue: Option.none(),
      reconnectCause: Option.some(cause),
      failure: Option.some(failureFromCause(flapCause)),
      drop: Option.some({ at: tx.env.now }),
      phase: StreamPhase.Flapping({ cause: flapCause }),
    };

    tx.putStream(updated);
    emitFailure(
      updated,
      op,
      silentExhaust ? "Silent" : "Flapping",
      failureFromCause(flapCause),
      deliverTurn,
    );
  };

  const enterDown = (
    session: StreamSession,
    op: StreamOp,
    tag: string,
    // FLOW_STATE_ALLOW_UNKNOWN: down phase cause preserved verbatim for diagnostic rows.
    causePayload: unknown,
    // FLOW_STATE_ALLOW_UNKNOWN: failure payload passed to outcome failure mapping.
    rowFailure: unknown,
    deliverTurn: StreamTurnDeliver,
  ) => {
    clearSessionAlarms(session);

    const updated: StreamSession = {
      ...session,
      idleDueAt: Option.none(),
      idleGraceApplied: false,
      latestValue: Option.none(),
      currentValue: Option.none(),
      failure: Option.some(rowFailure),
      drop: Option.some({ at: tx.env.now }),
      phase: StreamPhase.Down({ cause: causePayload }),
    };

    writeBookmark(session.target, session.operation, session.keyText, (b) => ({
      ...b,
      dropAt: Option.some(tx.env.now),
    }));
    tx.putStream(updated);
    emitFailure(updated, op, tag, rowFailure, deliverTurn);
  };

  const failBatchWithDefect = (
    session: StreamSession,
    op: StreamOp,
    deliverTurn: StreamTurnDeliver,
  ) => {
    releasePhaseCalls(session);
    enterDown(
      session,
      op,
      "Defect",
      FeedFailure.Defect({ cause: "Refused" }),
      FeedFailure.Defect({ cause: "Refused" }),
      deliverTurn,
    );
  };

  const deliverStoreEveryChunk = (
    session: StreamSession,
    op: StreamOp,
    // FLOW_STATE_ALLOW_UNKNOWN: raw store listener item checked for numeric version property.
    val: unknown,
  ) => {
    if (
      op.requiresVersion &&
      !(Predicate.hasProperty(val, "version") && Predicate.isNumber(val.version))
    ) {
      tx.act(
        Act.InvalidUpdate({
          actor: targetEvidenceActor(session.target),
          store: targetStoreOption(session.target),
          operation: session.operation,
        }),
      );

      return;
    }

    if (StreamTarget.$is("StoreListen")(session.target))
      tx.command(
        Command.DeliverStoreBatch({ listenerId: session.target.listenerId, items: [val] }),
      );
  };

  const deliverEveryChunk = (
    session: StreamSession,
    op: StreamOp,
    // FLOW_STATE_ALLOW_UNKNOWN: stream item checked and delivered through contract mapping.
    val: unknown,
    deliverTurn: StreamTurnDeliver,
    advanceBookmark: boolean,
  ) => {
    const sNext: StreamSession = {
      ...session,
      reconnectAttempt: 0,
      reconnectSeries: Option.none(),
      reconnectCause: Option.none(),
      restoredRetryUsed: false,
      idleGraceApplied: false,
    };

    if (StreamTarget.$is("StoreListen")(sNext.target)) {
      deliverStoreEveryChunk(sNext, op, val);
      tx.putStream(sNext);

      return { ok: true, session: sNext } satisfies ChunkDeliveryResult;
    }

    if (Option.isNone(op.value)) {
      tx.putStream(sNext);

      return { ok: true, session: sNext } satisfies ChunkDeliveryResult;
    }

    const verdict = mapAndDeliver(sNext, op.value.value, val, deliverTurn);

    if (verdict === "Refused" || verdict === "Stopped") {
      failBatchWithDefect(sNext, op, deliverTurn);

      return { ok: false, session: sNext } satisfies ChunkDeliveryResult;
    }

    if (verdict === "Denied")
      tx.act(
        Act.DeliveryDenied({
          actor: sNext.target.actor,
          operation: sNext.operation,
          event: op.value.value.event,
        }),
      );

    if (advanceBookmark) {
      const posVal = readPositionCursor(op, val);

      writeBookmark(sNext.target, sNext.operation, sNext.keyText, (b) => ({
        ...b,
        at: Option.isSome(posVal) ? posVal : b.at,
        filled: true,
        resetPending: false,
      }));
    }

    tx.putStream(sNext);

    return { ok: true, session: sNext } satisfies ChunkDeliveryResult;
  };

  const deliverLatestChunk = (
    session: StreamSession,
    op: StreamOp,
    // FLOW_STATE_ALLOW_UNKNOWN: stream item checked and delivered through contract mapping.
    val: unknown,
    deliverTurn: StreamTurnDeliver,
  ) => {
    const bookmark = readBookmark(session.target, session.operation, session.keyText);

    const suppressed =
      Option.isNone(session.currentValue) &&
      bookmark.heard &&
      Option.exists(bookmark.last, (l) => Equal.equals(l.value, val));

    const updated: StreamSession = {
      ...session,
      reconnectAttempt: 0,
      reconnectSeries: Option.none(),
      reconnectCause: Option.none(),
      restoredRetryUsed: false,
      idleGraceApplied: false,
      latestValue: Option.some({ value: val, at: tx.env.now }),
      currentValue: Option.some(val),
    };

    writeBookmark(updated.target, updated.operation, updated.keyText, (b) => ({
      ...b,
      last: Option.some({ value: val, at: tx.env.now }),
      heard: true,
    }));

    if (!suppressed && Option.isSome(op.value)) {
      const verdict = mapAndDeliver(updated, op.value.value, val, deliverTurn);

      if (verdict === "Refused" || verdict === "Stopped") {
        failBatchWithDefect(updated, op, deliverTurn);

        return { ok: false, session: updated } satisfies ChunkDeliveryResult;
      }

      if (verdict === "Denied" && StreamTarget.$is("ActorHolder")(updated.target))
        tx.act(
          Act.DeliveryDenied({
            actor: updated.target.actor,
            operation: updated.operation,
            event: op.value.value.event,
          }),
        );
    }

    tx.putStream(updated);

    return { ok: true, session: updated } satisfies ChunkDeliveryResult;
  };

  const activeCallForLiveSignal = (session: StreamSession) =>
    StreamPhase.$match(session.phase, {
      Connecting: ({ call }) => Option.some(call),
      Live: ({ call }) => Option.some(call),
      Repairing: ({ call, catchUpCall }) => {
        if (Option.isSome(catchUpCall)) releaseActiveCall(session, catchUpCall.value);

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
      const priorBuffered = StreamPhase.$is("Repairing")(session.phase)
        ? session.phase.buffered
        : [];

      const next = startRepairing(session, op, call, sig.head, priorBuffered);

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
        idleDueAt: setIdleAlarm(session, op, session.idleGraceApplied),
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

  const shouldReconnectError = (
    op: StreamOp,
    // FLOW_STATE_ALLOW_UNKNOWN: feed failure value checked against user while predicate.
    error: unknown,
  ) => {
    if (Option.isNone(op.reconnect)) return Result.succeed(false);

    const pred = op.reconnect.value.while;

    if (Option.isNone(pred)) return Result.succeed(true);

    return Result.try(() => Boolean(callSlot(pred.value, error)));
  };

  return {
    emitGap,
    emitFailure,
    mapAndDeliver,
    enterReconnectingOrFlapping,
    enterDown,
    failBatchWithDefect,
    deliverEveryChunk,
    deliverLatestChunk,
    applySignal,
    shouldReconnectError,
  };
};

export type StreamDelivery = ReturnType<typeof makeStreamDelivery>;
