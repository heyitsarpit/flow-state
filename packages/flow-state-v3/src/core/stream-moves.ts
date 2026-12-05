import { makeEndingFlags } from "./stream-flags.ts";
import { Data, Option } from "effect";
import type { Values } from "./compiled.ts";
import type { StreamBookmarks, StreamOp, StreamTurnDeliver } from "./stream-bookmarks.ts";
import type { StreamRefetch } from "./stream-refetch.ts";
import type { StreamSessions } from "./stream-session.ts";
import type { Tx } from "./tx.ts";
import { defect } from "./defect.ts";
import type { ActorId, Incarnation, IncarnationId, OwnedBy } from "./world.ts";
import type { StreamSession, StreamSessionId } from "./stream-world.ts";

/**
 * A move a turn makes on stream sessions: `O.x.refetch(k?)`, or a session left with no holders
 * by a state change, a scope's end or freeze, or its actor's end.
 */
export type StreamMove = Data.TaggedEnum<{
  Refetch: {
    actor: ActorId;
    life: IncarnationId;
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

const takesItem = (verdict: Verdict) =>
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
  const { clearSessionAlarms, releasePhaseCalls, openFresh } = sessions;
  const held = { moves: Option.none<Array<StreamMove>>() };
  const ending = makeEndingFlags(tx);

  const unplaceNow = (id: StreamSessionId, unfill: boolean) => {
    const session = tx.world().streams.get(id);

    if (session === undefined) return;

    const op = opOfTarget(session.target, session.operation);

    const filled = Option.flatMap(op, (o) =>
      Option.flatMap(o.fills, (field) =>
        Option.map(scopeMemoryOf(session.target), (memory) => memory[field]),
      ),
    );

    if (unfill && Option.exists(filled, (rows) => Array.isArray(rows) && rows.length === 0))
      writeBookmark(session.target, session.operation, session.keyText, (b) => ({
        ...b,
        filled: false,
      }));

    clearSessionAlarms(session);
    releasePhaseCalls(session);
    ending(session.id);
    tx.dropStream(session.id);

    const placedAgain = tx.world().streamHolders.get(session.keyTextKey)?.values().next().value;

    if (placedAgain !== undefined && Option.isSome(op))
      openFresh(session.target, op.value, session.keyText, placedAgain.input, session.keyTextKey);
  };

  const applyMove = (move: StreamMove) =>
    StreamMove.$match(move, {
      Refetch: ({ actor, life, operation, owner, key }) => {
        const incarnation = tx.incarnationOf(actor);

        if (incarnation !== undefined && incarnation.id === life)
          refetches.refetch(incarnation, operation, owner, key);
      },
      Unplace: ({ session, unfill }) => unplaceNow(session, unfill),
    });

  const move = (next: StreamMove) =>
    Option.match(held.moves, { onNone: () => applyMove(next), onSome: (q) => q.push(next) });

  const refetch = (
    incarnation: Incarnation,
    operation: StreamOp,
    owner: OwnedBy,
    key: Option.Option<Values>,
  ) =>
    move(
      StreamMove.Refetch({
        actor: incarnation.actor,
        life: incarnation.id,
        operation,
        owner,
        key,
      }),
    );

  const unplace = (session: StreamSession, unfill: boolean) =>
    move(StreamMove.Unplace({ session: session.id, unfill }));

  const during = (turn: () => Verdict, land: () => void) => {
    if (Option.isSome(held.moves)) return defect("a stream delivery's turn started another");

    const moves: Array<StreamMove> = [];
    held.moves = Option.some(moves);
    const verdict = turn();
    held.moves = Option.none();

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
