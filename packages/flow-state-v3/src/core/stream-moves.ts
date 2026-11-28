import { Data, Option } from "effect";
import type { Values } from "./compiled.ts";
import type { StreamBookmarks, StreamOp, StreamTurnDeliver } from "./stream-bookmarks.ts";
import type { StreamRefetch } from "./stream-refetch.ts";
import type { StreamSessions } from "./stream-session.ts";
import type { Tx } from "./tx.ts";
import type { ActorId, Incarnation, OwnedBy } from "./world.ts";
import type { StreamSession, StreamSessionId } from "./stream-world.ts";

/**
 * A move a turn makes on stream sessions: `O.x.refetch(k?)`, or a session left with no holders
 * by a state change, a scope's end or freeze, or its actor's end.
 */
export type StreamMove = Data.TaggedEnum<{
  Refetch: {
    actor: ActorId;
    operation: StreamOp;
    owner: OwnedBy;
    key: Option.Option<Values>;
  };
  Unplace: { session: StreamSessionId; unfill: boolean };
}>;

/**
 * Constructors and matchers for {@link StreamMove}.
 */
export const StreamMove = Data.taggedEnum<StreamMove>();

type Verdict = ReturnType<StreamTurnDeliver>;

/**
 * The verdicts whose item counts as taken, so its bookmark lands (`I8`).
 */
export const takesItem = (verdict: Verdict) =>
  verdict === "Accepted" || verdict === "Unhandled" || verdict === "Denied";

/**
 * Stream moves, applied at once outside a delivery and held during one: a delivery's turn runs with
 * its moves held, its item's bookmark lands, then the held moves apply in the order they were made.
 */
export const makeStreamMoves = (
  tx: Tx,
  bookmarks: StreamBookmarks,
  sessions: StreamSessions,
  refetches: StreamRefetch,
) => {
  const { opOfTarget, scopeMemoryOf, writeBookmark } = bookmarks;
  const { clearSessionAlarms, releasePhaseCalls } = sessions;
  const held = { moves: Option.none<Array<StreamMove>>() };

  const unplaceNow = (id: StreamSessionId, unfill: boolean) => {
    const session = tx.world().streams.get(id);

    if (session === undefined || (tx.world().streamHolders.get(session.keyTextKey)?.size ?? 0) > 0)
      return;

    if (unfill) {
      const filled = Option.flatMap(opOfTarget(session.target, session.operation), (op) =>
        Option.flatMap(op.fills, (field) =>
          Option.map(scopeMemoryOf(session.target), (memory) => memory[field]),
        ),
      );

      if (Option.exists(filled, (rows) => Array.isArray(rows) && rows.length === 0))
        writeBookmark(session.target, session.operation, session.keyText, (b) => ({
          ...b,
          filled: false,
        }));
    }

    clearSessionAlarms(session);
    releasePhaseCalls(session);
    tx.dropStream(session.id);
  };

  const applyMove = (move: StreamMove) =>
    StreamMove.$match(move, {
      Refetch: ({ actor, operation, owner, key }) =>
        Option.map(Option.fromUndefinedOr(tx.incarnationOf(actor)), (incarnation) =>
          refetches.refetch(incarnation, operation, owner, key),
        ),
      Unplace: ({ session, unfill }) => unplaceNow(session, unfill),
    });

  const move = (next: StreamMove) =>
    Option.match(held.moves, { onNone: () => applyMove(next), onSome: (q) => q.push(next) });

  const refetch = (
    incarnation: Incarnation,
    operation: StreamOp,
    owner: OwnedBy,
    key: Option.Option<Values>,
  ) => move(StreamMove.Refetch({ actor: incarnation.actor, operation, owner, key }));

  const unplace = (session: StreamSession, unfill: boolean) =>
    move(StreamMove.Unplace({ session: session.id, unfill }));

  const during = (turn: () => Verdict, land: () => void) => {
    const outer = held.moves;
    const moves: Array<StreamMove> = [];
    held.moves = Option.some(moves);
    const verdict = turn();
    held.moves = outer;

    if (takesItem(verdict)) land();

    for (const m of moves) applyMove(m);

    return verdict;
  };

  return { refetch, unplace, during };
};

/**
 * The move steps of {@link makeStreamMoves}.
 */
export type StreamMoves = ReturnType<typeof makeStreamMoves>;
