import { Option } from "effect";
import { asItIs } from "../../core/frozen.ts";
import { positionKey, workKey } from "../../core/persist.ts";
import { Input, step } from "../../core/step.ts";
import { retain } from "../../core/tx.ts";
import { type ActorId, actorKey, Command, Mark, type Marks, type World } from "../../core/world.ts";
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
    repairSlots: 4,
    admit: asItIs,
    step: makeScheduleSteps(),
  });

  // An identity whose actor record cannot encode is withheld whole: its keys keep what was saved.
  const withheldKeys = new Set(
    [...world.withheld.values()].flatMap((actor) => [positionKey(actor), workKey(actor)]),
  );

  const written = commands.flatMap((c) => (Command.$is("Write")(c) ? c.writes : []));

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

/**
 * A canonical digest of a set of records: its keys sorted, each with its text, hashed to 64 bits.
 * Two record sets have one digest exactly when they hold the same texts under the same keys, but
 * for a collision of about one in 2^64.
 *
 * **When to use**
 *
 * To note a committed cut and the store beside it at every quiescent step without keeping either
 * whole: the committed-prefix rules only ask whether two of them are equal.
 */
export const digestOf = (records: ReadonlyMap<string, string>) => {
  const text = [...records]
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, value]) => `${key}\u0000${value}`)
    .join("\u0001");

  let h1 = 0xde_ad_be_ef;
  let h2 = 0x41_c6_ce_57;

  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2_654_435_761);
    h2 = Math.imul(h2 ^ code, 1_597_334_677);
  }

  h1 = Math.imul(h1 ^ (h1 >>> 16), 2_246_822_507) ^ Math.imul(h2 ^ (h2 >>> 13), 3_266_489_909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2_246_822_507) ^ Math.imul(h1 ^ (h1 >>> 13), 3_266_489_909);

  return `${(h2 >>> 0).toString(16).padStart(8, "0")}${(h1 >>> 0).toString(16).padStart(8, "0")}`;
};
