import { describe, it } from "vite-plus/test";
import { menuBusy } from "../../fixtures/kanban/stories/menu.ts";
import { LIMITS } from "../limits.ts";
import { sweptClean } from "../fragments.ts";
import { deepPositions } from "./shards.ts";
import { fixtureStories } from "./sweep.ts";

// The load Stories (`<app>/load-...`), the card menu's among them though no manifest lists it:
// the default suite sweeps each at its sampled positions, and this file at more.
const loads = [...fixtureStories.filter((s) => s.id.includes("/load-")), menuBusy];

describe("the reload sweep of the load Stories, at evenly spaced positions", () => {
  for (const story of loads)
    it(
      `Changes I14: a reload at spaced steps of ${story.id} breaks no run rule`,
      async () => {
        await sweptClean([story], deepPositions);
      },
      LIMITS.fragmentSweep,
    );
});
