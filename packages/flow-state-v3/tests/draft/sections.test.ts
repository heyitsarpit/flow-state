import { describe, expect, it } from "vite-plus/test";
import { Option } from "effect";
import { TraceRecord } from "../../src/host/trace.ts";
import { Evidence } from "../../src/host/internals.ts";
import { type Cut, generate, type StoryRun, Step } from "../../src/host/testing/index.ts";
import { uploadNotice } from "../../fixtures/draft/machines/image-upload.ts";
import { brokenOf } from "../rules/rules.ts";
import { playedFragments, sweptClean } from "../fragments.ts";

// Draft's sections: `Section` copies `.each(...).resumable()` on the document's EDITING node, each
// with an `ImageUpload` reset by its image, owning the image's put and releasing it when
// abandoned. Expected results: the Changes End table (Reset runs `whenAbandoned`; HostEnded
// releases), Instances (freeze and thaw), Operations O7 (a cancel on the wire keeps the Attempt
// Held), Holders (a freeze leaves subject-held lanes on the wire).

const stories = () => import("../../fixtures/draft/stories/fragments.ts");

const docAt = async (cut: Cut) =>
  cut.read((await import("../../fixtures/draft/grown-app.ts")).sectioned);

const imageLane = (cut: Cut, image: string) =>
  cut.unsettled
    .flatMap((u) => u.lanes)
    .filter(
      (l) => l.operation.endsWith("putImage") && Option.exists(l.key, (k) => k.includes(image)),
    )
    .map((l) => l.state);

describe("two copies with one operation key (Changes R17; Operations O2)", () => {
  it("Changes R17: two sections putting one image each own their lane, so the cancel policy stops neither and both land", async () => {
    const run = await playedFragments((await stories()).imageShared);

    expect(imageLane(run.checkpoints["both uploading"], "logo")).toEqual(["InFlight", "InFlight"]);
    expect(
      (await docAt(run.checkpoints["both landed"]))?.memory.parts.map((p) => [
        p.key,
        p.picture?.link,
      ]),
    ).toEqual([
      ["goals", "/i/logo"],
      ["risks", "/i/logo"],
    ]);
  });

  it("Testing O3, Operations R1: the images server answers its idempotency key once, so the two puts of one image store it once", async () => {
    const run = await playedFragments((await stories()).imageShared);
    const { Images } = await import("../../fixtures/draft/server/images.ts");

    expect(run.checkpoints["both landed"].read(Images)?.stored).toEqual(["logo"]);
  });
});

describe("a section's image (Changes R16; Operations O7)", () => {
  it("Changes R16, WriteLanes R16, T11: an image replaced resets its upload, whose `whenAbandoned` cancel releases the first put on the wire, so its lane ends Idle; the second goes up. Wrong ending: the released put's lane stays Held", async () => {
    const run = await playedFragments((await stories()).imageReplaced);

    expect(imageLane(run.checkpoints.uploading, "chart-1")).toEqual(["InFlight"]);
    expect(imageLane(run.checkpoints.replaced, "chart-1")).toEqual([]);
    expect(imageLane(run.checkpoints.replaced, "chart-2")).toEqual(["InFlight"]);
    expect((await docAt(run.checkpoints.replaced))?.memory.parts[1]).toMatchObject({
      key: "risks",
      picture: { image: "chart-2" },
    });
  });

  it("Changes End table, HostEnded, WriteLanes R16: a deleted section ends its image's upload with it, released, with no callback, and its lane ends Idle. Wrong ending: the released put's lane stays Held", async () => {
    const run = await playedFragments((await stories()).sectionDeleted);

    expect(
      (await docAt(run.checkpoints.deleted))?.memory.parts.map((p: { key: string }) => p.key),
    ).toEqual(["goals", "dates"]);
    expect(imageLane(run.checkpoints.deleted, "chart-1")).toEqual([]);
  });
});

describe("a listed cancel kept from the actor's disposal (Changes R16; `onDispose: false`)", () => {
  it("Changes R16: a cancel listed with `onDispose: false` does not fire when the document's actor is disposed; the put stays on the wire", async () => {
    const run = await playedFragments((await stories()).imageDocumentDisposed);

    expect(imageLane(run.checkpoints.disposed, "chart-1")).toEqual(["InFlight"]);
  });
});

