import { describe, expect, it } from "vite-plus/test";
import { playedFragments } from "../fragments.ts";
import { Option } from "effect";
import type { Cut } from "../../../src/host/testing/index.ts";

// A reset found at the boot (Restore R2, I19 as ruled; Changes R5, Instances under `Begin`): a
// later release takes the composer's reset value again and finds it changed, so the composer
// resets inside the restore, before anything reaches the thread. It runs no `whenAbandoned`: its
// text is dropped, not handed back, and the boot reports each instance it resets so
// (`InstanceReset`, beside the record codes). The fixture loads inside the test, since `trait` is
// not built.

const stories = () => import("../../../fixtures/chat/pending/stories.ts");

const uploadLanes = (cut: Cut) =>
  cut.unsettled.flatMap((u) => u.lanes.filter((l) => l.operation.endsWith("upload")));

describe("a reset value changed by a release (Restore R2, I19)", () => {
  it.fails("Restore I19: the composer resets at the boot, before anything else reaches the thread, handing nothing back", async () => {
    const { savedWriting, resetAtBoot, resetGeneral } = await stories();
    const first = await playedFragments(savedWriting);

    expect(uploadLanes(first.checkpoints.saved)).toHaveLength(1);

    const run = await playedFragments(resetAtBoot(first.checkpoints.saved.records.stored));
    const booted = run.checkpoints.booted.read(resetGeneral);

    expect(booted?.memory.composer).toMatchObject({ replyTo: "", text: "", uploads: [] });
    expect(booted?.memory.drafts).toEqual({});
    expect(run.checkpoints.typed.read(resetGeneral)?.memory.composer).toMatchObject({
      text: "Still there?",
    });
  });

  it.fails("Restore R2, InstanceReset: the boot reports the composer it reset, once, naming its record and its place", async () => {
    const { savedWriting, resetAtBoot } = await stories();
    const first = await playedFragments(savedWriting);
    const run = await playedFragments(resetAtBoot(first.checkpoints.saved.records.stored));
    const reports = run.evidence.flatMap((e) =>
      e._tag === "Reported" && e.code === "InstanceReset" ? [e] : [],
    );

    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      record: Option.some(expect.stringContaining("actor/Chat/Thread")),
      reason: expect.stringContaining("composer"),
    });
  });
});
