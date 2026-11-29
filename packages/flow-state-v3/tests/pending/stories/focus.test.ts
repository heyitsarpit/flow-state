import { describe, expect, it } from "vite-plus/test";
import { Room, RoomMachine } from "../../../fixtures/home/machines/room.ts";
import { SensorsFake, ThermostatFake } from "../../../fixtures/home/server/layer.ts";
import { Toast } from "../../../fixtures/kanban/machines/toast.ts";
import {
  conflictedAt,
  nothingSavedAt,
  savedAt,
  savedTwiceAt,
} from "../../../fixtures/draft/pending/story-words.ts";
import { sectioned } from "../../../fixtures/draft/grown-app.ts";
import { Docs } from "../../../fixtures/draft/server/docs.ts";
import { runRules } from "../../../fixtures/rules.ts";
import { Story, turnsOf } from "../../../src/host/testing/index.ts";
import { played } from "../../rules/played.ts";
import { endingOf } from "./rejection.ts";

// setContext, reset(subject) and a checkpoint at a settlement (Stories R22, R23, R24, I27 to I29). Expected values come from the rules.

const room = (id: string) =>
  Story.machine(RoomMachine, {
    id,
    runRules,
    input: { room: "lounge" },
    context: { mode: "HOME" },
    fixtures: [SensorsFake, ThermostatFake],
  });

describe("setContext (Stories R22, I27)", () => {
  it("Stories R22: a changed mode runs one onContext turn; the same mode again runs none (wrong ending: a turn on the equal value)", async () => {
    const run = await played(
      room("home/room-set-context")
        .setContext({ mode: "VACATION" })
        .checkpoint("away")
        .setContext({ mode: "VACATION" })
        .checkpoint("same"),
    );

    expect(turnsOf(run, Room.E.ModeChanged)).toHaveLength(1);
  });

  it("Stories R22: the initial context is a silent baseline, and a reload keeps the last mode set, silently (wrong ending: the option's mode after the reload)", async () => {
    const run = await played(
      room("home/room-context-reload")
        .checkpoint("start")
        .setContext({ mode: "AWAY" })
        .reload()
        .checkpoint("reloaded"),
    );

    expect(turnsOf(run, Room.E.ModeChanged)).toHaveLength(1);
    expect(run.checkpoints.start.context).toEqual({ mode: "HOME" });
    expect(run.checkpoints.reloaded.context).toEqual({ mode: "AWAY" });
  });
});

const toast = (id: string) => Story.fragment(Toast, { id, runRules: [] });

const failed = Toast.E.UndoFailed({ id: "a", reason: "offline" });

describe("reset(subject) of a trait (Stories R23, I28)", () => {
  it("Stories R23: a reset to another subject starts a fresh incarnation; an Equal reset is silent (wrong ending: the failure survives the reset, or an Equal reset clears it)", async () => {
    const run = await toast("kanban/toast-reset")
      .enter({ id: "a" }, { subject: "card-1" })
      .send(failed)
      .reset("card-1")
      .checkpoint("same")
      .reset("card-2")
      .checkpoint("fresh")
      .run();

    expect(run.checkpoints.same.memory?.failed).toBe("offline");
    expect(run.checkpoints.fresh.memory?.failed).toBeNull();
  });

  it("Stories R23: a null reset value leaves the trait unplaced", async () => {
    const run = await toast("kanban/toast-unplaced")
      .enter({ id: "a" }, { subject: "card-1" })
      .reset(null)
      .checkpoint("unplaced")
      .run();

    expect(run.checkpoints.unplaced.memory).toBeUndefined();
  });

  it("Stories R23, R25: reset before enter rejects StoryInvalidCommand NotEntered", async () => {
    expect(await endingOf(toast("kanban/toast-early").reset("card-1").run())).toBe(
      "StoryInvalidCommand NotEntered at 0",
    );
  });
});

describe("a checkpoint at a settlement (Stories R24, I29)", () => {
  it("Stories R24: the checkpoint names the publication of the save's settlement, with the saved body", async () => {
    const run = await played(savedAt());

    expect(run.checkpoints.saved.read(sectioned)?.memory.body).toBe("first");
  });

  it("Stories R24: the frame reads the call log as it stood at the settlement: the conflict's refetch is not yet sent there, and is at the step's end (wrong ending: the frame shows the step-end call log)", async () => {
    const run = await played(conflictedAt());

    expect(run.checkpoints.conflicted.read(sectioned)?.memory.notice).toBe(
      "changed elsewhere at 2",
    );
    expect(run.checkpoints.conflicted.read(Docs.document)).toHaveLength(1);
    expect(run.checkpoints["step end"].read(Docs.document)).toHaveLength(2);
  });

  it("Stories R24, R25: two saves settled in one step are AmbiguousRead; a step with none is SubjectAbsent", async () => {
    expect((await endingOf(savedTwiceAt().run())).startsWith("AmbiguousRead")).toBe(true);
    expect((await endingOf(nothingSavedAt().run())).startsWith("SubjectAbsent")).toBe(true);
  });
});
