import { Option } from "effect";
import { alarmActor } from "./alarms.ts";
import { type EntryKey, type Holder, holderText, Placement, Request } from "./entry-view.ts";
import { actorKey, type LaneId, waitOf, type World } from "./world.ts";

/**
 * A world's indexes rebuilt from its facts by scanning: what the step operations keep up to date.
 */
const indexesOf = (world: World) => {
  const lanesOfActor = new Map<string, Set<LaneId>>();
  const laneOfWait = new Map<string, LaneId>();
  const consumersOf = new Map<string, Set<string>>();

  for (const [id, lane] of world.lanes) {
    const key = actorKey(lane.actor);
    lanesOfActor.set(key, (lanesOfActor.get(key) ?? new Set()).add(id));

    const wait = waitOf(lane);

    if (Option.isSome(wait)) laneOfWait.set(wait.value, id);
  }

  for (const incarnation of world.incarnations.values())
    for (const provider of incarnation.bound.values()) {
      const key = actorKey(provider);
      consumersOf.set(key, (consumersOf.get(key) ?? new Set()).add(actorKey(incarnation.actor)));
    }

  return {
    lanesOfActor,
    alarmsOfActor: alarmsOfActorIn(world),
    laneOfWait,
    consumersOf,
    ...entryIndexesOf(world),
  };
};

// Each actor's alarms rebuilt, by key: its schedules' and its grace.
const alarmsOfActorIn = (world: World) => {
  const alarmsOfActor = new Map<string, Set<string>>();

  for (const [key, { alarm }] of world.alarms) {
    const actor = alarmActor(alarm);

    if (Option.isSome(actor)) {
      const holder = actorKey(actor.value);
      alarmsOfActor.set(holder, (alarmsOfActor.get(holder) ?? new Set()).add(key));
    }
  }

  return alarmsOfActor;
};

// The read entries' indexes rebuilt: the entry whose request each call is, and each entry's
// holders, the slots that point at it.
const entryIndexesOf = (world: World) => {
  const callHome = new Map<string, string>();
  const holders = new Map<string, Map<string, Holder>>();

  for (const [key, entry] of world.entries)
    if (Request.$is("Running")(entry.request)) callHome.set(entry.request.call, key);

  const held = (entry: EntryKey, h: Holder) =>
    holders.set(entry, (holders.get(entry) ?? new Map<string, Holder>()).set(holderText(h), h));

  for (const slots of world.slots.values())
    for (const { holder, value } of slots.values()) held(value.entry, holder);

  for (const placed of world.placements.values())
    for (const { holder, value } of placed.values())
      if (Placement.$is("Placed")(value)) held(value.entry, holder);

  return { callHome, holders };
};

const sameEntries = <V>(
  kept: ReadonlyMap<string, V>,
  built: ReadonlyMap<string, V>,
  same: (a: V, b: V) => boolean,
) =>
  kept.size === built.size &&
  [...built].every(([key, value]) => {
    const held = kept.get(key);

    return held !== undefined && same(held, value);
  });

const sameOrder = (a: ReadonlySet<string>, b: ReadonlySet<string>) => {
  const inB = [...b];

  return a.size === b.size && [...a].every((member, at) => inB[at] === member);
};

const sameMembers = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size === b.size && [...a].every((member) => b.has(member));

/**
 * The indexes of a world that differ from their rebuild by {@link indexesOf}: none when every
 * step operation kept them in step. Each identity's lanes must also keep the lanes table's order.
 */
export const indexDrift = (world: World) => {
  const built = indexesOf(world);

  return [
    sameEntries(world.lanesOfActor, built.lanesOfActor, sameOrder) ? [] : ["lanesOfActor"],
    sameEntries(world.alarmsOfActor, built.alarmsOfActor, sameMembers) ? [] : ["alarmsOfActor"],
    sameEntries(world.laneOfWait, built.laneOfWait, (a, b) => a === b) ? [] : ["laneOfWait"],
    sameEntries(world.consumersOf, built.consumersOf, sameMembers) ? [] : ["consumersOf"],
    sameEntries(world.callHome, built.callHome, (a, b) => a === b) ? [] : ["callHome"],
    sameEntries(world.holders, built.holders, (a, b) =>
      sameMembers(new Set(a.keys()), new Set(b.keys())),
    )
      ? []
      : ["holders"],
  ].flat();
};
