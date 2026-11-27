import { describe, expect, it } from "vite-plus/test";
import { runRules } from "../../fixtures/rules.ts";
import { checkout, shopSetup } from "../../fixtures/shop/app.ts";
import { Shop } from "../../fixtures/services/shop/server/shop.ts";
import {
  Fake,
  propertyTest,
  PropertyTestFailed,
  Story,
  StoryFailed,
  StoryScriptFault,
} from "../../src/host/testing/index.ts";
import { FlowError } from "../../src/index.ts";
import { brokenOf, rules } from "../rules/rules.ts";
import { planted, ResendingShopFake } from "./planted.ts";
import { LIMITS } from "../limits.ts";
import { loose } from "../../src/test/loose.ts";

// The names a printed Story uses, in scope as the fixture's own module has them.
const scope = { Story, Fake, shopSetup, ResendingShopFake, checkout, Shop, runRules };

// Evaluates a printed Story's text as the fixture would, after pasting it.
// RETURN_TYPE: evaluated code has no type of its own; the text is a printed Story.
const pasted = (text: string): Story<string> =>
  // oxlint-disable-next-line typescript/no-implied-eval, no-new-func, typescript/no-unsafe-call, typescript/no-unsafe-return -- the test pastes the printed text as code, which is what it checks
  new Function(...Object.keys(scope), `return ${text}`)(...Object.values(scope));

describe("a property named for one of Flow's own rules", () => {
  it("untyped, a property named turn limit is a script fault, so its breaches are never read as a turn limit", async () => {
    const own = { rule: "turn limit", broken: () => [] };

    const caught = await Promise.resolve()
      .then(() => propertyTest(planted, loose({ profile: "usual", properties: [own], seeds: [1] })))
      .then(
        () => undefined,
        (e: unknown) => e,
      );

    // The testing route's door refuses with a FlowError, the script fault kept as its cause.
    const problem =
      caught instanceof FlowError && caught.cause instanceof StoryScriptFault
        ? caught.cause.problem
        : "";

    expect(problem).toContain("a property is named turn limit");
  });
});

describe("a planted fault found from a seed (WriteLanes I6)", () => {
  it(
    "a port fake that re-sends a lost confirm under a fresh key is found from a seed, shrunk to under ten printed steps, and the printed text, run as code, breaks the same rule",
    async () => {
      const failures = await propertyTest(planted, {
        profile: "stress",
        properties: rules,
        seeds: [82],
      }).then(
        (r) => r.failures,
        (e: unknown) => {
          if (e instanceof PropertyTestFailed) return e.result.failures;
          throw e;
        },
      );

      const [failure, ...more] = failures;

      const story = failure?.story ?? "";
      const printedSteps = story.split("\n").slice(1);

      const again = await pasted(story)
        .run()
        .then(
          (run) => run,
          (e: unknown) => {
            if (e instanceof StoryFailed) return e.run;
            throw e;
          },
        );

      expect(more).toEqual([]);
      expect(failure?.rule).toBe("WriteLanes I6");
      expect(printedSteps.slice(9)).toEqual([]);
      expect(failure?.drawn ?? 0).toBeGreaterThan(10);
      expect(story).toContain("Shop.confirm.drop(");
      expect(brokenOf(again).some((b) => b.summary.startsWith("WriteLanes I6:"))).toBe(true);
    },
    LIMITS.shrink,
  );
});
