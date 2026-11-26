import { describe, it } from "vite-plus/test";
import { LIMITS } from "../limits.ts";
import { sweptClean } from "../fragments.ts";
import { every } from "./sweep.ts";
import { pagerStories } from "../../fixtures/search/stories/pager.ts";
import { menuStories } from "../../fixtures/command-palette/stories/told.ts";

// The machine Stories no manifest lists, so the reload sweeps of `sweep.ts` never run them: their
// own tests sweep them at sampled positions, and this file at every position.
describe("the reload sweep of the Stories no manifest lists, at every position", () => {
  it(
    "Changes I14: a reload at every step of the pager's and the palette menu's Stories breaks no run rule",
    async () => {
      await sweptClean(
        [...Object.values(pagerStories), ...Object.values(menuStories)],
        () => every,
      );
    },
    LIMITS.reloadSweep,
  );
});
