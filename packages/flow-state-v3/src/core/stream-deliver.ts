import type { Values } from "./compiled-slots.ts";
import { DomainEntry, type DomainListen } from "./entity-meta.ts";
import { Equal, Hash, Option, Predicate, Result } from "effect";
import { Alarm } from "./alarms.ts";
import { callSlot, type Mapping, ReconnectSchedule } from "./compiled.ts";
import { Act } from "./evidence-of.ts";
import { FeedFailure } from "./rows.ts";
import {
  isAfterPosition,
  readPositionCursor,
  type StreamBookmarks,
  type StreamOp,
  type StreamTurnDeliver,
  targetActorOption,
  targetEvidenceActor,
  targetStoreOption,
} from "./stream-bookmarks.ts";
import type { StreamMoves } from "./stream-moves.ts";
import type { StreamSessions } from "./stream-session.ts";
import type { Tx } from "./tx.ts";
import { Command } from "./world.ts";
import {
  type BufferedItem,
  type ReconnectCause,
  StreamFlapCause,
  StreamPhase,
  type StreamSession,
  StreamTarget,
} from "./stream-world.ts";

/**
 * How one delivery step ends for its call: `Continue` delivers the next item, `Stop` ends the old
 * call's delivery because a move released it, and `Halt` stops without the ack after a refusal.
 */
