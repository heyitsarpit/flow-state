import { Option } from "effect";
import type { Values } from "./compiled-slots.ts";
import { Act } from "./evidence-of.ts";
import type { StreamOp } from "./stream-bookmarks.ts";
import {
  StreamPhase,
  type StreamFlag,
  type StreamSession,
  type StreamSessionId,
  type StreamTarget,
} from "./stream-world.ts";
import type { Tx } from "./tx.ts";

/**
 * Sets a stream session's diagnostic flag once, with its one `StreamFlagged` record: the flag is
 * a fact about the feed and changes neither the session's state nor any ending.
 */
export const makeStreamFlags = (tx: Tx) => (id: StreamSessionId, flag: StreamFlag) => {
  const session = tx.world().streams.get(id);

  if (session === undefined || session.flags.includes(flag)) return;

  tx.putStream({ ...session, flags: [...session.flags, flag] });
  tx.act(Act.StreamFlagged({ flag, operation: session.operation, key: session.keyText }));
};

/**
 * Flags a session about to end whose live deliveries never changed its operation's `fills` field:
 * `FillsUntouched` is known only once no later delivery can change it.
 */
export const makeEndingFlags = (tx: Tx) => {
  const flag = makeStreamFlags(tx);

  return (id: StreamSessionId) => {
    if (tx.world().streams.get(id)?.fills === "Untouched") flag(id, "FillsUntouched");
  };
};

/**
 * Runs one delivery's turn and notes on its session, when it was live and its operation declares
 * `fills`, whether the turn changed that field: what `FillsUntouched` reads when it ends. It runs
 * before the turn's stream moves apply, so a turn that ends its own session is counted first.
 */
export const makeFillsWatch = (
  tx: Tx,
  memoryOf: (target: StreamTarget) => Option.Option<Values>,
) => {
  const fieldOf = (session: StreamSession, op: StreamOp) =>
    Option.flatMap(op.fills, (field) =>
      Option.map(memoryOf(session.target), (memory) => memory[field]),
    );

  return <A>(session: StreamSession, op: StreamOp, deliver: () => A) => {
    const before = StreamPhase.$is("Live")(session.phase) ? fieldOf(session, op) : Option.none();
    const delivered = deliver();
    const current = Option.fromUndefinedOr(tx.world().streams.get(session.id));

    if (Option.isSome(before) && Option.isSome(current) && current.value.fills !== "Touched")
      tx.putStream({
        ...current.value,
        fills:
          Option.getOrUndefined(fieldOf(session, op)) === before.value ? "Untouched" : "Touched",
      });

    return delivered;
  };
};
