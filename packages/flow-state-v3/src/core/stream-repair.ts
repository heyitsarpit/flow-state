import { Option, Predicate, Result } from "effect";
import { Act } from "./evidence-of.ts";
import { CallResult } from "./input.ts";
import { FeedFailure } from "./rows.ts";
import {
  isAfterPosition,
  isUnknownArray,
  readOptionalProp,
  readPositionCursor,
  type StreamBookmarks,
  type StreamOp,
  type StreamTurnDeliver,
} from "./stream-bookmarks.ts";
import type { StreamDelivery } from "./stream-deliver.ts";
import type { StreamSessions } from "./stream-session.ts";
import type { Tx } from "./tx.ts";
import { type CallId, Command } from "./world.ts";
import { StreamPhase, type StreamSession, StreamTarget } from "./stream-world.ts";

const targetFields = (target: StreamTarget) => ({
  machine: StreamTarget.$is("ActorHolder")(target)
    ? Option.some(target.actor.machine)
    : Option.none<string>(),
  store: StreamTarget.$is("StoreListen")(target)
    ? Option.some(target.listenerId)
    : Option.none<string>(),
});

const parseCatchUpPage = (
  // FLOW_STATE_ALLOW_UNKNOWN: raw catchUp result value inspected via Predicate helpers.
  page: unknown,
  op: StreamOp,
) => {
  const tag = Predicate.hasProperty(page, "_tag") && Predicate.isString(page._tag) ? page._tag : "";

  const rawItems =
    Predicate.hasProperty(page, "items") && isUnknownArray(page.items) ? page.items : [];

  const through = readOptionalProp(page, "through");
  const tailItem = rawItems.at(-1);

  const lastPos = Option.match(through, {
    onSome: () => through,
    onNone: () => (tailItem === undefined ? through : readPositionCursor(op, tailItem)),
  });

  return { tag, rawItems, through, lastPos };
};

