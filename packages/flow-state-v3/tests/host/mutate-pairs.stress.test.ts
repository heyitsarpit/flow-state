import { describe, expect, it } from "vite-plus/test";
import { account } from "../../fixtures/transfers/app.ts";
import { Transfers } from "../../fixtures/transfers/machines/transfers.ts";
import { bankStory } from "../../fixtures/transfers/stories/usual.ts";
import { checkoutSteps } from "../../fixtures/shop/stories/usual.ts";
import { Fake, StoryScriptFault } from "../../src/host/testing/index.ts";
import { brokenOf } from "../rules/rules.ts";

// Every pair of mutations on one identity (Records T2, "every single mutation and every pair on
// one identity"), one row per first kind, under the stress flag, over the two saved worlds the
// single mutations use: a kind changes only the records it finds, and the slot, ref and fragment
// kinds find theirs in the shop's. Records T2's sequences (a kill before or after the
// acknowledgement, a hear, a reload) are the sequence sweep's.

const testing = () => import("../../src/host/testing/index.ts");

const saved = [
  bankStory("mutate/pairs")
    .ensure(account)
    .send(account, Transfers.E.Send({ transferId: "t1", cents: 5 })),
  checkoutSteps,
] as const;

describe("pairs of mutations (Records T2)", () => {
  for (let first = 0; first < 27; first++)
    it(`Records T2: mutation ${String(first)} followed by every kind keeps every run rule`, async () => {
      const { MUTATION_KINDS } = await testing();
      const kinds = MUTATION_KINDS;
      const broken: Array<string> = [];
      let applied = 0;

      for (const then of kinds)
        for (const story of saved) {
          const run = await story
            .world(Fake.storage.mutate(kinds[first] ?? then), Fake.storage.mutate(then))
            .reload()
            .run()
            .catch((e: unknown) => {
              if (e instanceof StoryScriptFault && e.problem.includes("no record"))
                return undefined;
              throw e;
            });

          if (run !== undefined) applied += 1;

          if (run !== undefined)
            broken.push(
              ...brokenOf(run).map((b) => `${String(kinds[first])} then ${then}: ${b.summary}`),
            );
        }

      expect(applied).toBeGreaterThan(0);
      expect(broken).toEqual([]);
    });
});
