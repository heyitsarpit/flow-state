import { describe, expect, it } from "vite-plus/test";
import { Option } from "effect";
import { Evidence } from "../../src/host/internals.ts";
import type { Cut, StoryRun } from "../../src/host/testing/index.ts";
import {
  droppedOracles,
  instanceResets,
  playedFragments,
  repairsOf,
  sweptClean,
} from "../fragments.ts";
import { brokenOf } from "../rules/rules.ts";

// Fragments in the chat fixture: `Composer`, a root trait on `Thread` reset by the message it
// replies to, whose `Upload` copies (`.each({ of: "attachments", by: "ref", max: 10 })`) own the
// upload write and release it when abandoned. Expected results are the Changes Spec's R12, R13,
// R16, R17, I8 and its `End` table (What an `End` runs, by cause), Operations O7 (a key-less cancel
// in `whenAbandoned` releases that copy's lanes) and Machines O1 and O8.

const stories = () => import("../../fixtures/chat/stories/fragments.ts");

const threadAt = async (cut: Cut) =>
  cut.read((await import("../../fixtures/chat/grown-app.ts")).general);

const composerAt = async (cut: Cut) => (await threadAt(cut))?.memory.composer;

const uploadKeys = async (cut: Cut) =>
  ((await composerAt(cut))?.uploads ?? []).map((u: { key: string }) => u.key);

// The state of each upload lane still unsettled at a cut, by the attachment it carries: a cancel on
// the wire keeps its Attempt Held (Operations O7), so a stopped upload shows Held, a running one
// InFlight, and a finished one nothing.
const uploadLanes = (cut: Cut) =>
  Object.fromEntries(
    cut.unsettled.flatMap((u) =>
      u.lanes.flatMap((l) =>
        l.operation.endsWith("upload")
          ? [[Option.getOrElse(l.key, () => ""), l.state] as const]
          : [],
      ),
    ),
  );

// The codes a run's boots reported.
const reportedCodes = (run: StoryRun) =>
  run.evidence.flatMap((e) => (Evidence.$is("Reported")(e) ? [e.code] : []));

const laneOf = (cut: Cut, ref: string) =>
  Object.entries(uploadLanes(cut)).flatMap(([key, state]) => (key.includes(ref) ? [state] : []));

describe("the composer and its uploads (Changes R13, I1, I2; Machines O1, O8)", () => {
  it("Changes R13: a root trait is live from the start, and its child copies follow its own list, nested in its slice", async () => {
    const run = await playedFragments((await stories()).composerUsual);

    expect(await composerAt(run.checkpoints.attached)).toMatchObject({
      replyTo: "",
      text: "Lunch at noon?",
      uploads: [
        { key: "photo", ref: "photo", chunks: 2, sent: false },
        { key: "menu", ref: "menu", chunks: 3, sent: false },
      ],
    });
  });

  it("Operations O7, Changes R16, WriteLanes R16: a removed copy's `whenAbandoned` cancel releases its own upload on the wire, whose lane ends Idle, and no other copy's. Wrong ending: the released upload's lane stays Held", async () => {
    const run = await playedFragments((await stories()).composerUsual);

    expect(await uploadKeys(run.checkpoints.detached)).toEqual(["photo"]);
    expect(laneOf(run.checkpoints.attached, "menu")).toEqual(["InFlight"]);
    expect(laneOf(run.checkpoints.detached, "menu")).toEqual([]);
    expect(laneOf(run.checkpoints.detached, "photo")).toEqual(["InFlight"]);
    expect((await composerAt(run.checkpoints.sent))?.uploads).toMatchObject([
      { key: "photo", sent: true },
    ]);
  });

  it("Machines O1: attachments past the composer's `max` are dropped, each with its repair", async () => {
    const run = await playedFragments((await stories()).composerFull);

    expect(await uploadKeys(run.checkpoints.full)).toEqual([
      "photo",
      ...Array.from({ length: 9 }, (_, n) => `f${String(n)}`),
    ]);
    expect(repairsOf(run)).toEqual([
      { address: "composer/uploads", keys: ["f9"] },
      { address: "composer/uploads", keys: ["f9", "f10"] },
    ]);
  });
});

