import { savedInstancesOf, savedSchedulesOf } from "./schedule-restore.ts";
import type { Machines } from "./tx.ts";
import {
  type ActorId,
  actorKey,
  type ActorRecord,
  type Incarnation,
  type Wiring,
  type World,
} from "./world.ts";

/**
 * The bindings of every provider up a consumer's graph: a provider started for it again, saved or
 * not, binds as it did, even when it has no record of its own yet.
 */
export const graphIn = (world: World, incarnation: Incarnation) => {
  const graph = new Map<string, ReadonlyMap<string, ActorId>>();

  // RETURN_TYPE: recursive: a provider's own providers are read on the way up.
  const walk = (consumer: Incarnation): void => {
    for (const provider of consumer.bound.values()) {
      const key = actorKey(provider);
      const live = world.incarnations.get(key);

      if (live !== undefined && !graph.has(key)) {
        graph.set(key, live.bound);
        walk(live);
      }
    }
  };

  walk(incarnation);

  return graph;
};

/**
 * A live incarnation's record, as a capture writes it.
 */
// RETURN_TYPE: the Runtime's copy of a record, whose schedule list stays the record's shape.
export const recordIn = (
  machines: Machines,
  incarnation: Incarnation,
  graph: Wiring,
): ActorRecord => ({
  actor: incarnation.actor,
  state: incarnation.state,
  memory: incarnation.memory,
  instances: incarnation.instances,
  instanceSchedules: savedInstancesOf(incarnation),
  schedules: savedSchedulesOf(machines, incarnation),
  bookmarks: incarnation.bookmarks,
  context: incarnation.bound,
  seen: new Map([...incarnation.context].filter(([slot]) => incarnation.bound.has(slot))),
  baselines: incarnation.baselines,
  graph,
});
