import { Option, Predicate } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { checked } from "../rules/rules.ts";
import * as Public from "../../src/index.ts";
import { Menu } from "../../fixtures/command-palette/machines/menu.ts";
import { menuCheckStory } from "../../fixtures/command-palette/stories/menu-check.ts";
import { Accounts } from "../../fixtures/transfers/server/accounts.ts";
import { card } from "../../fixtures/transfers/app.ts";
import { noAccountYet } from "../../fixtures/transfers/stories/balance.ts";
import {
  CachedSearch,
  cachedSearchActor,
  droppedRefetchStory,
  setEmptyEntryStory,
} from "../../fixtures/search/stories/cached-search.ts";

describe("Machines O4, Changes R22, Operations R3, R5, O6: check(s, e), dropped refetch evidence, empty set(), and Unkeyed", () => {
  it("Machines O4, Changes R22: check(snapshot, event) reads props from snapshot via readsOf and never mutates or runs a turn", async () => {
    const run = checked(await menuCheckStory.run());
    const turnsBefore = run.evidence.filter((e) => e._tag === "Turn").length;

    const highlightedSnap = run.checkpoints.afterMoveSecond;
    const shrunkSnap = run.checkpoints.afterPropsShrinkOutOfRange;

    expect(highlightedSnap.memory.highlighted).toBe("copy");
    expect(Public.check(highlightedSnap, Menu.E.Enter())._tag).toBe("Allowed");

    const denied = Public.check(shrunkSnap, Menu.E.Enter());

    expect(denied._tag).toBe("Denied");

    if (denied._tag === "Denied") {
      expect(denied.reasons.some((r) => r.code === "NothingHighlighted")).toBe(true);
    }

    expect(shrunkSnap.memory.highlighted).toBeNull();
    expect(run.evidence.filter((e) => e._tag === "Turn").length).toBe(turnsBefore);
  });

  it("Operations R11, I23: initial unkeyed select enters Placement.Unkeyed Defect without calling service and recovers once keyed", async () => {
    const run = checked(await noAccountYet.run());
    const unchosenSnap = run.checkpoints.unchosen.read(card);
    const chosenSnap = run.checkpoints.chosen.read(card);

    expect(unchosenSnap?.memory.cents).toBe(0);
    expect(unchosenSnap?.issues.map((i) => i.code)).toContain("Defect");
    expect(run.checkpoints.unchosen.read(Accounts.balance)).toEqual([]);
    expect(chosenSnap?.memory.cents).toBe(10_000);
    expect(chosenSnap?.issues).toEqual([]);
  });

  it("Operations R3: dropped refetch without slot or active placement leaves an evidence record and asks nothing", async () => {
    const run = checked(await droppedRefetchStory.run());

    const nonTurnEvidence = run.evidence.filter(
      (e) => e._tag !== "Incarnated" && e._tag !== "Published" && e._tag !== "Turn",
    );

    expect(run.checkpoints.afterDroppedRefetch.calls).toEqual([]);
    expect(
      nonTurnEvidence.some(
        (e) => Predicate.hasProperty(e, "operation") && e.operation === "results",
      ),
    ).toBe(true);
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