describe("what an ended composer runs, by cause (Changes R16, I8; the End table)", () => {
  it("Changes R16, WriteLanes R16: a composer reset by its reply value hands its text back once, inside the turn; its uploads end with their host and are released, their lanes Idle, with no callback of their own. Wrong ending: the released upload's lane stays Held", async () => {
    const run = await playedFragments((await stories()).composerReplied);
    const replying = await threadAt(run.checkpoints.replying);

    expect(replying?.memory.drafts).toEqual({ "": "Lunch at noon?" });
    expect(replying?.memory.composer).toMatchObject({ replyTo: "m-7", text: "", uploads: [] });
    expect(laneOf(run.checkpoints.replying, "photo")).toEqual([]);
  });

  it("Changes R13: a reset value that returns starts a new composer, whose input reads the draft its predecessor handed back", async () => {
    const run = await playedFragments((await stories()).composerReplied);
    const back = await threadAt(run.checkpoints.back);

    expect(back?.memory.composer).toMatchObject({ replyTo: "", text: "Lunch at noon?" });
    expect(back?.memory.drafts).toEqual({ "": "Lunch at noon?", "m-7": "Yes, see you" });
  });

  it("Changes I8, WriteLanes R16: a composer that stays hands nothing back when its attachments are dropped; each dropped copy releases its own upload, whose lane ends Idle. Wrong ending: the released uploads' lanes stay Held", async () => {
    const run = await playedFragments((await stories()).composerDiscarded);
    const discarded = await threadAt(run.checkpoints.discarded);

    expect(discarded?.memory.drafts).toEqual({});
    expect(discarded?.memory.composer).toMatchObject({ text: "", uploads: [] });
    expect(laneOf(run.checkpoints.discarded, "photo")).toEqual([]);
    expect(laneOf(run.checkpoints.discarded, "menu")).toEqual([]);
  });

  it("Changes R16, WriteLanes R16: an actor's disposal runs no callback, and each upload's listed cancel releases it on the wire, its lane Idle (ActorEnded). Wrong ending: the released upload's lane stays Held", async () => {
    const run = await playedFragments((await stories()).composerDisposed);

    expect(await threadAt(run.checkpoints.disposed)).toMatchObject({
      lifecycle: "disposed",
      memory: { drafts: {} },
    });
    expect(laneOf(run.checkpoints.disposed, "photo")).toEqual([]);
  });
});

describe("the composer across reloads (Changes R5, I14)", () => {
  it("Changes I14: a reload keeps the composer and its upload as they were, hands nothing back and releases nothing", async () => {
    const run = await playedFragments((await stories()).composerReloaded);

    const writing = await composerAt(run.checkpoints.writing);

    // The upload on the wire at the reload is owed its unknown Restored ending (Changes Holders,
    // Start), which the copy hears as Unsure after the boot: its only change.
    expect(await composerAt(run.checkpoints.reloaded)).toEqual({
      ...writing,
      uploads: writing?.uploads.map((u) => ({ ...u, stopped: true })),
    });
    expect(laneOf(run.checkpoints.reloaded, "photo")).toHaveLength(1);
    expect(instanceResets(run)).toEqual([]);
    expect((await threadAt(run.checkpoints["replying reloaded"]))?.memory.drafts).toEqual({
      "": "Lunch at noon?",
    });
  });

  it("Changes I14: a reload at sampled steps of the composer Stories breaks no run rule", async () => {
    await sweptClean(Object.values((await stories()).composerStories));
  });
});

