import { describe, expect, it } from "vite-plus/test";
import { brokenOf } from "./rules.ts";
import { slices } from "./sweep.ts";

describe("run rules: every fixture Story but the stress ones keeps every rule", () => {
  for (const story of slices.rest)
    it(story.id, async () => {
      expect(brokenOf(await story.run())).toEqual([]);
    });
});
