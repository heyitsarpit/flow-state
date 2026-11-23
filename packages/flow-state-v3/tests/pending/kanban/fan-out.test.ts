import { describe, expect, it } from "vite-plus/test";
import type { Cut } from "../../../src/host/testing/index.ts";
import { playedFragments, tagged } from "../fragments.ts";

// "Check all": a raise from the board into its columns, from each column into its cards, and from
// the named card into its checklist (Changes R15, W10; Machines O1, O3). The fixture loads inside
// each test, since `trait` is not built.

const stories = () => import("../../../fixtures/kanban/pending/stories.ts");

const boardAt = async (cut: Cut) => cut.read((await stories()).roadmap);

const doneAt = async (cut: Cut, column: string, card: string) =>
  (await boardAt(cut))?.memory.lanes
    .find((c: { key: string }) => c.key === column)
    ?.stack.find((k: { key: string }) => k.key === card)
    ?.checklist.map((i: { key: string; done: boolean }) => [i.key, i.done]);

describe("check all, raised through three levels of copies (Changes R15, W10)", () => {
  it.fails("Changes R15: the raise reaches every live copy at each level, and only the named card checks its items", async () => {
    const run = await playedFragments((await stories()).boardUsual);

    expect(await doneAt(run.checkpoints.checked, "todo", "c1")).toEqual([
      ["i1", true],
      ["i2", true],
    ]);
    expect(await doneAt(run.checkpoints.checked, "todo", "c2")).toEqual([]);
    expect(await doneAt(run.checkpoints.checked, "doing", "c3")).toEqual([]);
  });

  it.fails("Changes W10: a copy whose alternatives all decline refuses the whole turn: no item is checked, and the refusal is one issue", async () => {
    const run = await playedFragments((await stories()).boardCheckSignOff);
    const refused = await boardAt(run.checkpoints.refused);

    expect(await doneAt(run.checkpoints.refused, "todo", "c1")).toEqual([
      ["i1", false],
      ["i2", false],
      ["i3", false],
    ]);
    expect(refused?.issues).toHaveLength(1);
  });

  it.fails("Changes W10: a raise into a card with no items, or to a card no column holds, reaches no item copy: both turns are accepted with no part at an item and change nothing", async () => {
    const run = await playedFragments((await stories()).boardCheckNone);
    const checkAlls = run.evidence.flatMap((e) =>
      e._tag === "Turn" && e.event === "CheckAll" ? [e] : [],
    );

    expect(checkAlls).toHaveLength(2);
    expect(
      checkAlls.flatMap((t) =>
        t.parts.filter((p) => String(Reflect.get(p, "address")).includes("checklist")),
      ),
    ).toEqual([]);
    expect(await doneAt(run.checkpoints.nothing, "todo", "c2")).toEqual([]);
    expect((await boardAt(run.checkpoints.nothing))?.issues).toEqual([]);
    expect(tagged(run, "Unhandled")).toEqual([]);
  });

  it.fails("Changes W10: a raise sent while every column is frozen reaches no copy; back on the board the items are as they were", async () => {
    const run = await playedFragments((await stories()).boardCheckInTable);

    expect(await doneAt(run.checkpoints["checked in table"], "todo", "c1")).toEqual([
      ["i1", false],
      ["i2", false],
    ]);
    expect(await doneAt(run.checkpoints["board again"], "todo", "c1")).toEqual([
      ["i1", false],
      ["i2", false],
    ]);
    expect((await boardAt(run.checkpoints["board again"]))?.issues).toEqual([]);
  });

  it.fails("Changes R15: under a burst of two hundred cards, the raise passes every copy of the column in list order and checks the last card's item", async () => {
    const run = await playedFragments((await stories()).boardManyCards);
    const doing = (await boardAt(run.checkpoints.many))?.memory.lanes.find(
      (c: { key: string }) => c.key === "doing",
    );

    expect(doing?.stack).toHaveLength(201);
    expect(doing?.stack.at(-1)).toMatchObject({
      key: "k199",
      checklist: [{ key: "x", done: true }],
    });
  });
});
