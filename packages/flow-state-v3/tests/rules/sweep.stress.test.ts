import { describe, expect, it } from "vite-plus/test";
import { LIMITS } from "../limits.ts";
import { brokenOf } from "./rules.ts";
import { slices } from "./sweep.ts";

describe("run rules", () => {
  it(
    "every stress Story keeps every rule",
    async () => {
      for (const story of slices.stress) {
        // oxlint-disable-next-line no-await-in-loop -- one run at a time: each Story is its own world
        expect(brokenOf(await story.run())).toEqual([]);
      }
    },
    LIMITS.runRules,
  );
});
