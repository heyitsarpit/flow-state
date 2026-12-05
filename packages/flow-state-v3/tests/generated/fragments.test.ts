import { describe, expect, it } from "vite-plus/test";
import { generate, type Samples } from "../../src/host/testing/index.ts";

// The fragment fixtures' samples, which join the generated runs, profiles, the stress generator and
// the pair sweep once registered: each draws a run with evidence (fixtures.md, step samples).

// How many evidence records a usual and a stress run of the samples draw.
const drawn = <S extends Samples>(samples: S) =>
  (["usual", "stress"] as const).map(
    (drawing) => generate(samples, { drawing, seed: 1 }).run.evidence.length,
  );

const sets = [
  [
    "home",
    () =>
      import("../../fixtures/home/stories/fragment-samples.ts").then((m) => drawn(m.probesSamples)),
  ],
  [
    "chat",
    () =>
      import("../../fixtures/chat/stories/fragment-samples.ts").then((m) =>
        drawn(m.composerSamples),
      ),
  ],
  [
    "shop",
    () =>
      import("../../fixtures/shop/stories/fragment-samples.ts").then((m) =>
        drawn(m.checkoutFragmentSamples),
      ),
  ],
  [
    "wizard",
    () =>
      import("../../fixtures/wizard/stories/fragment-samples.ts").then((m) =>
        drawn(m.quoteSamples),
      ),
  ],
  [
    "kanban",
    () => import("../../fixtures/kanban/stories/samples.ts").then((m) => drawn(m.boardSamples)),
  ],
  [
    "draft",
    () =>
      import("../../fixtures/draft/stories/fragment-samples.ts").then((m) =>
        drawn(m.sectionsSamples),
      ),
  ],
  [
    "transfers",
    () =>
      import("../../fixtures/transfers/stories/fragment-samples.ts").then((m) =>
        drawn(m.stepUpSamples),
      ),
  ],
  [
    "sign-in",
    () =>
      import("../../fixtures/sign-in/stories/fragment-samples.ts").then((m) =>
        drawn(m.reauthSamples),
      ),
  ],
  [
    "sync",
    () =>
      import("../../fixtures/sync/stories/fragment-samples.ts").then((m) => drawn(m.limitSamples)),
  ],
  [
    "search",
    () =>
      import("../../fixtures/search/stories/fragment-samples.ts").then((m) =>
        drawn(m.filterSamples),
      ),
  ],
] as const;

describe("the fragment fixtures' samples (fixtures.md, step samples)", () => {
  for (const [name, load] of sets)
    it(`fixtures.md step samples: ${name}'s fragment samples draw a usual and a stress run with evidence`, async () => {
      const [usual, stress] = await load();

      expect(usual).toBeGreaterThan(0);
      expect(stress).toBeGreaterThan(0);
    });
});