describe("sections while the document is closed (Changes Instances, Holders)", () => {
  it("Changes Holders, Freeze: closing freezes the sections, the image's put stays on the wire, and opening again thaws them as they were", async () => {
    const run = await playedFragments((await stories()).sectionsClosed);
    const closed = await docAt(run.checkpoints.closed);

    expect(closed?.state).toBe("LOADING");
    expect(closed?.memory.parts.map((p: { key: string }) => p.key)).toEqual([
      "goals",
      "risks",
      "dates",
    ]);
    expect(imageLane(run.checkpoints.closed, "chart-1")).toEqual(["InFlight"]);
    // The put on the wire across the reload is heard unknown Restored by its thawed section
    // (WriteAhead I17); nothing else changed.
    expect((await docAt(run.checkpoints["open again"]))?.memory.parts).toEqual(
      closed?.memory.parts.map((p) =>
        p.key === "risks" && p.picture !== undefined
          ? { ...p, picture: { ...p.picture, notice: uploadNotice.unsure } }
          : p,
      ),
    );
  });

  it("Changes I14: a reload at sampled steps of the sections Stories breaks no run rule", async () => {
    await sweptClean(Object.values((await stories()).sectionsStories));
  });
});

describe("a copy's work saved under its subject (WriteAhead I21; Records Carried)", () => {
  it("WriteAhead I21: a copy's displaced put is saved under its subject, so the document is never withheld (stress seed 6)", async () => {
    const { sectionsSamples } = await import("../../fixtures/draft/stories/fragment-samples.ts");
    const drawn = generate(sectionsSamples, { drawing: "stress", seed: 6 });

    expect(brokenOf(drawn.run)).toEqual([]);
  });
});

describe("a copy's lane kept under its subject when its identity starts again (WriteAhead I17)", () => {
  it("WriteAhead I17: an image put acknowledged, the document disposed and ensured again in the same open, is heard unknown Restored after a reload", async () => {
    const { Fake } = await import("../../src/host/testing/index.ts");
    const { sectioned } = await import("../../fixtures/draft/grown-app.ts");
    const { Document } = await import("../../fixtures/draft/machines/document.ts");
    const { sectionsStory } = await import("../../fixtures/draft/stories/fragments.ts");

    // The held batch acknowledges the put; the reload lands it, so the next open holds the lane.
    const run = await sectionsStory("draft/restarted-copy-lane")
      .ensure(sectioned)
      .send(sectioned, Document.E.Open())
      .send(sectioned, Document.E.AddSection({ id: "s1", heading: "Goals" }))
      .world(Fake.storage.hold())
      .send(sectioned, Document.E.AttachImage({ section: "s1", image: "i1", size: 0 }))
      .dispose(sectioned)
      .ensure(sectioned)
      .reload({ inflight: "land" })
      .ensure(sectioned)
      .run();

    expect(
      run.trace.events.flatMap((e) =>
        e.tab.open === 2 &&
        TraceRecord.$is("Runtime")(e.record) &&
        Evidence.$is("Ended")(e.record.evidence)
          ? [
              `${e.record.evidence.operation} ${e.record.evidence.channel} ${e.record.evidence.reason}`,
            ]
          : [],
      ),
    ).toEqual(["parts.picture.putImage unknown Restored"]);
    expect(brokenOf(run)).toEqual([]);
  });
});

const releasedBy = (run: StoryRun, checkpoint: string) => {
  const at = run.trace.events.findIndex(
    (e) =>
      TraceRecord.$is("Step")(e.record) &&
      Step.$is("checkpoint")(e.record.step) &&
      e.record.step.name === checkpoint,
  );

  return run.trace.events
    .slice(0, at)
    .flatMap((e) =>
      TraceRecord.$is("Runtime")(e.record) &&
      Evidence.$is("Lane")(e.record.evidence) &&
      e.record.evidence.kind === "Released"
        ? Option.toArray(e.record.evidence.attempt)
        : [],
    );
};

const putIssues = async (cut: Cut) =>
  (cut.read((await import("../../fixtures/draft/grown-app.ts")).sectioned)?.issues ?? []).filter(
    (i) => i.path.join(" ").includes("putImage"),
  );

const noticeAt = async (cut: Cut, section: string) =>
  (await docAt(cut))?.memory.parts.find((p) => p.key === section)?.picture?.notice;

const putEndings = (run: StoryRun) =>
  run.evidence.flatMap((e) =>
    Evidence.$is("Ended")(e) && e.operation === "parts.picture.putImage"
      ? [`${e.channel} ${e.reason}`]
      : [],
  );

