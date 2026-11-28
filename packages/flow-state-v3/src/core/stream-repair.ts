import { Option, Predicate, Result } from "effect";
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
import type { CallId } from "./world.ts";
import { StreamPhase, type StreamSession, StreamTarget } from "./stream-world.ts";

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

  const { clearSessionAlarms, releaseActiveCall, setIdleAlarm, nextCatchUpPage, stillDelivering } =
    sessions;

  const {
    shouldReconnectError,
    enterDown,
    enterReconnectingOrFlapping,
    deliverStep,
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

  const deliverEach = (
    session: StreamSession,
    op: StreamOp,
    // FLOW_STATE_ALLOW_UNKNOWN: items delivered verbatim to outcome handlers.
    items: ReadonlyArray<unknown>,
    deliverTurn: StreamTurnDeliver,
  ) => {
    for (const item of items) {
      const current = stillDelivering(session);

      if (Option.isNone(current)) return "Stop" as const;

      const end = deliverEveryChunk(current.value, op, item, deliverTurn);

      if (end !== "Continue") return end;
    }

    return "Continue" as const;
  };

  const deliverCatchUpItems = (
    workingSession: StreamSession,
    op: StreamOp,
    parsed: ReturnType<typeof parseCatchUpPage>,
    deliverTurn: StreamTurnDeliver,
  ) => {
    const land = () =>
      advanceCatchUpBookmark(workingSession, parsed.lastPos, parsed.rawItems.length);

    if (parsed.rawItems.length === 0) {
      land();

      return "Continue" as const;
    }

    if (Option.isSome(op.pages) && StreamTarget.$is("ActorHolder")(workingSession.target))
      return deliverStep(workingSession, op, op.pages.value, parsed.rawItems, deliverTurn, land);

    const end = deliverEach(workingSession, op, parsed.rawItems, deliverTurn);

    if (end === "Continue") land();

    return end;
  };

  const replayBufferedItems = (
    liveSession: StreamSession,
    op: StreamOp,
    buffered: Extract<StreamPhase, { readonly _tag: "Repairing" }>["buffered"],
    // FLOW_STATE_ALLOW_UNKNOWN: final watermark cursor checked against buffered item positions.
    watermark: Option.Option<unknown>,
    deliverTurn: StreamTurnDeliver,
  ) =>
    deliverEach(
      liveSession,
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

    if (gapKind !== undefined && emitGap(liveSession, op, gapKind, deliverTurn) !== "Continue")
      return;

    replayBufferedItems(liveSession, op, buffered, watermark, deliverTurn);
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

    nextCatchUpPage(workingSession, {
      call: repairPhase.call,
      nextCursor,
      through: Option.isSome(through) ? through : repairPhase.through,
      targetHead: repairPhase.targetHead,
      buffered: repairPhase.buffered,
      overflowed: repairPhase.overflowed,
    });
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
      nextCatchUpPage(workingSession, {
        call: repairPhase.call,
        nextCursor: Option.none(),
        through: parsed.lastPos,
        targetHead: repairPhase.targetHead,
        buffered: [],
        overflowed: false,
      });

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

    const working: StreamSession = {
      ...session,
      reconnectAttempt: 0,
      reconnectSeries: Option.none(),
      reconnectCause: Option.none(),
      restoredRetryUsed: false,
      idleGraceApplied: false,
      idleDueAt: setIdleAlarm(session, op, session.idleGraceApplied),
    };

    tx.putStream(working);

    if (deliverCatchUpItems(working, op, parsed, deliverTurn) !== "Continue") return;

    const current = stillDelivering(working);

    if (Option.isSome(current))
      dispatchCatchUpOutcome(
        current.value,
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
