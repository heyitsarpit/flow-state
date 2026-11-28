import { Option } from "effect";
import type { Compiled } from "./compiled.ts";
import { Act } from "./evidence-of.ts";
import type { Tx } from "./tx.ts";
import { type ActorId, actorKey, Mark, type Wiring, type World } from "./world.ts";

/**
 * Each path from a saved identity's wiring to a context provider whose machine is not saved, by
 * its text, with that provider: the consumer, `context`, the slot, then each provider up to the
 * failing one.
 *
 * **Details**
 *
 * A saved identity is a live one, or one whose kept record is still to write. A provider is
 * durable when its machine is declared `persist: true`, whether or not its own record is written.
 * An app whose machines are all saved has no such path.
 */
export const nonDurablePaths = (
  machines: ReadonlyMap<string, Compiled>,
  world: World,
  persisted: (actor: ActorId) => boolean,
) => {
  const found = new Map<string, ActorId>();

  if ([...machines.values()].every((m) => m.persist)) return found;

  const waiting = [...world.marked.values()].flatMap((m) =>
    Mark.$is("Actor")(m) && !world.incarnations.has(actorKey(m.actor))
      ? Option.toArray(Option.fromUndefinedOr(world.records.get(actorKey(m.actor))))
      : [],
  );

  const empty: Wiring = new Map();

  const consumers = [
    // A live consumer's providers are live: their bindings are read from their incarnations.
    ...[...world.incarnations.values()].map((i) => ({
      actor: i.actor,
      bound: i.bound,
      graph: empty,
    })),
    ...waiting.map((r) => ({ actor: r.actor, bound: r.context, graph: r.graph })),
  ].filter((c) => c.bound.size > 0 && persisted(c.actor));

  for (const consumer of consumers) {
    // RETURN_TYPE: recursive: a durable provider's own providers are read on the way up.
    const walk = (
      bound: ReadonlyMap<string, ActorId>,
      path: ReadonlyArray<string>,
      seen: ReadonlySet<string>,
    ): void => {
      for (const [slot, provider] of bound) {
        const key = actorKey(provider);
        const through = [...path, slot, key];

        if (machines.get(provider.machine)?.persist !== true)
          found.set(through.join(" "), provider);
        else if (!seen.has(key))
          walk(
            world.incarnations.get(key)?.bound ?? consumer.graph.get(key) ?? new Map(),
            through,
            new Set([...seen, key]),
          );
      }
    };

    walk(consumer.bound, [actorKey(consumer.actor), "context"], new Set());
  }

  return found;
};

/**
 * Reports a capture's refusal for unsaved providers when its set of failing paths first refuses,
 * and again only when the set changes; an empty set clears the last one, so a later refusal is
 * reported again.
 */
export const reportNonDurable = (tx: Tx, paths: ReadonlyMap<string, ActorId>) => {
  const last = tx.world().nonDurable;

  if (last.size === paths.size && [...paths.keys()].every((p) => last.has(p))) return;

  tx.replace("nonDurable", new Map(paths));

  if (paths.size > 0)
    tx.act(
      Act.Reported({
        code: "NonDurableContextProvider",
        record: Option.none(),
        reason: [...paths].map(([path, p]) => `${path} (not saved: ${actorKey(p)})`).join("; "),
      }),
    );
};
