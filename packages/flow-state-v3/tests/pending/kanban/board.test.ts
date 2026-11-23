import { describe, expect, it } from "vite-plus/test";
import type { Cut } from "../../../src/host/testing/index.ts";
import { instanceResets, LIMITS, playedFragments, repairsOf, sweptClean } from "../../fragments.ts";

// The kanban board: `Column` copies `.each(...).resumable()` on the BOARD node, each holding `Card`
// copies, each holding `ChecklistItem` copies, beside a node trait (`FilterBar`) and a root trait
// (`Presence`). Expected results are the Changes Spec's instance table, I1 and I2 (a frozen
// instance's descendants are frozen; a thaw thaws them in address order) and Machines O1 and O8.
// The fixture loads inside each test, since `trait` and `Flow.state` are not built.

const stories = () => import("../../../fixtures/kanban/pending/stories.ts");

const boardAt = async (cut: Cut) => cut.read((await stories()).roadmap);

type Item = { key: string; done: boolean };
type CardSlice = { key: string; checklist: ReadonlyArray<Item> };
type ColumnSlice = { key: string; stack: ReadonlyArray<CardSlice> };

const lanesAt = async (cut: Cut): Promise<ReadonlyArray<ColumnSlice>> =>
  (await boardAt(cut))?.memory.lanes;

const cardAt = async (cut: Cut, column: string, card: string) =>
  (await lanesAt(cut)).find((c) => c.key === column)?.stack.find((k) => k.key === card);

const doneAt = async (cut: Cut, column: string, card: string) =>
  (await cardAt(cut, column, card))?.checklist.map((i) => [i.key, i.done]);

describe("copies of copies (Changes R13, I2; Machines O1, O8)", () => {
  it("Machines O8: each column, card and item is a keyed copy in list order, nested in its host's slice", async () => {
    const run = await playedFragments((await stories()).boardUsual);
    const lanes = await lanesAt(run.checkpoints.filled);

    expect(lanes.map((c) => [c.key, c.stack.map((k) => k.key)])).toEqual([
      ["todo", ["c1", "c2"]],
      ["doing", ["c3"]],
      ["done", []],
    ]);
    expect(await doneAt(run.checkpoints.filled, "todo", "c1")).toEqual([
      ["i1", false],
      ["i2", false],
    ]);
    expect((await boardAt(run.checkpoints.filled))?.memory).toMatchObject({
      filter: { text: "" },
      presence: { seen: [] },
    });
  });

  it("Changes Instances: a card removed from its column ends with its checklist; its siblings stay", async () => {
    const run = await playedFragments((await stories()).boardCardRemoved);

    expect((await lanesAt(run.checkpoints.removed))[0]?.stack.map((k) => k.key)).toEqual(["c2"]);
  });

  it("Machines O1: items past a card's `max` are dropped with their repair, never refused", async () => {
    const run = await playedFragments((await stories()).boardChecklistFull);

    expect(await cardAt(run.checkpoints.full, "todo", "c2")).toMatchObject({
      checklist: expect.arrayContaining([expect.objectContaining({ key: "j49" })]),
    });
    expect((await cardAt(run.checkpoints.full, "todo", "c2"))?.checklist).toHaveLength(50);
    expect(
      (await cardAt(run.checkpoints.full, "todo", "c2"))?.checklist.map((i) => i.key),
    ).not.toContain("j50");
    expect(repairsOf(run)).toEqual([{ address: "lanes[todo]/stack[c2]/checklist", keys: ["j50"] }]);
  });
});

describe("the table view freezes the columns (Changes Instances, I2; Machines O1)", () => {
  it("Changes Instances: leaving the board view freezes every column with its cards and items, kept and shown; the node trait there ends", async () => {
    const run = await playedFragments((await stories()).boardTable);
    const table = await boardAt(run.checkpoints.table);

    expect(table?.state).toBe("TABLE");
    expect(await lanesAt(run.checkpoints.table)).toEqual(await lanesAt(run.checkpoints.board));
    expect(table?.memory.filter).toBeUndefined();
  });

  it("Changes Instances: while frozen, a removed column's copy ends and an added one does not start", async () => {
    const run = await playedFragments((await stories()).boardTable);

    expect((await lanesAt(run.checkpoints["table edited"])).map((c) => c.key)).toEqual([
      "todo",
      "doing",
    ]);
  });

  it("Changes Instances: back on the board view the frozen columns thaw with their descendants as they were, the added one starts, and the node trait starts again", async () => {
    const run = await playedFragments((await stories()).boardTable);
    const again = await boardAt(run.checkpoints["board again"]);

    expect((await lanesAt(run.checkpoints["board again"])).map((c) => c.key)).toEqual([
      "todo",
      "doing",
      "later",
    ]);
    expect(await doneAt(run.checkpoints["board again"], "todo", "c1")).toEqual([
      ["i1", true],
      ["i2", true],
    ]);
    expect(again?.memory.filter).toEqual({ text: "" });
  });
});

describe("the board across reloads (Changes I14, I2)", () => {
  it("Changes I14: a reload keeps every copy at every depth, live or frozen, with its memory", async () => {
    const run = await playedFragments((await stories()).boardReloaded);
    const checked = await lanesAt(run.checkpoints.checked);

    expect(await lanesAt(run.checkpoints.reloaded)).toEqual(checked);
    expect(instanceResets(run)).toEqual([]);
    expect(await lanesAt(run.checkpoints["reloaded in table"])).toEqual(checked);
    expect(await lanesAt(run.checkpoints["board again"])).toEqual(checked);
  });

  it(
    "Changes I14: a reload at every step of the board Stories breaks no run rule",
    async () => {
      await sweptClean(Object.values((await stories()).boardStories));
    },
    LIMITS.fragmentSweep,
  );
});
