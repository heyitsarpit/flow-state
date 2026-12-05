import { Option, Predicate, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { account } from "../../fixtures/transfers/app.ts";
import { Transfers } from "../../fixtures/transfers/machines/transfers.ts";
import { bankStory } from "../../fixtures/transfers/stories/usual.ts";
import { checkoutSteps } from "../../fixtures/shop/stories/usual.ts";
import { Fake, StoryScriptFault } from "../../src/host/testing/index.ts";
import { brokenOf } from "../rules/rules.ts";

// The stored-text mutations (Records T2, T3; Host Q8): Records' alphabet as data, and the world
// word `Fake.storage.mutate(kind)` that applies one mutation to the stored records before the next
// open. Each kind applies to at least one of the two saved worlds below, and over each one it
// applies to, the reopened run boots and keeps every run rule (Records R5, R6, I1 to I7, I11).

// Records T2's alphabet, by name; the build may
// rename them, keeping one kind per T2 item.
const KINDS = [
  "deleteKey",
  "copyToOwner",
  "swapKindPrefix",
  "changeName",
  "localName",
  "formatPlusOne",
  "formatZero",
  "formatNull",
  "formatString",
  "formatFraction",
  "formatAbsent",
  "shapeChanged",
  "shapeAbsent",
  "extraField",
  "deleteField",
  "addField",
  "nullField",
  "swapType",
  "emptyCollection",
  "attemptTwice",
  "workBesideLegacy",
  "emptyLaneEntry",
  "restHoldsKey",
  "nameAbsent",
  "leafUnreadable",
  "machineUndeclared",
  "machineLazy",
] as const;

type Stored = ReadonlyMap<string, string>;

const Envelope = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json));

const sameJson = Schema.toEquivalence(Schema.Json);

// Each record's envelope fields, read as JSON, for the envelope kinds' own checks.
const envelopes = (stored: Stored) =>
  [...stored].flatMap(([key, text]) =>
    Option.toArray(
      Option.map(Schema.decodeUnknownOption(Envelope)(text), (env) => [key, env] as const),
    ),
  );

type Field = (was: Option.Option<Schema.Json>, now: Option.Option<Schema.Json>) => boolean;

// What one kind's own change looks like between the store before and after it (Records T2's item).
const changedBy = (kind: (typeof KINDS)[number], before: Stored, after: Stored) => {
  const keysBefore = [...before.keys()].toSorted();
  const keysAfter = [...after.keys()].toSorted();

  const sameKeys =
    keysBefore.length === keysAfter.length && keysBefore.every((k, n) => k === keysAfter[n]);

  const textChanged = sameKeys && keysBefore.some((k) => before.get(k) !== after.get(k));
  const old = new Map(envelopes(before));

  // Whether some record the store held before changed this envelope field as `holds` says.
  const field = (name: string, holds: Field) =>
    envelopes(after).some(([key, env]) =>
      Option.exists(Option.fromUndefinedOr(old.get(key)), (was) =>
        holds(Option.fromUndefinedOr(was[name]), Option.fromUndefinedOr(env[name])),
      ),
    );

  const number = (j: Option.Option<Schema.Json>) => Option.filter(j, Predicate.isNumber);

  const checks: Record<(typeof KINDS)[number], () => boolean> = {
    deleteKey: () => keysAfter.length === keysBefore.length - 1,
    copyToOwner: () => keysAfter.length === keysBefore.length + 1,
    workBesideLegacy: () => keysAfter.length === keysBefore.length + 1,
    swapKindPrefix: () => keysAfter.length === keysBefore.length && !sameKeys,
    changeName: () => keysAfter.length === keysBefore.length && !sameKeys,
    localName: () => keysAfter.length === keysBefore.length && !sameKeys,
    formatPlusOne: () =>
      field("format", (was, now) =>
        Option.exists(number(was), (w) => Option.exists(number(now), (n) => n === w + 1)),
      ),
    formatZero: () =>
      field("format", (was, now) => !Option.contains(was, 0) && Option.contains(now, 0)),
    formatNull: () => field("format", (_, now) => Option.contains(now, null)),
    formatString: () => field("format", (_, now) => Option.exists(now, Predicate.isString)),
    formatFraction: () =>
      field("format", (_, now) => Option.exists(number(now), (n) => !Number.isInteger(n))),
    formatAbsent: () => field("format", (was, now) => Option.isSome(was) && Option.isNone(now)),
    shapeChanged: () =>
      field("shape", (was, now) =>
        Option.exists(now, (n) => !Option.exists(was, (w) => sameJson(w, n))),
      ),
    shapeAbsent: () => field("shape", (was, now) => Option.isSome(was) && Option.isNone(now)),
    extraField: () =>
      envelopes(after).some(([key, env]) =>
        Option.exists(
          Option.fromUndefinedOr(old.get(key)),
          (was) => Object.keys(env).length > Object.keys(was).length,
        ),
      ),
    deleteField: () => textChanged,
    addField: () => textChanged,
    nullField: () => textChanged,
    swapType: () => textChanged,
    emptyCollection: () => textChanged,
    attemptTwice: () => textChanged,
    emptyLaneEntry: () => textChanged,
    restHoldsKey: () => textChanged,
    nameAbsent: () => textChanged,
    leafUnreadable: () => textChanged,
    machineUndeclared: () => textChanged,
    machineLazy: () => textChanged,
  };

  return checks[kind]();
};

const testing = () => import("../../src/host/testing/index.ts");

// Two saved worlds: a bank account with a sent transfer and its lane, and a shop checkout across a
// reload, whose records hold slots, refs and fragments.
const saved = [
  bankStory("mutate/bank")
    .ensure(account)
    .send(account, Transfers.E.Send({ transferId: "t1", cents: 5 })),
  checkoutSteps,
] as const;

describe("the mutation alphabet as data (Records T2)", () => {
  it("Records T2: MUTATION_KINDS holds one kind per item of the alphabet", async () => {
    const { MUTATION_KINDS } = await testing();

    expect(MUTATION_KINDS).toHaveLength(KINDS.length);
  });

  for (const kind of KINDS)
    it(`Records T2, R5, R6: mutate(${kind}) makes its own change to a saved world, which then boots and keeps every run rule`, async () => {
      const { MUTATION_KINDS } = await testing();
      const own = MUTATION_KINDS[KINDS.indexOf(kind)] ?? kind;
      let applied = 0;

      for (const story of saved) {
        const run = await story
          .checkpoint("unmutated")
          .world(Fake.storage.mutate(own))
          .checkpoint("mutated store")
          .reload()
          .checkpoint("mutated")
          .run()
          .catch((e: unknown) => {
            // A kind that finds no record to change in this world is a script fault, not a breach.
            if (e instanceof StoryScriptFault && e.problem.includes("no record")) return undefined;
            throw e;
          });

        if (run === undefined) continue;
        applied += 1;

        expect(
          changedBy(
            kind,
            run.checkpoints.unmutated.records.stored,
            run.checkpoints["mutated store"].records.stored,
          ),
        ).toBe(true);
        expect(brokenOf(run)).toEqual([]);
      }

      expect(applied).toBeGreaterThan(0);
    });
});