const putsIn = (run: StoryRun, open: number) =>
  run.trace.events.flatMap((e) =>
    e.tab.open === open && TraceRecord.$is("Runtime")(e.record) ? [e.record.evidence] : [],
  );

const putsMinted = (run: StoryRun, open: number) =>
  putsIn(run, open).flatMap((e) =>
    Evidence.$is("Minted")(e) && e.operation === "parts.picture.putImage" ? [e.attempt] : [],
  );

const putsHeard = (run: StoryRun, open: number) =>
  putsIn(run, open).flatMap((e) =>
    Evidence.$is("Delivered")(e) && e.operation === "parts.picture.putImage"
      ? Option.toArray(e.attempt)
      : [],
  );

describe("a released put is heard by no section (WriteLanes R16, I15; Changes R17)", () => {
  it("WriteLanes R16, I15: a put restored unsure for a closed section is released by the section's removal; the section added again with the same image hears nothing of it", async () => {
    const run = await (await stories()).removedAfterReload.run();

    expect(putEndings(run)).toContain("unknown Restored");
    expect(await noticeAt(run.checkpoints["added again"], "s1")).toBe(uploadNotice.stored);
    expect(imageLane(run.checkpoints["added again"], "i2")).toEqual(["InFlight"]);
    expect(brokenOf(run)).toEqual([]);
  });

  it("WriteLanes R16, I15: a closed section's put whose answer was lost is released by the removal; the section added again hears nothing of it", async () => {
    const run = await (await stories()).removedAfterLoss.run();

    expect(putEndings(run)).toContain("unknown NoResponse");
    expect(await noticeAt(run.checkpoints["added again"], "s1")).toBe(uploadNotice.stored);
    expect(imageLane(run.checkpoints["added again"], "i2")).toEqual(["InFlight"]);
    expect(brokenOf(run)).toEqual([]);
  });

  it("WriteLanes R16: an image detached while its put is on the wire releases the put; its interrupted answer is never heard by the upload attached again", async () => {
    const run = await (await stories()).reattached.run();

    expect(putEndings(run)).toContain("unknown Cancelled");
    expect(await noticeAt(run.checkpoints["added again"], "s1")).toBe(uploadNotice.stored);
    expect(imageLane(run.checkpoints["added again"], "i2")).toEqual(["InFlight"]);
    expect(brokenOf(run)).toEqual([]);
  });

  it("WriteLanes R16, T11: detaching the image releases its put on the wire in that turn, as Released evidence the I15 rule judges", async () => {
    const run = await (await stories()).reattached.run();

    expect(releasedBy(run, "detached")).toEqual(putsMinted(run, 1).slice(0, 1));
  });

  it("WriteLanes R16, I13: a section's kept answer is let go when the section's removal releases its upload, and its issue with it", async () => {
    const run = await (await stories()).keptThenRemoved.run();

    expect(await putIssues(run.checkpoints.kept)).toHaveLength(1);
    expect(await putIssues(run.checkpoints.removed)).toEqual([]);
    expect(
      run.evidence.flatMap((e) =>
        Evidence.$is("Recorded")(e) && e.operation === "parts.picture.putImage" ? [e.why] : [],
      ),
    ).toContain("letGo");
    expect(brokenOf(run)).toEqual([]);
  });

  it("WriteLanes R16, I15: a section's removal releases its stopped put waiting beside the lane as well as the lane's; the section added again hears nothing of either across a reload. Wrong ending: the stopped put stays owed to the section's place, and the new section shows it unsure", async () => {
    const run = await (await stories()).stoppedThenRemoved.run();

    expect(await noticeAt(run.checkpoints["added again"], "s1")).toBe(uploadNotice.stored);
    expect(imageLane(run.checkpoints["added again"], "i2")).toEqual(["InFlight"]);
    expect(brokenOf(run)).toEqual([]);
  });

  it("WriteLanes R16: a put released before it was sent is not heard after a reload that landed its release; only the second put is, unsure", async () => {
    const run = await (await stories()).reattachedUnacknowledged.run();

    expect(putsHeard(run, 2)).toEqual(putsMinted(run, 1).slice(1));
  });

  it("WriteLanes I15: a reload at sampled steps of the Stories that end and place a section or image again breaks no run rule", async () => {
    await sweptClean(Object.values((await stories()).sectionsAgainStories));
  });
});

