import { describe, expect, it } from "vite-plus/test";
import { Option } from "effect";
import type { Cut, StoryRun } from "../../src/host/testing/index.ts";
import {
  droppedOracles,
  instanceResets,
  playedFragments,
  repairsOf,
  sweptClean,
} from "../fragments.ts";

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
  run.evidence.flatMap((e) => (e._tag === "Reported" ? [e.code] : []));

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

  it("Operations O7, Changes R16: a removed copy's `whenAbandoned` cancel stops its own upload on the wire and no other copy's", async () => {
    const run = await playedFragments((await stories()).composerUsual);

    expect(await uploadKeys(run.checkpoints.detached)).toEqual(["photo"]);
    expect(laneOf(run.checkpoints.attached, "menu")).toEqual(["InFlight"]);
    expect(laneOf(run.checkpoints.detached, "menu")).toEqual(["Held"]);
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
  it("Changes R16: a composer reset by its reply value hands its text back once, inside the turn; its uploads end with their host and are stopped, with no callback of their own", async () => {
    const run = await playedFragments((await stories()).composerReplied);
    const replying = await threadAt(run.checkpoints.replying);

    expect(replying?.memory.drafts).toEqual({ "": "Lunch at noon?" });
    expect(replying?.memory.composer).toMatchObject({ replyTo: "m-7", text: "", uploads: [] });
    expect(laneOf(run.checkpoints.replying, "photo")).toEqual(["Held"]);
  });

  it("Changes R13: a reset value that returns starts a new composer, whose input reads the draft its predecessor handed back", async () => {
    const run = await playedFragments((await stories()).composerReplied);
    const back = await threadAt(run.checkpoints.back);

    expect(back?.memory.composer).toMatchObject({ replyTo: "", text: "Lunch at noon?" });
    expect(back?.memory.drafts).toEqual({ "": "Lunch at noon?", "m-7": "Yes, see you" });
  });

  it("Changes I8: a composer that stays hands nothing back when its attachments are dropped; each dropped copy stops its own upload", async () => {
    const run = await playedFragments((await stories()).composerDiscarded);
    const discarded = await threadAt(run.checkpoints.discarded);

    expect(discarded?.memory.drafts).toEqual({});
    expect(discarded?.memory.composer).toMatchObject({ text: "", uploads: [] });
    expect(laneOf(run.checkpoints.discarded, "photo")).toEqual(["Held"]);
    expect(laneOf(run.checkpoints.discarded, "menu")).toEqual(["Held"]);
  });

  it("Changes R16: an actor's disposal runs no callback, and each upload's listed cancel stops it on the wire (ActorEnded)", async () => {
    const run = await playedFragments((await stories()).composerDisposed);

    expect(await threadAt(run.checkpoints.disposed)).toMatchObject({
      lifecycle: "disposed",
      memory: { drafts: {} },
    });
    expect(laneOf(run.checkpoints.disposed, "photo")).toEqual(["Held"]);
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

  it("Changes I14: a reload at every step of the composer Stories breaks no run rule", async () => {
    await sweptClean(Object.values((await stories()).composerStories));
  });
});

describe("an ending that waits for its subject (Changes R17, I9 subject-held half)", () => {
  it("Changes R17: a stopped upload's ending, owed to an attachment that left, is heard by the next attachment at the same place", async () => {
    const run = await playedFragments((await stories()).photoReattached);

    expect(await uploadKeys(run.checkpoints.detached)).toEqual([]);
    expect((await composerAt(run.checkpoints.reattached))?.uploads).toMatchObject([
      { key: "photo", stopped: true },
    ]);
  });
});

describe("a disposed thread's upload ending across a reload (Changes R3, R17; the actor's end, Disposed)", () => {
  it("Changes R3, R17: an upload that ends never sent as its thread is disposed is owed to its attachment's place; after a reload it waits for an attachment there, which hears it, and nothing is carried", async () => {
    const run = await playedFragments((await stories()).uploadDisposedReattached);

    const owed = run.evidence.flatMap((e) =>
      e._tag === "Ended" && e.channel === "notSent" && e.operation.endsWith("upload")
        ? Option.toArray(e.attempt)
        : [],
    );

    const heard = run.evidence.flatMap((e) =>
      e._tag === "Recorded" && Option.exists(e.attempt, (a) => owed.includes(a)) ? [e.why] : [],
    );

    const waiting = run.checkpoints.booted.inspection.owed.map(
      (r) => `${r.operation} ${r.reason} ${r.delivery}`,
    );

    expect(owed).toHaveLength(1);
    expect(reportedCodes(run)).not.toContain("ObligationCarried");
    expect(waiting).toEqual(["composer.uploads.upload Cancelled Held"]);
    expect(heard).toEqual(["evidence"]);
    expect([...run.checkpoints.reattached.records.stored.keys()]).not.toContain(
      'work/Chat/Thread/{"thread":"general"}',
    );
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
        e._tag === "Ended" && e.reason === "Cancelled" ? [`${e.channel} ${e.reason}`] : [],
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
