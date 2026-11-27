import { describe, expect, it } from "vite-plus/test";
import { checked } from "../rules/rules.ts";
import { findingsOf } from "../../src/host/internals.ts";
import {
  eachCopiesNoLeakStory,
  HostWithUnits,
  instanceRecheckedStory,
  kitchenUnit,
  unitsHost,
} from "../../fixtures/home/stories/schedules.ts";

describe("Machines O5, Schedules R7, R8, Changes R23: ScheduleMetadata, nested placements, and instance rechecked", () => {
  it("Schedules R8, Machines O5: nested schedule placements construct with zero findings, pass metadata name/output, and disarm on parent exit", async () => {
    const { NestedRoomMachine, nestedRoom, nestedSchedulesStory } =
      await import("../../fixtures/home/stories/nested-schedules.ts");

    expect(findingsOf(NestedRoomMachine)).toEqual([]);

    const run = checked(await nestedSchedulesStory.run());

    const afterInner = run.checkpoints.afterInnerOnly.read(nestedRoom);
    const afterBoth = run.checkpoints.afterBothFired.read(nestedRoom);
    const afterStopInner = run.checkpoints.afterInnerStoppedOuterStillRunning.read(nestedRoom);
    const afterExit = run.checkpoints.afterParentExit.read(nestedRoom);
    const afterArmedParentExit = run.checkpoints.afterParentExitWithArmedInner.read(nestedRoom);

    expect(afterInner).toBeDefined();
    expect(afterBoth).toBeDefined();
    expect(afterStopInner).toBeDefined();
    expect(afterExit).toBeDefined();
    expect(afterArmedParentExit).toBeDefined();

    if (
      afterInner === undefined ||
      afterBoth === undefined ||
      afterStopInner === undefined ||
      afterExit === undefined ||
      afterArmedParentExit === undefined
    )
      return;

    expect(afterInner.memory.innerFires).toBe(3);
    expect(afterInner.memory.lastInnerName).toBe("check");
    expect(afterInner.memory.lastInnerOutput).toBe(2);
    expect(afterInner.memory.outerFires).toBe(0);
    expect(afterBoth.memory.outerFires).toBe(1);
    expect(afterBoth.memory.lastOuterName).toBe("check");
    expect(afterBoth.memory.lastOuterOutput).toBe(0);
    expect(afterStopInner.memory.outerFires).toBe(2);
    expect(afterStopInner.memory.innerFires).toBe(afterBoth.memory.innerFires);
    expect(afterExit.memory.outerFires).toBe(2);
    expect(afterArmedParentExit.memory.outerFires).toBe(2);
    expect(afterArmedParentExit.memory.innerFires).toBe(afterStopInner.memory.innerFires + 1);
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

    expect(unitPaused).toBeDefined();
    expect(unitResumed).toBeDefined();

    if (unitPaused === undefined || unitResumed === undefined) return;

    expect(unitPaused.beats).toBe(0);
    expect(unitResumed.beats).toBeGreaterThanOrEqual(1);
    expect(run.evidence.some((e) => e._tag === "Paused" && e.schedule === "beat")).toBe(true);
    expect(run.evidence.some((e) => e._tag === "Resumed" && e.schedule === "beat")).toBe(true);
  });

  it("Schedules R7, Changes R23: .each copies isolate operations checks so copy study does not pause on copy kitchen's pending write", async () => {
    const run = checked(await eachCopiesNoLeakStory.run());
    const snap = run.checkpoints.whileKitchenPending.read(unitsHost);

    expect(snap).toBeDefined();

    if (snap === undefined) return;

    const kitchen = snap.memory.units.find((u) => u.key === "kitchen");
    const study = snap.memory.units.find((u) => u.key === "study");

    expect(kitchen?.beats).toBe(0);
    expect(study?.beats).toBeGreaterThanOrEqual(1);
    expect(HostWithUnits.id).toBe("home/HostWithUnits");
  });
});
