import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { checked } from "../rules/rules.ts";
import * as Public from "../../src/index.ts";
import { Menu } from "../../fixtures/command-palette/machines/menu.ts";
import { menuCheckStory } from "../../fixtures/command-palette/pending/menu-check.ts";
import { menuCommands } from "../../fixtures/command-palette/stories/told.ts";
import { card } from "../../fixtures/transfers/app.ts";
import { garbledLink } from "../../fixtures/transfers/stories/balance.ts";
import {
  CachedSearch,
  cachedSearchActor,
  droppedRefetchStory,
  setEmptyEntryStory,
} from "../../fixtures/search/pending/cached-search.ts";

describe("Machines O4, Changes R22, Operations R3, R5, O6: check(s, e), dropped refetch evidence, empty set(), and Unkeyed", () => {
  it("Machines O4, Changes R22: check(snapshot, event) reads props from snapshot via readsOf and never mutates or runs a turn", async () => {
    const run = checked(await menuCheckStory.run());
    const turnsBefore = run.evidence.filter((e) => e._tag === "Turn").length;

    const highlightedSnap = run.checkpoints.afterMoveSecond;
    const shrunkSnap = run.checkpoints.afterPropsShrinkOutOfRange;

    expect(Public.check(highlightedSnap, Menu.E.Enter())._tag).toBe("Allowed");

    const denied = Public.check(shrunkSnap, Menu.E.Enter());

    expect(denied._tag).toBe("Denied");
    expect(denied.reasons?.some((r) => r.code === "NothingHighlighted")).toBe(true);
    expect(shrunkSnap.memory.highlighted).toBe(menuCommands[2].value);
    expect(run.evidence.filter((e) => e._tag === "Turn").length).toBe(turnsBefore);
  });

  it("Operations R11, I23: key-less select records Placement.Unkeyed Defect issue while keeping last data", async () => {
    const run = checked(await garbledLink.run());
    const shownSnap = run.checkpoints.shown.read(card);
    const garbledSnap = run.checkpoints.garbled.read(card);

    expect(shownSnap?.memory.cents).toBe(10_000);
    expect(garbledSnap?.memory.cents).toBe(10_000);
    expect(garbledSnap?.issues.map((i) => i.code)).toContain("Defect");
  });

  it("Operations R3: dropped refetch without slot or active placement leaves an evidence record and asks nothing", async () => {
    const run = checked(await droppedRefetchStory.run());
    const hadRefetchEvidence = run.evidence.some((e) =>
      String(e._tag).toLowerCase().includes("refetch"),
    );

    expect(run.checkpoints.afterDroppedRefetch.calls).toEqual([]);
    expect(hadRefetchEvidence).toBe(true);
  });

  it("Operations R5, O6: set() on an uncached empty entry sets predicted Ready data immediately", async () => {
    const run = checked(await setEmptyEntryStory.run());
    const snap = run.checkpoints.optimisticEmptySet.read(cachedSearchActor);

    expect(snap).toBeDefined();
    if (snap === undefined) return;

    const rowOpt = CachedSearch.O.results.get(snap.operations, { q: "boots", page: 0 });

    expect(Option.isSome(rowOpt)).toBe(true);
    if (Option.isSome(rowOpt)) {
      expect(Public.ReadRow.$is("Ready")(rowOpt.value)).toBe(true);
      if (Public.ReadRow.$is("Ready")(rowOpt.value)) {
        expect(rowOpt.value.predicted).toBe(true);
        expect(rowOpt.value.data).toEqual({
          rows: ["boots"],
          total: 1,
        });
      }
    }
  });
});
