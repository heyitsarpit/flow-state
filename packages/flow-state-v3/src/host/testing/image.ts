import { Option } from "effect";
import { asItIs } from "../../core/frozen.ts";
import { positionKey, workKey } from "../../core/persist.ts";
import { Input, step } from "../../core/step.ts";
import { retain } from "../../core/tx.ts";
import { type ActorId, actorKey, Mark, type Marks, type World } from "../../core/world.ts";
import type { Machines } from "../../core/tx.ts";
import { LOCAL_PREFIX } from "../../core/identity.ts";
import { makeScheduleSteps } from "../owners/schedule-steps.ts";

/**
 * Whether a record key is one a committed cut's image covers: a persisted identity's actor or work
 * record.
 */
export const isImageKey = (key: string) => key.startsWith("actor/") || key.startsWith("work/");

/**
 * The image of a World: the actor and work records the core's own capture of every persisted
 * identity would write now, with the keys a boot kept, and a withheld identity's keys, riding along
 * as the store holds them.
 *
 * **Details**
 *
 * A capture only reads the World, so running one over every identity changes nothing; its batch
 * is discarded, and the World is retained first, so the Runtime's next step copies what it writes. The image covers only actor and work keys: what the store holds beside them is not
 * an identity's record.
 */
export const imageOf = (
  machines: Machines,
  world: World,
  now: number,
  stored: ReadonlyMap<string, string>,
) => {
  const actors = new Map<string, ActorId>();

  for (const { actor } of [
    ...world.incarnations.values(),
    ...world.records.values(),
    ...world.lanes.values(),
    ...world.displaced.values(),
    ...[...world.owed.values()].flat(),
  ])
    if (machines.get(actor.machine)?.persist === true && !actor.name.startsWith(LOCAL_PREFIX))
      actors.set(actorKey(actor), actor);

  const again: Marks = new Map<string, Mark>(
    [...actors.values()].flatMap((actor) => [
      [positionKey(actor), Mark.Actor({ actor })] as const,
      [workKey(actor), Mark.Work({ actor })] as const,
    ]),
  );

  retain(world);

  const { commands } = step(machines, world, Input.Capture({ tickets: [], again }), {
    now,
    seed: "",
    admit: asItIs,
    step: makeScheduleSteps(),
  });

  // An identity whose actor record cannot encode is withheld whole: its keys keep what was saved.
  const withheldKeys = new Set(
    [...world.withheld.values()].flatMap((actor) => [positionKey(actor), workKey(actor)]),
  );

  const written = commands.flatMap((c) => (c._tag === "Write" ? c.writes : []));

  return new Map([
    ...written.flatMap((w) =>
      isImageKey(w.key)
        ? Option.toArray(Option.map(w.record, (text) => [w.key, text] as const))
        : [],
    ),
    ...[...stored].filter(
      ([key]) => isImageKey(key) && (world.kept.has(key) || withheldKeys.has(key)),
    ),
  ]);
};
