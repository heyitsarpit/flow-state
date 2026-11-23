import { describe, expect, it } from "vite-plus/test";
import { generate } from "../../../src/host/testing/index.ts";

// The fragment fixtures' samples, which join the generated runs, profiles, the stress generator and
// the pair sweep once registered: each draws a run with evidence (fixtures.md, step samples).

const sets = [
  [
    "home",
    () => import("../../../fixtures/home/stories/fragment-samples.ts").then((m) => m.probesSamples),
  ],
  [
    "chat",
    () =>
      import("../../../fixtures/chat/stories/fragment-samples.ts").then((m) => m.composerSamples),
  ],
  [
    "shop",
    () =>
      import("../../../fixtures/shop/stories/fragment-samples.ts").then(
        (m) => m.checkoutFragmentSamples,
      ),
  ],
  [
    "wizard",
    () =>
      import("../../../fixtures/wizard/stories/fragment-samples.ts").then((m) => m.quoteSamples),
  ],
  [
    "kanban",
    () => import("../../../fixtures/kanban/stories/samples.ts").then((m) => m.boardSamples),
  ],
  [
    "draft",
    () =>
      import("../../../fixtures/draft/stories/fragment-samples.ts").then((m) => m.sectionsSamples),
  ],
  [
    "transfers",
    () =>
      import("../../../fixtures/transfers/stories/fragment-samples.ts").then(
        (m) => m.stepUpSamples,
      ),
  ],
  [
    "sign-in",
    () =>
      import("../../../fixtures/sign-in/stories/fragment-samples.ts").then((m) => m.reauthSamples),
  ],
  [
    "sync",
    () => import("../../../fixtures/sync/stories/fragment-samples.ts").then((m) => m.limitSamples),
  ],
  [
    "search",
    () =>
      import("../../../fixtures/search/stories/fragment-samples.ts").then((m) => m.filterSamples),
  ],
] as const;

describe("the fragment fixtures' samples (fixtures.md, step samples)", () => {
  for (const [name, load] of sets)
    it(`fixtures.md step samples: ${name}'s fragment samples draw a usual and a stress run with evidence`, async () => {
      const samples = await load();

      expect(generate(samples, { drawing: "usual", seed: 1 }).run.evidence.length).toBeGreaterThan(
        0,
      );
      expect(generate(samples, { drawing: "stress", seed: 1 }).run.evidence.length).toBeGreaterThan(
        0,
      );
    });
});
