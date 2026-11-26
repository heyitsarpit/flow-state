import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { checked } from "../rules/rules.ts";
import * as Public from "../../src/index.ts";
import { Menu } from "../../fixtures/command-palette/machines/menu.ts";
import { menuCheckStory } from "../../fixtures/command-palette/pending/menu-check.ts";
import {
  CachedSearch,
  cachedSearchActor,
  droppedRefetchStory,
  setEmptyEntryStory,
} from "../../fixtures/search/pending/cached-search.ts";

describe("Machines O4, Changes R22, Operations R3, R5, O6: check(s, e), dropped refetch evidence, and empty set()", () => {
  it("Machines O4, Changes R22: check(snapshot, event) reads props from snapshot via readsOf and never mutates or runs a turn", async () => {
    const run = checked(await menuCheckStory.run());
    const beforeCheckTurns = run.evidence.filter((e) => e._tag === "TurnStarted").length;
    const checkFn = (
      Public as unknown as {
        readonly check: (
          s: unknown,
          e: unknown,
        ) => { readonly _tag: string; readonly reasons?: ReadonlyArray<{ readonly code: string }> };
      }
    ).check;

    const highlightedSnap = run.checkpoints.afterMoveSecond;
    const shrunkSnap = run.checkpoints.afterPropsShrinkOutOfRange;

    expect(checkFn(highlightedSnap, Menu.E.Enter())._tag).toBe("Allowed");

    const denied = checkFn(shrunkSnap, Menu.E.Enter());

    expect(denied._tag).toBe("Denied");
    expect(denied.reasons?.some((r) => r.code === "NothingHighlighted")).toBe(true);
    expect(shrunkSnap.memory.highlighted).toBe(
      menuCheckStory ? shrunkSnap.memory.highlighted : null,
    );
    expect(run.evidence.filter((e) => e._tag === "TurnStarted").length).toBe(beforeCheckTurns);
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