export type StepEnd = ReturnType<StreamDelivery["deliverStep"]>;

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
  moves: StreamMoves,
  listen: ListenSink,
) => {
  // A domain listen's session: its frames and gaps go to the entity store in this step.
  const listenOf = (op: StreamOp) =>
    Option.flatMap(op.domain, (entry) =>
      DomainEntry.$is("Listen")(entry) ? Option.some(entry.listen) : Option.none(),
    );

  const { setAlarm } = tx;
  const { readBookmark, writeBookmark } = bookmarks;

  const { releasePhaseCalls, clearSessionAlarms, stillDelivering } = sessions;

  const mapAndTurn = (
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

  const deliverStep = (
    session: StreamSession,
    op: StreamOp,
    mapping: Mapping,
    // FLOW_STATE_ALLOW_UNKNOWN: stream item, page or gap delivered through contract mapping.
    value: unknown,
    deliverTurn: StreamTurnDeliver,
    land: () => void,
  ) => {
    const verdict = moves.during(() => mapAndTurn(session, mapping, value, deliverTurn), land);

    if (verdict === "Refused" || verdict === "Stopped") {
      const current = stillDelivering(session);

      if (Option.isSome(current)) failBatchWithDefect(current.value, op, deliverTurn);

      return "Halt" as const;
    }

    if (verdict === "Denied" && StreamTarget.$is("ActorHolder")(session.target))
      tx.act(
        Act.DeliveryDenied({
          actor: session.target.actor,
          operation: session.operation,
          event: mapping.event,
        }),
      );

    return Option.isSome(stillDelivering(session)) ? ("Continue" as const) : ("Stop" as const);
  };

  const noLanding = () => undefined;

  const emitGap = (
    session: StreamSession,
    op: StreamOp,
    kind: "Unproven" | "Lost" | "Reset",
    deliverTurn: StreamTurnDeliver,
  ) => {
    if (StreamTarget.$is("StoreListen")(session.target)) {
      tx.command(Command.NotifyStoreGap({ listenerId: session.target.listenerId, reason: kind }));

      return "Continue" as const;
    }

    const gapListen = listenOf(op);

    if (Option.isSome(gapListen)) {
      listen.gap(gapListen.value, session.input, kind);

      return "Continue" as const;
    }

    const mapping = op.missed.get(kind);

    if (mapping === undefined || Option.isNone(mapping)) return "Continue" as const;

    return deliverStep(session, op, mapping.value, {}, deliverTurn, noLanding);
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

      return;
    }

    const endListen = listenOf(op);

    if (Option.isSome(endListen)) {
      listen.gap(endListen.value, session.input, "End");

      return;
    }

    const mapping = op.failure.get(tag);

    if (mapping === undefined || Option.isNone(mapping)) return;

    moves.during(() => mapAndTurn(session, mapping.value, payload, deliverTurn), noLanding);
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
  ) => {
    const sNext: StreamSession = {
      ...session,
      reconnectAttempt: 0,
      reconnectSeries: Option.none(),
      reconnectCause: Option.none(),
      restoredRetryUsed: false,
      idleGraceApplied: false,
    };

    tx.putStream(sNext);

    if (StreamTarget.$is("StoreListen")(sNext.target)) {
      deliverStoreEveryChunk(sNext, op, val);

      return "Continue" as const;
    }

    // A domain listen's frame applies to the store in the step it lands, never to the actor.
    const frameListen = listenOf(op);

    if (Option.isSome(frameListen)) {
      listen.frame(frameListen.value, sNext.input, val);

      const posVal = readPositionCursor(op, val);

      writeBookmark(sNext.target, sNext.operation, sNext.keyText, (b) => ({
        ...b,
        at: Option.isSome(posVal) ? posVal : b.at,
        filled: true,
        resetPending: false,
      }));

      return "Continue" as const;
    }

    if (Option.isNone(op.value)) return "Continue" as const;

    return deliverStep(sNext, op, op.value.value, val, deliverTurn, () => {
      const posVal = readPositionCursor(op, val);

      writeBookmark(sNext.target, sNext.operation, sNext.keyText, (b) => ({
        ...b,
        at: Option.isSome(posVal) ? posVal : b.at,
        filled: true,
        resetPending: false,
      }));
    });
  };

  const deliverEach = (
    session: StreamSession,
    op: StreamOp,
    // FLOW_STATE_ALLOW_UNKNOWN: items delivered verbatim to outcome handlers.
    items: ReadonlyArray<unknown>,
    deliverTurn: StreamTurnDeliver,
  ) => {
    for (const [index, item] of items.entries()) {
      const current = stillDelivering(session);

      if (Option.isNone(current)) {
        tx.act(
          Act.DiscardedOnRelease({
            actor: targetEvidenceActor(session.target),
            store: targetStoreOption(session.target),
            operation: session.operation,
            count: items.length - index,
          }),
        );

        return "Stop" as const;
      }

      if (deliverEveryChunk(current.value, op, item, deliverTurn) === "Halt")
        return "Halt" as const;
    }

    return Option.isSome(stillDelivering(session)) ? ("Continue" as const) : ("Stop" as const);
  };

  const replayBuffered = (
    session: StreamSession,
    op: StreamOp,
    buffered: ReadonlyArray<BufferedItem>,
    // FLOW_STATE_ALLOW_UNKNOWN: the bookmark's position; buffered items at or before it are duplicates.
    watermark: Option.Option<unknown>,
    deliverTurn: StreamTurnDeliver,
  ) =>
    deliverEach(
      session,
      op,
      buffered
        .filter(
          (item) =>
            Option.isNone(watermark) ||
            Option.isNone(item.pos) ||
            isAfterPosition(item.pos.value, watermark.value),
        )
        .map((item) => item.value),
      deliverTurn,
    );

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

    const land = () =>
      writeBookmark(updated.target, updated.operation, updated.keyText, (b) => ({
        ...b,
        last: Option.some({ value: val, at: tx.env.now }),
        heard: true,
      }));

    tx.putStream(updated);

    if (!suppressed && Option.isSome(op.value))
      return deliverStep(updated, op, op.value.value, val, deliverTurn, land);

    land();

    return "Continue" as const;
  };

  const shouldReconnectError = (
    op: StreamOp,
    // FLOW_STATE_ALLOW_UNKNOWN: feed failure value checked against user while predicate.
    error: unknown,
  ) => {
    if (Option.isNone(op.reconnect)) return Result.succeed(false);

    const pred = op.reconnect.value.while;

    if (Option.isNone(pred)) return Result.succeed(true);

    return Result.map(callSlot(pred.value, error), Boolean);
  };

  return {
    emitGap,
    deliverStep,
    deliverEach,
    replayBuffered,
    enterReconnectingOrFlapping,
    enterDown,
    deliverEveryChunk,
    deliverLatestChunk,
    shouldReconnectError,
  };
};

export type StreamDelivery = ReturnType<typeof makeStreamDelivery>;

/**
 * Where a domain listen's frames and gaps go: the entity store, in the step each lands.
 */
export type ListenSink = {
  // FLOW_STATE_ALLOW_UNKNOWN: a stream item is the contract's own, mapped by the listen.
  readonly frame: (listen: DomainListen, input: Values, item: unknown) => void;
  readonly gap: (
    listen: DomainListen,
    input: Values,
    kind: "Unproven" | "Lost" | "Reset" | "End" | "Release",
  ) => void;
};
