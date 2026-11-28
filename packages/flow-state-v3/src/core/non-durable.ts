import { Option } from "effect";
import type { Compiled } from "./compiled.ts";
import { Act } from "./evidence-of.ts";
import type { Tx } from "./tx.ts";
import { type ActorId, actorKey, Mark, type Wiring, type World } from "./world.ts";

const NONE: ReadonlyMap<string, ActorId> = new Map();

const NO_GRAPH: Wiring = new Map();

const NO_KEYS: ReadonlySet<string> = new Set();

// A saved identity whose wiring a capture reads, with its bindings and the graph its record keeps.
type Consumer = {
  readonly actor: ActorId;
  readonly bound: ReadonlyMap<string, ActorId>;
  readonly graph: Wiring;
};

// The saved identities with bindings: each live one, whose providers are live and read from their
// incarnations, and each whose kept record is still to write.
const consumersOf = (world: World, persisted: (actor: ActorId) => boolean) => {
  const consumers: Array<Consumer> = [];

  for (const i of world.incarnations.values())
    if (i.bound.size > 0) consumers.push({ actor: i.actor, bound: i.bound, graph: NO_GRAPH });

  for (const m of world.marked.values()) {
    const record = Mark.$is("Actor")(m) ? world.records.get(actorKey(m.actor)) : undefined;

    if (record !== undefined && !world.incarnations.has(actorKey(record.actor)))
      consumers.push({ actor: record.actor, bound: record.context, graph: record.graph });
  }

  return consumers.filter((c) => c.bound.size > 0 && persisted(c.actor));
};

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
  const saved = (machine: string) => machines.get(machine)?.persist === true;

  if ([...machines.keys()].every(saved)) return found;

  // RETURN_TYPE: recursive: a durable provider's own providers are read on the way up.
  const walk = (
    bound: ReadonlyMap<string, ActorId>,
    graph: Wiring,
    path: ReadonlyArray<string>,
    seen: ReadonlySet<string>,
  ): void => {
    for (const [slot, provider] of bound) {
      const key = actorKey(provider);
      const through = [...path, slot, key];
      const next = world.incarnations.get(key)?.bound ?? graph.get(key) ?? NONE;

      if (!saved(provider.machine)) found.set(through.join(" "), provider);
      else if (!seen.has(key)) walk(next, graph, through, new Set([...seen, key]));
    }
  };

  for (const c of consumersOf(world, persisted))
    walk(c.bound, c.graph, [actorKey(c.actor), "context"], NO_KEYS);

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