describe("a section's write heard by the section that owns it (Changes R3, Holders)", () => {
  it("Changes Holders, Thaw: a closed section's put whose answer was lost waits for it and is heard when it thaws", async () => {
    const run = await (await stories()).lostWhileClosed.run();

    expect(await noticeAt(run.checkpoints["open again"], "s1")).toBe(uploadNotice.unsure);
    expect(brokenOf(run)).toEqual([]);
  });

  it("Changes R3, R17: a closed section's put whose answer was lost is saved under the section and read back there across a reload, so the section hears it when it opens again. Wrong ending: the document's root hears it at the boot", async () => {
    const run = await (await stories()).lostWhileClosedReloaded.run();

    expect(await noticeAt(run.checkpoints["open again"], "s1")).toBe(uploadNotice.unsure);
    expect(brokenOf(run)).toEqual([]);
  });

  it("Changes R3, R17: a closed section's put that landed is saved under the section with no lane left and read back there across a reload, so the section hears it when it opens again. Wrong ending: the document's root hears it at the boot", async () => {
    const run = await (await stories()).storedWhileClosedReloaded.run();

    expect(
      (await docAt(run.checkpoints["open again"]))?.memory.parts.find((p) => p.key === "s1")
        ?.picture?.link,
    ).toBe("/i/i2");
    expect(brokenOf(run)).toEqual([]);
  });

  it("Changes R3, Restore R9: with nothing saved, a section's image put is declined NoPersistence, and that section hears it. Wrong ending: the document's root hears it", async () => {
    const run = await (await stories()).imageNotPersisted.run();

    expect(putEndings(run)).toEqual(["notSent NoPersistence"]);
    expect(await noticeAt(run.checkpoints["not sent"], "s1")).toBe(
      uploadNotice.notSent("NoPersistence"),
    );
    expect(brokenOf(run)).toEqual([]);
  });
});

describe("a section's never-sent put heard by that section (Changes R3)", () => {
  it("Changes R3: a section's image put whose acknowledgement the store refuses is never sent, and that section hears why. Wrong ending: the document's root hears it", async () => {
    const run = await (await stories()).imageStorageRefused.run();

    expect(putEndings(run)).toEqual(["notSent StorageFailure"]);
    expect(await noticeAt(run.checkpoints["not sent"], "s1")).toBe(
      uploadNotice.notSent("StorageFailure"),
    );
    expect(brokenOf(run)).toEqual([]);
  });
});

describe("a release whose batch the store refuses (WriteAhead I21; WriteLanes R16)", () => {
  it("WriteAhead I21: a section removed after the reload releases its put, the store refuses that batch, and the next boot restores the section, which hears the put unsure. Wrong ending: the refused release stands", async () => {
    const run = await (await stories()).releaseRolledBack.run();

    expect(brokenOf(run)).toEqual([]);
    expect(
      (await docAt(run.checkpoints.removed))?.memory.parts.map((p: { key: string }) => p.key),
    ).toEqual([]);
    expect(
      (await docAt(run.checkpoints["open again"]))?.memory.parts.map((p: { key: string }) => p.key),
    ).toEqual(["s1"]);
    expect(await noticeAt(run.checkpoints["open again"], "s1")).toBe(uploadNotice.unsure);
  });
});

describe("a section's put waiting beside its lane, saved under the section (WriteAhead I21)", () => {
  it("WriteAhead I21: a section's put stopped under held storage and put again waits beside its lane under the section; after a reload the document starts again with its section, which hears it unsure", async () => {
    const run = await (await stories()).stoppedThenPutAgain.run();

    expect(brokenOf(run)).toEqual([]);
    expect(
      (await docAt(run.checkpoints.reloaded))?.memory.parts.map((p: { key: string }) => p.key),
    ).toEqual(["s1"]);
    expect(await noticeAt(run.checkpoints.reloaded, "s1")).toBe(uploadNotice.unsure);
  });

  it("WriteAhead I21: an image attached, detached and attached again under held storage; after the reload the document starts again with its section", async () => {
    const run = await (await stories()).reattachedUnacknowledged.run();

    expect(brokenOf(run)).toEqual([]);
    expect(
      (await docAt(run.checkpoints.reloaded))?.memory.parts.map((p: { key: string }) => p.key),
    ).toEqual(["s1"]);
  });
});
