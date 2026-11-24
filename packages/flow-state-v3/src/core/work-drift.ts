import { Equivalence, Option, Result } from "effect";
import type { Compiled } from "./compiled.ts";
import { rowsOf } from "./ledger.ts";
import { encodeWork, type WorkParts } from "./record-work.ts";
import { type ActorId, actorKey, type World } from "./world.ts";

/**
 * What an identity's work record is written from, read from the World: its lanes, the displaced
 * Attempts it owes, the rows owed to it and the parts it carries.
 */
export const workPartsOf = (world: World, actor: ActorId) =>
  ({
    actor,
    lanes: [...(world.lanesOfActor.get(actorKey(actor)) ?? [])].flatMap((id) => {
      const lane = world.lanes.get(id);

      return lane === undefined ? [] : [[id, lane] as const];
    }),
    displaced: [...world.displaced.values()].filter((d) => actorKey(d.actor) === actorKey(actor)),
    rows: rowsOf(world.owed, actor),
    carried: world.carried.get(actorKey(actor)) ?? [],
  }) satisfies WorkParts;

type Work = ReturnType<typeof encodeWork>;

// Whether two writes of a work record agree: the same text and counts, or the same reason.
const sameWork = (a: Work, b: Work) =>
  Result.isSuccess(a) && Result.isSuccess(b)
    ? Option.makeEquivalence(Equivalence.String)(a.success.text, b.success.text) &&
      a.success.unsaved === b.success.unsaved &&
      a.success.lost === b.success.lost
    : Result.isFailure(a) && Result.isFailure(b) && a.failure === b.failure;

/**
 * The identities whose work record, written from the parts kept since earlier captures, differs
 * from one written fresh from every part; empty when each kept part matches its fresh form.
 *
 * **When to use**
 *
 * In test tooling, beside the world's index and alarm checks, at every cut.
 */
export const workDrift = (world: World, machines: ReadonlyMap<string, Compiled>) => {
  const actors = new Map<string, ActorId>();

  for (const lane of world.lanes.values()) actors.set(actorKey(lane.actor), lane.actor);

  for (const d of world.displaced.values()) actors.set(actorKey(d.actor), d.actor);

  for (const rows of world.owed.values())
    for (const row of rows) actors.set(actorKey(row.actor), row.actor);

  return [...actors.values()].flatMap((actor) => {
    const parts = workPartsOf(world, actor);

    return sameWork(encodeWork(machines, parts), encodeWork(machines, parts, false))
      ? []
      : [actorKey(actor)];
  });
};
