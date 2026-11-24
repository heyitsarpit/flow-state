import { Effect } from "effect";
import type { Runtime } from "../../src/index.ts";

// A run's evidence as the emit rule reads it: the writer's own Turn record names each part's emits
// in walk order, and each emit is projected as an `Emitted` record.
type Who = { readonly machine: string; readonly name: string };

type Read =
  | {
      readonly _tag: "Turn";
      readonly actor: Who;
      readonly parts: ReadonlyArray<{
        readonly address: string;
        readonly emits: ReadonlyArray<string>;
      }>;
    }
  | { readonly _tag: "Published"; readonly actor: Who; readonly why: string }
  | {
      readonly _tag: "Emitted";
      readonly actor: Who;
      readonly address: string;
      readonly name: string;
    }
  | { readonly _tag: string };

const same = (a: Who, b: Who) => a.machine === b.machine && a.name === b.name;

const whoOf = (e: Read) => ("actor" in e ? e.actor : undefined);

/**
 * The emit run rule (Changes R19, I5), judged on any run's evidence: each Turn's emits, as its own
 * record names them, are recorded right after that turn's Published record, in walk order, before
 * the actor's next Turn or Published record; and no emit is recorded that a Turn did not name. A
 * build that names emits and records none breaks it, as does one that records emits of a refused
 * turn, before the publication, out of order or under another address. Returns each breach.
 */
export const emitBreaches = (run: { readonly evidence: ReadonlyArray<Read> }) => {
  const breaches: Array<string> = [];
  const owed = new Map<string, { readonly actor: Who; left: Array<string>; published: boolean }>();
  const keyOf = (who: Who) => `${who.machine}/${who.name}`;
  const settle = (who: Who) => {
    const open = owed.get(keyOf(who));

    if (open !== undefined && open.left.length > 0)
      breaches.push(`${keyOf(who)} lost ${open.left.join(", ")}`);
    owed.delete(keyOf(who));
  };

  run.evidence.forEach((e, at) => {
    const who = whoOf(e);

    if (who === undefined) return;

    if (e._tag === "Turn" && "parts" in e) {
      settle(who);
      owed.set(keyOf(who), {
        actor: who,
        left: e.parts.flatMap((p) => p.emits.map((name) => `${p.address}:${name}`)),
        published: false,
      });
    } else if (e._tag === "Published" && "why" in e) {
      const open = owed.get(keyOf(who));

      if (open !== undefined && !open.published && e.why === "Turn") open.published = true;
      else settle(who);
    } else if (e._tag === "Emitted" && "name" in e) {
      const open = owed.get(keyOf(who));
      const told = `${e.address}:${e.name}`;

      if (open === undefined || !open.published || open.left[0] !== told || !same(open.actor, who))
        breaches.push(`${keyOf(who)} made up ${told} at ${String(at)}`);
      else open.left.shift();
    }
  });

  for (const open of [...owed.values()]) settle(open.actor);

  return breaches;
};

/**
 * Lets a Runtime's forked work run until `done` holds, a bounded number of yields, so a test waits
 * on what it observes and never on a clock.
 */
export const settled = async <R>(runtime: Runtime<R>, done: () => boolean) => {
  for (let tries = 0; tries < 1000 && !done(); tries += 1)
    // oxlint-disable-next-line no-await-in-loop -- each yield lets the Runtime's work run once
    await runtime.runPromise(Effect.yieldNow);

  return done();
};
