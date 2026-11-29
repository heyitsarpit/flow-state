import { Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Evidence } from "../../src/host/internals.ts";
import type { StoryRun } from "../../src/host/testing/index.ts";
import { hubFirmwareReload } from "../../fixtures/home/stories/hub.ts";
import { instanceRecheckedStory } from "../../fixtures/home/stories/schedules.ts";
import { idleNeverReturns, idleUsual } from "../../fixtures/sign-in/stories/idle.ts";

// Schedule and emit evidence (Inspection R7; Machines O2, O5). One `Schedule` record per timer
// change, with its action, and pause and resume naming their reasons.

const ScheduleRecord = Schema.Struct({
  _tag: Schema.Literal("Schedule"),
  schedule: Schema.String,
  address: Schema.String,
  action: Schema.Literals(["arm", "fire", "restart", "pause", "resume", "disarm"]),
  reasons: Schema.Array(Schema.String),
});

const schedulesOf = (run: StoryRun<string>) =>
  run.evidence.flatMap((e) => Option.toArray(Schema.decodeUnknownOption(ScheduleRecord)(e)));

const actionsOf = (run: StoryRun<string>, schedule: string) =>
  schedulesOf(run)
    .filter((record) => record.schedule === schedule)
    .map((record) => record.action);

describe("schedule evidence names each timer change (Inspection R7)", () => {
  it("Inspection R7: the idle wait arms, restarts on activity, fires, and arms again on the next sign-in", async () => {
    const run = await idleUsual.run();

    expect(actionsOf(run, "idle")).toEqual(["arm", "restart", "fire", "arm"]);
  });

  it("Inspection R7: a playing video pauses the wait with its reason, and activity resumes it", async () => {
    const run = await idleNeverReturns.run();
    const records = schedulesOf(run).filter((record) => record.schedule === "idle");

    expect(records.find((record) => record.action === "pause")?.reasons).toEqual(["video"]);
    expect(records.map((record) => record.action)).toContain("resume");
    expect(records.map((record) => record.action).indexOf("fire")).toBeGreaterThan(
      records.map((record) => record.action).indexOf("resume"),
    );
  });

  it("Inspection R7: the room's Quiet disarms the lock's ping, with a disarm record after its arm", async () => {
    const run = await hubFirmwareReload.run();
    const actions = actionsOf(run, "ping");

    expect(actions).toContain("disarm");
    expect(actions.indexOf("disarm")).toBeGreaterThan(actions.indexOf("arm"));
  });

  it("Inspection R7: a fragment's schedule records carry its instance address", async () => {
    const run = await instanceRecheckedStory.run();

    expect(schedulesOf(run).length).toBeGreaterThan(0);
    expect(schedulesOf(run).every((record) => record.address !== "")).toBe(true);
  });
});

describe("emit evidence and one sequence (Inspection R7, I6)", () => {
  it("Inspection R7: the idle sign-out emits SignedOut once, and the trace's sequences rise by one from 1", async () => {
    const run = await idleUsual.run();

    const emits = run.evidence.filter((e) => Evidence.$is("Emitted")(e) && e.name === "SignedOut");

    expect(emits.length).toBe(1);
    expect(run.trace.events.map((e) => e.sequence)).toEqual(
      run.trace.events.map((_, index) => index + 1),
    );
  });

  it("Inspection R7: no fire comes before its arm", async () => {
    const run = await idleUsual.run();
    const actions = actionsOf(run, "idle");

    expect(actions.indexOf("fire")).toBeGreaterThan(actions.indexOf("arm"));
    expect(actions.indexOf("arm")).toBeGreaterThanOrEqual(0);
  });
});
