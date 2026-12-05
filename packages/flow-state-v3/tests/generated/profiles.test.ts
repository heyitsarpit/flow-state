import { describe, expect, it } from "vite-plus/test";
import { Evidence } from "../../src/host/internals.ts";
import { generate, print } from "../../src/host/testing/index.ts";
import { samples as pay } from "../../fixtures/shop/stories/usual.ts";

// The profiles' shapes and mixes are measured over many seeds in profiles.stress.test.ts; the
// default suite keeps the seed's determinism.
describe("generated runs: seeds (Testing O6)", () => {
  it("the same seed gives the same steps and the same printed Story; another seed gives others", () => {
    // Seed 2's run is a long one; seed 3's ends in a disposal before it does much.
    const one = generate(pay, { drawing: "stress", seed: 2 });
    const again = generate(pay, { drawing: "stress", seed: 2 });
    const other = generate(pay, { drawing: "stress", seed: 4 });

    expect(again.steps).toEqual(one.steps);
    expect(print(pay, "x", again.steps)).toBe(print(pay, "x", one.steps));
    expect(other.steps).not.toEqual(one.steps);
    expect(one.run.evidence.filter((e) => Evidence.$is("Turn")(e)).length).toBeGreaterThan(10);
  });
});
