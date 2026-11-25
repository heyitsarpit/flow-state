import { describe, expect, it } from "vite-plus/test";
import { account } from "../../../fixtures/transfers/app.ts";
import { Transfers } from "../../../fixtures/transfers/machines/transfers.ts";
import { bankStory } from "../../../fixtures/transfers/stories/usual.ts";
import { checkoutSteps } from "../../../fixtures/shop/stories/usual.ts";
import { Fake, StoryFailed } from "../../../src/host/testing/index.ts";
import { breachesOf } from "../../rules/rules.ts";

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

// Each record's envelope fields, read as JSON, for the envelope kinds' own checks.
const envelopes = (stored: Stored) =>
  [...stored].flatMap(([key, text]) => {
    try {
      const parsed: unknown = JSON.parse(text);

      return typeof parsed === "object" && parsed !== null
        ? [[key, parsed as Record<string, unknown>] as const]
        : [];
    } catch {
      return [];
    }
  });

// What one kind's own change looks like between the store before and after it (Records T2's item).
const changedBy = (kind: (typeof KINDS)[number], before: Stored, after: Stored) => {
  const keysBefore = [...before.keys()].toSorted();
  const keysAfter = [...after.keys()].toSorted();
  const sameKeys = JSON.stringify(keysBefore) === JSON.stringify(keysAfter);
  const textChanged = sameKeys && keysBefore.some((k) => before.get(k) !== after.get(k));
  const old = new Map(envelopes(before));
  const field = (name: string, holds: (was: unknown, now: unknown, has: boolean) => boolean) =>
    envelopes(after).some(
      ([key, env]) => old.has(key) && holds(old.get(key)?.[name], env[name], name in env),
    );

  switch (kind) {
    case "deleteKey":
      return keysAfter.length === keysBefore.length - 1;
    case "copyToOwner":
    case "workBesideLegacy":
      return keysAfter.length === keysBefore.length + 1;
    case "swapKindPrefix":
    case "changeName":
    case "localName":
      return keysAfter.length === keysBefore.length && !sameKeys;
    case "formatPlusOne":
      return field("format", (was, now) => typeof was === "number" && now === was + 1);
    case "formatZero":
      return field("format", (was, now) => was !== 0 && now === 0);
    case "formatNull":
      return field("format", (_, now, has) => has && now === null);
    case "formatString":
      return field("format", (_, now) => typeof now === "string");
    case "formatFraction":
      return field("format", (_, now) => typeof now === "number" && !Number.isInteger(now));
    case "formatAbsent":
      return field("format", (was, _, has) => was !== undefined && !has);
    case "shapeChanged":
      return field("shape", (was, now, has) => has && JSON.stringify(was) !== JSON.stringify(now));
    case "shapeAbsent":
      return field("shape", (was, _, has) => was !== undefined && !has);
    case "extraField":
      return envelopes(after).some(
        ([key, env]) =>
          old.has(key) && Object.keys(env).length > Object.keys(old.get(key) ?? {}).length,
      );
    default:
      return textChanged;
  }
};

const testing = () => import("../../../src/host/testing/index.ts");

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
      const own = MUTATION_KINDS[KINDS.indexOf(kind)];
      let applied = 0;

      for (const story of saved) {
        const run = await story
          .checkpoint("unmutated")
          .world(Fake.storage.mutate(own))
          .checkpoint("mutated store")
          .reloadTab("main")
          .checkpoint("mutated")
          .run()
          .catch((e: unknown) => {
            // A kind that finds no record to change in this world is a script fault, not a breach.
            if (e instanceof StoryFailed && e.problem.includes("no record")) return undefined;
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
        expect(breachesOf(run)).toEqual([]);
      }

      expect(applied).toBeGreaterThan(0);
    });
});