export const makeStreamRepair = (
  tx: Tx,
  bookmarks: StreamBookmarks,
  sessions: StreamSessions,
  delivery: StreamDelivery,
) => {
  const { readBookmark, writeBookmark } = bookmarks;
  const { clearSessionAlarms, releaseActiveCall, setIdleAlarm } = sessions;

  const {
    shouldReconnectError,
    enterDown,
    enterReconnectingOrFlapping,
    mapAndDeliver,
    failBatchWithDefect,
    deliverEveryChunk,
    emitGap,
  } = delivery;

  const failCatchUpPhase = (
    session: StreamSession,
    op: StreamOp,
    call: CallId,
    result: Exclude<CallResult, { readonly _tag: "Success" }>,
    deliverTurn: StreamTurnDeliver,
  ) => {
    clearSessionAlarms(session);
    releaseActiveCall(session, call);

    const onError = (
      reason: string,
      // FLOW_STATE_ALLOW_UNKNOWN: feed failure value checked against user reconnect predicate.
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
      else if (check.success) enterReconnectingOrFlapping(session, op, "Error", error, deliverTurn);
      else enterDown(session, op, reason, error, error, deliverTurn);
    };

    CallResult.$match(result, {
      Success: () => undefined,
      Defect: ({ cause }) =>
        enterDown(
          session,
          op,
          "Defect",
          FeedFailure.Defect({ cause }),
          FeedFailure.Defect({ cause }),
          deliverTurn,
        ),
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

  const deliverCatchUpItems = (
    workingSession: StreamSession,
    op: StreamOp,
    // FLOW_STATE_ALLOW_UNKNOWN: catchUp page items delivered verbatim to outcome handlers.
    rawItems: ReadonlyArray<unknown>,
    deliverTurn: StreamTurnDeliver,
  ) => {
    if (rawItems.length === 0) return Option.some(workingSession);

    if (Option.isSome(op.pages) && StreamTarget.$is("ActorHolder")(workingSession.target)) {
      const verdict = mapAndDeliver(workingSession, op.pages.value, rawItems, deliverTurn);

      if (verdict === "Refused" || verdict === "Stopped") {
        failBatchWithDefect(workingSession, op, deliverTurn);

        return Option.none<StreamSession>();
      }

      if (verdict === "Denied")
        tx.act(
          Act.DeliveryDenied({
            actor: workingSession.target.actor,
            operation: workingSession.operation,
            event: op.pages.value.event,
          }),
        );

      return Option.some(workingSession);
    }

    let current = workingSession;

    for (const item of rawItems) {
      const out = deliverEveryChunk(current, op, item, deliverTurn, false);

      if (!out.ok) return Option.none<StreamSession>();
      current = out.session;
    }

    return Option.some(current);
  };

  const requestNextCatchUpPage = (
    nextSession: StreamSession,
    nextCall: CallId,
    nextCursor: Option.Option<string>,
  ) => {
    tx.putStream(nextSession);

    const bm = readBookmark(nextSession.target, nextSession.operation, nextSession.keyText);
    const { machine, store } = targetFields(nextSession.target);

    tx.command(
      Command.RunCatchUp({
        session: nextSession.id,
        generation: nextSession.generation,
        call: nextCall,
        machine,
        store,
        operation: nextSession.operation,
        input: nextSession.input,
        from: bm.at,
        next: nextCursor,
      }),
    );
  };

  const replayBufferedItems = (
    liveSession: StreamSession,
    op: StreamOp,
    buffered: Extract<StreamPhase, { readonly _tag: "Repairing" }>["buffered"],
    // FLOW_STATE_ALLOW_UNKNOWN: final watermark cursor checked against buffered item positions.
    watermark: Option.Option<unknown>,
    deliverTurn: StreamTurnDeliver,
  ) => {
    for (const item of buffered) {
      if (
        Option.isSome(watermark) &&
        Option.isSome(item.pos) &&
        !isAfterPosition(item.pos.value, watermark.value)
      )
        continue;

      const out = deliverEveryChunk(liveSession, op, item.value, deliverTurn, true);

      if (!out.ok) return;
    }
  };

  const finishRepairToLive = (
    workingSession: StreamSession,
    op: StreamOp,
    call: CallId,
    // FLOW_STATE_ALLOW_UNKNOWN: decoded catchUp final cursor position.
    watermark: Option.Option<unknown>,
    wasResetPending: boolean,
    isGone: boolean,
    proof: Option.Option<string>,
    buffered: Extract<StreamPhase, { readonly _tag: "Repairing" }>["buffered"],
    deliverTurn: StreamTurnDeliver,
  ) => {
    const liveSession: StreamSession = {
      ...workingSession,
      drop: Option.none(),
      failure: Option.none(),
      phase: StreamPhase.Live({ call, proof }),
    };

    writeBookmark(liveSession.target, liveSession.operation, liveSession.keyText, (b) => ({
      ...b,
      filled: true,
      resetPending: false,
      dropAt: Option.none(),
    }));
    tx.putStream(liveSession);

    const gapKind = isGone
      ? ("Lost" as const)
      : Option.getOrUndefined(Option.liftPredicate("Reset" as const, () => wasResetPending));

    if (gapKind !== undefined) {
      const verdict = emitGap(liveSession, op, gapKind, deliverTurn);

      if (verdict === "Refused" || verdict === "Stopped") {
        failBatchWithDefect(liveSession, op, deliverTurn);

        return;
      }
    }

    replayBufferedItems(liveSession, op, buffered, watermark, deliverTurn);
  };

  const advanceCatchUpBookmark = (
    workingSession: StreamSession,
    // FLOW_STATE_ALLOW_UNKNOWN: optional last position computed from catchUp page or items.
    lastPos: Option.Option<unknown>,
    itemCount: number,
  ) => {
    if (Option.isNone(lastPos) && itemCount === 0) return;

    writeBookmark(workingSession.target, workingSession.operation, workingSession.keyText, (b) => ({
      ...b,
      at: Option.isSome(lastPos) ? lastPos : b.at,
      filled: true,
      resetPending: false,
    }));
  };

  const continueCatchUpMore = (
    workingSession: StreamSession,
    repairPhase: Extract<StreamPhase, { readonly _tag: "Repairing" }>,
    // FLOW_STATE_ALLOW_UNKNOWN: admitted catchUp page inspected for next cursor string.
    page: unknown,
    // FLOW_STATE_ALLOW_UNKNOWN: optional cursor value carried on More page.
    through: Option.Option<unknown>,
  ) => {
    const nextCursor =
      Predicate.hasProperty(page, "next") && Predicate.isString(page.next)
        ? Option.some(page.next)
        : Option.none<string>();

    const nextCall = tx.mint("call");

    requestNextCatchUpPage(
      {
        ...workingSession,
        phase: StreamPhase.Repairing({
          call: repairPhase.call,
          catchUpCall: Option.some(nextCall),
          restartingCatchUp: Option.none(),
          nextCursor,
          through: Option.isSome(through) ? through : repairPhase.through,
          targetHead: repairPhase.targetHead,
          buffered: repairPhase.buffered,
          overflowed: repairPhase.overflowed,
        }),
      },
      nextCall,
      nextCursor,
    );
  };

  const dispatchCatchUpOutcome = (
    workingSession: StreamSession,
    op: StreamOp,
    repairPhase: Extract<StreamPhase, { readonly _tag: "Repairing" }>,
    // FLOW_STATE_ALLOW_UNKNOWN: admitted catchUp page inspected for next/proof fields.
    page: unknown,
    parsed: ReturnType<typeof parseCatchUpPage>,
    bookmarkBefore: ReturnType<StreamBookmarks["readBookmark"]>,
    deliverTurn: StreamTurnDeliver,
  ) => {
    if (parsed.tag === "More") {
      continueCatchUpMore(workingSession, repairPhase, page, parsed.through);

      return;
    }

    if (parsed.tag === "Done" && repairPhase.overflowed) {
      const nextCall = tx.mint("call");

      requestNextCatchUpPage(
        {
          ...workingSession,
          phase: StreamPhase.Repairing({
            call: repairPhase.call,
            catchUpCall: Option.some(nextCall),
            restartingCatchUp: Option.none(),
            nextCursor: Option.none(),
            through: parsed.lastPos,
            targetHead: repairPhase.targetHead,
            buffered: [],
            overflowed: false,
          }),
        },
        nextCall,
        Option.none(),
      );

      return;
    }

    const isGone = parsed.tag === "Gone";

    const proof =
      !isGone && Predicate.hasProperty(page, "proof") && Predicate.isString(page.proof)
        ? Option.some(page.proof)
        : Option.none<string>();

    finishRepairToLive(
      workingSession,
      op,
      repairPhase.call,
      Option.isSome(parsed.lastPos) ? parsed.lastPos : bookmarkBefore.at,
      bookmarkBefore.resetPending,
      isGone,
      proof,
      repairPhase.buffered,
      deliverTurn,
    );
  };

  const handleCatchUpSettled = (
    session: StreamSession,
    op: StreamOp,
    result: CallResult,
    deliverTurn: StreamTurnDeliver,
  ) => {
    if (!StreamPhase.$is("Repairing")(session.phase)) return;

    const repairPhase = session.phase;

    if (!CallResult.$is("Success")(result)) {
      failCatchUpPhase(session, op, repairPhase.call, result, deliverTurn);

      return;
    }

    const page = tx.env.admit(result.value);
    const parsed = parseCatchUpPage(page, op);
    const bookmarkBefore = readBookmark(session.target, session.operation, session.keyText);

    const delivered = deliverCatchUpItems(
      {
        ...session,
        reconnectAttempt: 0,
        reconnectSeries: Option.none(),
        reconnectCause: Option.none(),
        restoredRetryUsed: false,
        idleGraceApplied: false,
        idleDueAt: setIdleAlarm(session, op, session.idleGraceApplied),
      },
      op,
      parsed.rawItems,
      deliverTurn,
    );

    if (Option.isNone(delivered)) return;

    advanceCatchUpBookmark(delivered.value, parsed.lastPos, parsed.rawItems.length);
    dispatchCatchUpOutcome(
      delivered.value,
      op,
      repairPhase,
      page,
      parsed,
      bookmarkBefore,
      deliverTurn,
    );
  };

  return { handleCatchUpSettled };
};
