import { describe, expect, it } from "vite-plus/test";
import { checked } from "../rules/rules.ts";
import { findingsOf } from "../../src/host/testing/index.ts";
import { makeNestedSchedulesApp } from "../../fixtures/home/pending/nested-schedules.ts";
import { instanceRecheckedStory, kitchenUnit } from "../../fixtures/home/pending/schedules.ts";

describe("Machines O5, Schedules R7, R8, Changes R23: ScheduleMetadata, nested placements, and instance rechecked", () => {
  it("Schedules R8, Machines O5: nested schedule placements construct without DuplicateName, pass metadata name/output, and disarm on parent exit", async () => {
    const { NestedRoomMachine, nestedSchedulesStory } = makeNestedSchedulesApp();
    const refusals = findingsOf(NestedRoomMachine).filter((r) => r.code === "DuplicateName");

    expect(refusals).toEqual([]);

    const run = checked(await nestedSchedulesStory.run());

    const afterInner = run.checkpoints.afterInnerOnly;
    const afterBoth = run.checkpoints.afterBothFired;
    const afterStopInner = run.checkpoints.afterInnerStoppedOuterStillRunning;
    const afterExit = run.checkpoints.afterParentExit;
    const afterArmedParentExit = run.checkpoints.afterParentExitWithArmedInner;

    expect(afterInner.memory.innerFires).toBe(3);
    expect(afterInner.memory.lastInnerName).toBe("check");
    expect(afterInner.memory.lastInnerOutput).toBe(2);
    expect(afterBoth.memory.outerFires).toBe(1);
    expect(afterBoth.memory.lastOuterName).toBe("check");
    expect(afterBoth.memory.lastOuterOutput).toBe(0);
    expect(afterStopInner.memory.outerFires).toBe(2);
    expect(afterStopInner.memory.innerFires).toBe(afterBoth.memory.innerFires);
    expect(afterExit.memory.outerFires).toBe(2);
    expect(afterArmedParentExit.memory.outerFires).toBe(2);
    expect(afterArmedParentExit.memory.innerFires).toBe(afterInner.memory.innerFires + 1);
  });

  it("Schedules R7, Changes R23: rechecked visits instance schedules when a lane moves", async () => {
    const run = checked(await instanceRecheckedStory.run());
    const whilePending = run.checkpoints.pausedWhilePending.read(kitchenUnit);
    const afterSettle = run.checkpoints.resumedAfterSettle.read(kitchenUnit);

    expect(whilePending).toBeDefined();
    expect(afterSettle).toBeDefined();
    if (whilePending === undefined || afterSettle === undefined) return;

    const unitPaused = whilePending.memory.unit;
    const unitResumed = afterSettle.memory.unit;

    expect(unitPaused.beatsWhilePending).toBe(0);
    expect(unitPaused.beats).toBe(0);
    expect(unitResumed.beatsWhilePending).toBe(0);
    expect(unitResumed.beats).toBeGreaterThanOrEqual(1);
  });
});
