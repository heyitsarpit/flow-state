import { Effect, Predicate } from "effect";
import type { Rule } from "../../src/host/testing/index.ts";
import type { Runtime } from "../../src/index.ts";
import { makeRule } from "./broken.ts";

// A run's evidence as the emit rule reads it: the writer's own Turn record names each part's emits
// in walk order, and each emit is projected as an `Emitted` record.
type Who = { readonly machine: string; readonly name: string };

type TurnRead = {
  readonly _tag: "Turn";
  readonly actor: Who;
  readonly parts: ReadonlyArray<{
    readonly address: string;
    readonly emits: ReadonlyArray<string>;
  }>;
};

type PublishedRead = { readonly _tag: "Published"; readonly actor: Who; readonly why: string };

type EmittedRead = {
  readonly _tag: "Emitted";
  readonly actor: Who;
  readonly address: string;
  readonly name: string;
};

type Read = TurnRead | PublishedRead | EmittedRead | { readonly _tag: string };

// RETURN_TYPE: a type guard states the record it narrows to.
const isTurn = (e: Read): e is TurnRead =>
  Predicate.isTagged(e, "Turn") && "parts" in e && "actor" in e;

// RETURN_TYPE: a type guard states the record it narrows to.
const isPublished = (e: Read): e is PublishedRead =>
  Predicate.isTagged(e, "Published") && "why" in e && "actor" in e;

// RETURN_TYPE: a type guard states the record it narrows to.
const isEmitted = (e: Read): e is EmittedRead =>
  Predicate.isTagged(e, "Emitted") && "name" in e && "actor" in e;

const same = (a: Who, b: Who) => a.machine === b.machine && a.name === b.name;

// What a run owes each actor: the emits its last Turn named, still to be recorded, and whether its
// Published came; and the breaches found so far.
type Owed = {
  readonly open: Map<string, { readonly actor: Who; left: Array<string>; published: boolean }>;
  readonly breaches: Array<string>;
};

const keyOf = (who: Who) => `${who.machine}/${who.name}`;

const settle = (owed: Owed, who: Who) => {
  const open = owed.open.get(keyOf(who));

  if (open !== undefined && open.left.length > 0)
    owed.breaches.push(`${keyOf(who)} lost ${open.left.join(", ")}`);
  owed.open.delete(keyOf(who));
};

const turned = (
  owed: Owed,
  who: Who,
  parts: ReadonlyArray<{ readonly address: string; readonly emits: ReadonlyArray<string> }>,
) => {
  settle(owed, who);
  owed.open.set(keyOf(who), {
    actor: who,
    left: parts.flatMap((p) => p.emits.map((name) => `${p.address}:${name}`)),
    published: false,
  });
};

const published = (owed: Owed, who: Who, why: string) => {
  const open = owed.open.get(keyOf(who));

  if (open !== undefined && !open.published && why === "Turn") open.published = true;
  else settle(owed, who);
};

const emitted = (owed: Owed, who: Who, told: string, at: number) => {
  const open = owed.open.get(keyOf(who));

  if (open === undefined || !open.published || open.left[0] !== told || !same(open.actor, who))
    owed.breaches.push(`${keyOf(who)} made up ${told} at ${String(at)}`);
  else open.left.shift();
};

// One record of a run, as the rule reads it: a Turn, a Published or an Emitted of one actor.
const visit = (owed: Owed, e: Read, at: number) => {
  if (isTurn(e)) turned(owed, e.actor, e.parts);
  else if (isPublished(e)) published(owed, e.actor, e.why);
  else if (isEmitted(e)) emitted(owed, e.actor, `${e.address}:${e.name}`, at);
};

/**
 * The emit run rule (Changes R19, I5), judged on any run's evidence: each Turn's emits, as its own
 * record names them, are recorded right after that turn's Published record, in walk order, before
 * the actor's next Turn or Published record; and no emit is recorded that a Turn did not name. A
 * build that names emits and records none breaks it, as does one that records emits of a refused
 * turn, before the publication, out of order or under another address. Returns each breach.
 */
export const emitBreaches = (run: { readonly evidence: ReadonlyArray<Read> }) => {
  const owed: Owed = { open: new Map(), breaches: [] };

  for (const [at, e] of run.evidence.entries()) visit(owed, e, at);

  for (const open of owed.open.values()) settle(owed, open.actor);

  return owed.breaches;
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

/**
 * Changes R19 and I5 as a run rule: every run's emits are each turn's own, recorded after its
 * publication, in walk order.
 */
export const emitsAfterPublication: Rule = makeRule("Changes R19, I5", (run) => emitBreaches(run));
