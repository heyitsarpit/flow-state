import { Equal, Predicate } from "effect";
import { Evidence } from "../../src/host/internals.ts";
import { isRefusal, isTurnStart, nameOf } from "./deliveries.ts";
import type { Rule } from "../../src/host/testing/index.ts";
import { makeRule } from "./broken.ts";
import { opensOfEvidence } from "./opens.ts";

const memoryOf = (e: Evidence) => (Evidence.$is("Published")(e) ? e.memory : {});

type Memory = ReturnType<typeof memoryOf>;

// The turns that run no update of their own: an Unhandled, Denied or refused one.
const runsNoUpdate = (e: Evidence, evidence: ReadonlyArray<Evidence>) =>
  Evidence.$is("Unhandled")(e) || Evidence.$is("Denied")(e) || isRefusal(e, evidence);

// A memory whose every field is the same value as before is the same object.
const memoryKept = (before: Memory, now: Memory) =>
  before === now ||
  Object.keys(now).length !== Object.keys(before).length ||
  Object.keys(now).some((k) => !Object.is(before[k], now[k]));

/**
 * Turn I30, over one incarnation's consecutive snapshots: a memory field whose content is unchanged
 * is the same object in the next snapshot.
 *
 * **Gotchas**
 *
 * - A field is judged for snapshots of turns that run no update (Unhandled, Denied, refused): a
 *   turn that runs one may write an equal new value, an application value whose identity is its own
 *   (Turn R24).
 * - The memory object is judged after every turn: when each of its fields is the same value as
 *   before, it is the same object, a state-only move included.
 */
export const unchangedPartsKept: Rule = makeRule("Turn I30", (run) => {
  const last = new Map<string, Memory>();
  const opens = opensOfEvidence(run);
  let quiet = false;

  return run.evidence.flatMap((e, at) => {
    // Each tab's open runs its own Runtime: an actor's snapshots are judged within one open.
    const open = opens[at] ?? "";

    if (Evidence.$is("Incarnated")(e)) last.delete(`${open} ${nameOf(e.actor)}`);

    if (isTurnStart(e, run.evidence)) quiet = runsNoUpdate(e, run.evidence);

    if (!Evidence.$is("Published")(e)) return [];
    const who = nameOf(e.actor);
    const before = last.get(`${open} ${who}`);
    const now = memoryOf(e);
    last.set(`${open} ${who}`, now);

    if (before === undefined) return [];

    const fields = quiet
      ? Object.keys(now).filter(
          (k) =>
            Predicate.isObjectOrArray(now[k]) &&
            !Object.is(before[k], now[k]) &&
            Equal.equals(before[k], now[k]),
        )
      : [];

    const found = fields.map(
      (k) => `Turn I30: ${who}'s memory field ${k} is unchanged but a new object (evidence ${at})`,
    );

    if (!memoryKept(before, now))
      found.unshift(`Turn I30: ${who}'s memory is unchanged but a new object (evidence ${at})`);

    return found;
  });
});