describe("a released upload is heard by no later attachment (WriteLanes R16, I15)", () => {
  it("WriteLanes R16, I15: an upload released by its attachment's removal is heard by no attachment placed again at the same place. Wrong ending: the next attachment shows the released upload stopped", async () => {
    const run = await playedFragments((await stories()).photoReattached);

    expect(await uploadKeys(run.checkpoints.detached)).toEqual([]);
    expect((await composerAt(run.checkpoints.reattached))?.uploads).toMatchObject([
      { key: "photo", stopped: false },
    ]);
    expect(brokenOf(run)).toEqual([]);
  });
});

describe("a disposed thread's released upload across a reload (WriteLanes R16, I15; the actor's end)", () => {
  it("WriteLanes R16, I15: an upload not yet acknowledged when its thread is disposed is released as evidence in that turn; after a reload nothing waits for its place and nothing is carried, and the attachment placed there again hears nothing of it. Wrong ending: the released upload is owed NotSent Cancelled and the new attachment shows it stopped", async () => {
    const run = await playedFragments((await stories()).uploadDisposedReattached);

    const minted = run.evidence.flatMap((e) =>
      Evidence.$is("Minted")(e) && e.operation.endsWith("upload") ? [e.attempt] : [],
    );

    const released = run.evidence.flatMap((e) =>
      Evidence.$is("Lane")(e) && e.kind === "Released" && e.operation.endsWith("upload")
        ? Option.toArray(e.attempt)
        : [],
    );

    const unsent = run.evidence.flatMap((e) =>
      Evidence.$is("Ended")(e) && e.channel === "notSent" && e.operation.endsWith("upload")
        ? [e.reason]
        : [],
    );

    expect(released).toHaveLength(1);
    expect(released).toEqual(minted.slice(0, 1));
    expect(unsent).toEqual([]);
    expect(reportedCodes(run)).not.toContain("ObligationCarried");
    expect(run.checkpoints.booted.inspection.owed).toEqual([]);
    expect((await composerAt(run.checkpoints.reattached))?.uploads).toMatchObject([
      { key: "b", stopped: false },
    ]);
    expect([...run.checkpoints.reattached.records.stored.keys()]).not.toContain(
      'work/Chat/Thread/{"thread":"general"}',
    );
    expect(brokenOf(run)).toEqual([]);
  });
});

describe("a slot the definition no longer declares (Changes End table, Dropped; Records Carried)", () => {
  it("Changes End table, Dropped: under a release with no composer, the composer and its uploads are dropped with no callback and no release; the upload's lane is carried as Retired", async () => {
    const { writing, composerDropped } = await stories();
    const first = await playedFragments(writing("chat/composer-before-drop").checkpoint("saved"));

    const run = await playedFragments(
      composerDropped(first.checkpoints.saved.records.stored),
      droppedOracles,
    );

    const { generalBeforeComposer } =
      await import("../../fixtures/chat/stories/before-composer.ts");

    expect(run.checkpoints.booted.read(generalBeforeComposer)?.memory).not.toHaveProperty(
      "composer",
    );
    expect(
      run.evidence.flatMap((e) =>
        Evidence.$is("Ended")(e) && e.reason === "Cancelled" ? [`${e.channel} ${e.reason}`] : [],
      ),
    ).toEqual([]);
    expect(laneOf(run.checkpoints.booted, "photo")).toEqual([]);
    expect(reportedCodes(run)).toContain("ObligationCarried");
  });
});

describe("a retry guard in each attachment (Operations R15, I21)", () => {
  it("Operations R15: an attachment's retry guard reads its own copy's lane: the photo, lost on the wire, is sent again; the menu, sent, has nothing to send again", async () => {
    const run = await playedFragments((await stories()).photoRetried);

    const shown = async (cut: Cut) =>
      ((await composerAt(cut))?.uploads ?? []).map((u) => [u.key, u.sent, u.stopped]);

    expect(await shown(run.checkpoints.lost)).toEqual([
      ["photo", false, true],
      ["menu", true, false],
    ]);
    expect(await shown(run.checkpoints.retried)).toEqual([
      ["photo", true, false],
      ["menu", true, false],
    ]);
    expect(run.checkpoints.retried.calls.length - run.checkpoints.lost.calls.length).toBe(2);
  });
});
