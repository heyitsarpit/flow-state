import { describe, expect, it } from "vite-plus/test";
import type { Cut } from "../../../src/host/testing/index.ts";
import { played } from "../../rules/played.ts";

// The pending reset (Restore R2, I19; Changes Instances under `Begin`, R16): a later release takes
// the composer's reset value again at the boot and finds it changed, so the composer resets first,
// before any owed row or lane delivery reaches the thread. Whether the reset runs `whenAbandoned`
// (Restore I19's "first turn") or not (Changes: a reconcile under `Begin` appends no part) is not
// settled; this test asserts only what both readings give. The fixture loads inside the test, since `trait` is not
// built.

const stories = () => import("../../../fixtures/chat/pending/stories.ts");

const uploadLanes = (cut: Cut) =>
  cut.unsettled.flatMap((u) => u.lanes.filter((l) => l.operation.endsWith("upload")));

describe("a reset value changed by a release (Restore R2, I19)", () => {
  it.fails("Restore I19: the composer resets at the boot, before anything else reaches the thread", async () => {
    const { savedWriting, resetAtBoot, resetGeneral } = await stories();
    const first = await played(savedWriting);

    expect(uploadLanes(first.checkpoints.saved)).toHaveLength(1);

    const run = await played(resetAtBoot(first.checkpoints.saved.records.stored));
    const booted = run.checkpoints.booted.read(resetGeneral);

    expect(booted?.memory.composer).toMatchObject({ replyTo: "", text: "", uploads: [] });
    expect(run.checkpoints.typed.read(resetGeneral)?.memory.composer).toMatchObject({
      text: "Still there?",
    });
  });
});
