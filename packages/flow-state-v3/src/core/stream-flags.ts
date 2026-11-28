import { Act } from "./evidence-of.ts";
import type { StreamFlag, StreamSessionId } from "./stream-world.ts";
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
