import { describe, expect, it } from "vite-plus/test";
import { Toast } from "../../fixtures/kanban/machines/toast.ts";
import {
  conflictedAt,
  nothingSavedAt,
  savedAt,
  savedTwiceAt,
} from "../../fixtures/draft/stories/story-words.ts";
import { sectioned } from "../../fixtures/draft/grown-app.ts";
import { Docs } from "../../fixtures/draft/server/docs.ts";
import { Story } from "../../src/host/testing/index.ts";
import { played } from "../rules/played.ts";
import { endingOf } from "./rejection.ts";

// setContext, reset(subject) and a checkpoint at a settlement (Stories R22, R23, R24, I27 to I29). Expected values come from the rules.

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
    // The frame reads the server's truth and the store at the settlement: the other tab's body,
    // and no batch the step's end does not also hold.
    expect(run.checkpoints.conflicted.read(Docs).docs["doc-1"]?.body).toBe("theirs");
    expect(
      run.checkpoints.conflicted.records.batches.length <=
        run.checkpoints["step end"].records.batches.length,
    ).toBe(true);
  });

  it("Stories R24: the frame reads the store's records as they stood at the settlement: the save's work record still held and the notice not yet saved, both gone or changed at the step's end (wrong ending: the frame shows the step-end store)", async () => {
    const run = await played(conflictedAt());

    const keys = (name: "conflicted" | "step end") => [
      ...run.checkpoints[name].records.stored.keys(),
    ];

    const actorRecord = (name: "conflicted" | "step end") =>
      [...run.checkpoints[name].records.stored].find(([key]) => key.startsWith("actor/"))?.[1];

    expect(keys("conflicted").some((key) => key.startsWith("work/"))).toBe(true);
    expect(keys("step end").some((key) => key.startsWith("work/"))).toBe(false);
    expect(actorRecord("conflicted")).toContain('"notice":""');
    expect(actorRecord("step end")).toContain('"notice":"changed elsewhere at 2"');
  });

  it("Stories R24, R25: two saves settled in one step are AmbiguousRead; a step with none is SubjectAbsent", async () => {
    expect((await endingOf(savedTwiceAt().run())).startsWith("AmbiguousRead")).toBe(true);
    expect((await endingOf(nothingSavedAt().run())).startsWith("SubjectAbsent")).toBe(true);
  });
});
