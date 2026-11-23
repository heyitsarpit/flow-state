import { describe, expect, it } from "vite-plus/test";
import { editedOracles, playedFragments } from "../../fragments.ts";

// The board's saved instances across a second release that reorders, renames, removes and adds a
// slot. Expected results are the Changes Spec's instance table under `Begin` from a record (a kept
// cell is the same instance with a new id; a slot the definition no longer declares ends
// `Dropped`, with no callback and no release; a new slot starts) and I14. The fixtures load inside
// the test, since `trait` and `Flow.state` are not built.

const release = () => import("../../../fixtures/kanban/pending/releases.ts");

describe("instances across a definition edit (Changes Instances, Begin; Restore R1)", () => {
  it("Changes Instances: a reordered slot keeps its saved instance; a renamed one starts fresh under its new name; a removed one is dropped; an added one starts", async () => {
    const { savedBoard, editedOver, editedRoadmap } = await release();
    const first = await playedFragments(savedBoard);
    const run = await playedFragments(
      editedOver(first.checkpoints.saved.records.stored),
      editedOracles,
    );
    const restored = run.checkpoints.restored.read(editedRoadmap);

    expect(restored?.state).toBe("BOARD");
    expect(restored?.memory.filter).toEqual({ text: "spec" });
    expect(
      restored?.memory.columnViews.map((c: { key: string; cards: ReadonlyArray<unknown> }) => [
        c.key,
        c.cards,
      ]),
    ).toEqual([
      ["todo", []],
      ["doing", []],
      ["done", []],
    ]);
    expect(restored?.memory).not.toHaveProperty("lanes");
    expect(restored?.memory).not.toHaveProperty("presence");
    expect(restored?.memory.banner).toEqual({ text: "" });
  });

  it("Changes Instances: the renamed slot's copies take turns as any copy: a card lands in its column", async () => {
    const { savedBoard, editedOver, editedRoadmap } = await release();
    const first = await playedFragments(savedBoard);
    const run = await playedFragments(
      editedOver(first.checkpoints.saved.records.stored),
      editedOracles,
    );

    const added = run.checkpoints.added.read(editedRoadmap)?.memory.columnViews;

    expect(
      added.map((c: { key: string; cards: ReadonlyArray<{ id: string }> }) => [
        c.key,
        c.cards.map((k) => k.id),
      ]),
    ).toEqual([
      ["todo", ["c9"]],
      ["doing", []],
      ["done", []],
    ]);
    expect(run.checkpoints.announced.read(editedRoadmap)?.memory.banner).toEqual({
      text: "Planning on Friday",
    });
  });
});
