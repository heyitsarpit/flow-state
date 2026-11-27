import { describe, expect, it } from "vite-plus/test";
import type { Cut } from "../../src/host/testing/index.ts";
import { LIMITS, playedFragments, repairsOf, sweptClean } from "../fragments.ts";

// `CartLine` copies over `Cart`'s lines, a record by line id (`.each({ of: "lines", max: 200 })`:
// one copy per key, in the record's order). Clearing the cart is a raise into every line, each
// handing its id to one filling that folds the cart's wishes. Expected results: Changes R15, W5,
// Instances; Machines O1.

const stories = () => import("../../fixtures/shop/stories/fragments.ts");

const cartAt = async (cut: Cut) =>
  cut.read((await import("../../fixtures/shop/grown-app.ts")).lined);

const lineKeys = async (cut: Cut) =>
  ((await cartAt(cut))?.memory.cartLines ?? []).map((l: { key: string }) => l.key);

describe("cart lines (Changes R13, R15, W5; Machines O1)", () => {
  it("Machines O1: each answered line is a copy keyed by its line id, in the cart's order", async () => {
    const run = await playedFragments((await stories()).clearCart);

    expect(await lineKeys(run.checkpoints.lined)).toEqual(["l000", "l001", "l002"]);
  });

  it("Changes W5: clearing raises into every line, whose fillings fold into one write of the wishes; each answered 0 ends its line", async () => {
    const run = await playedFragments((await stories()).clearCart);

    expect((await cartAt(run.checkpoints.cleared))?.memory.lines).toEqual({});
    expect(await lineKeys(run.checkpoints.cleared)).toEqual([]);
  });

  it(
    "Changes Instances: a line past the cart's `max` gets no copy and is not cleared; once the others go it becomes a copy",
    async () => {
      const run = await playedFragments((await stories()).clearManyLines);

      expect(await lineKeys(run.checkpoints.full)).toHaveLength(200);
      expect(repairsOf(run).length).toBeGreaterThan(0);
      expect(
        repairsOf(run).every(
          (r) => r.address === "cartLines" && r.keys.length === 1 && r.keys[0] === "l200",
        ),
      ).toBe(true);
      expect(Object.keys((await cartAt(run.checkpoints.answered))?.memory.lines ?? {})).toEqual([
        "l200",
      ]);
      expect(await lineKeys(run.checkpoints.answered)).toEqual(["l200"]);
    },
    LIMITS.manyCartLines,
  );

  it("Changes I14: a reload with a line edit on the wire keeps every line copy as it was", async () => {
    const run = await playedFragments((await stories()).linesReloaded);

    expect((await cartAt(run.checkpoints.reloaded))?.memory.cartLines).toEqual(
      (await cartAt(run.checkpoints.editing))?.memory.cartLines,
    );
  });

  it("Changes I14: a reload at sampled steps of the checkout fragments Stories breaks no run rule (with the cart lines)", async () => {
    const { clearCart, linesReloaded } = await stories();

    await sweptClean([clearCart, linesReloaded]);
  });
});
