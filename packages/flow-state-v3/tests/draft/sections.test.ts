import { describe, expect, it } from "vite-plus/test";
import { Option } from "effect";
import { type Cut, generate } from "../../src/host/testing/index.ts";
import { breachesOf } from "../rules/rules.ts";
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
        p.picture?.stored,
      ]),
    ).toEqual([
      ["goals", true],
      ["risks", true],
    ]);
  });

  it("Testing O3, Operations R1: the images server answers its idempotency key once, so the two puts of one image store it once", async () => {
    const run = await playedFragments((await stories()).imageShared);
    const { Images } = await import("../../fixtures/draft/server/images.ts");

    expect(run.checkpoints["both landed"].read(Images)?.stored).toEqual(["logo"]);
  });
});

describe("a section's image (Changes R16; Operations O7)", () => {
  it("Changes R16: an image replaced resets its upload, whose `whenAbandoned` cancel stops the first put on the wire; the second goes up", async () => {
    const run = await playedFragments((await stories()).imageReplaced);

    expect(imageLane(run.checkpoints.uploading, "chart-1")).toEqual(["InFlight"]);
    expect(imageLane(run.checkpoints.replaced, "chart-1")).toEqual(["Held"]);
    expect(imageLane(run.checkpoints.replaced, "chart-2")).toEqual(["InFlight"]);
    expect((await docAt(run.checkpoints.replaced))?.memory.parts[1]).toMatchObject({
      key: "risks",
      picture: { image: "chart-2" },
    });
  });

  it("Changes End table, HostEnded: a deleted section ends its image's upload with it, released, with no callback", async () => {
    const run = await playedFragments((await stories()).sectionDeleted);

    expect(
      (await docAt(run.checkpoints.deleted))?.memory.parts.map((p: { key: string }) => p.key),
    ).toEqual(["goals", "dates"]);
    expect(imageLane(run.checkpoints.deleted, "chart-1")).toEqual(["Held"]);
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
    expect((await docAt(run.checkpoints["open again"]))?.memory.parts).toEqual(
      closed?.memory.parts,
    );
  });

  it("Changes I14: a reload at every step of the sections Stories breaks no run rule", async () => {
    await sweptClean(Object.values((await stories()).sectionsStories));
  });
});

describe("a copy's work saved under its subject (WriteAhead I21; Records Carried)", () => {
  it("WriteAhead I21: a copy's displaced put is saved under its subject, so the document is never withheld (stress seed 6)", async () => {
    const { sectionsSamples } = await import("../../fixtures/draft/stories/fragment-samples.ts");
    const drawn = generate(sectionsSamples, { drawing: "stress", seed: 6 });

    expect(breachesOf(drawn.run)).toEqual([]);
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
        e.tab.open === 2 && e.record._tag === "Runtime" && e.record.evidence._tag === "Ended"
          ? [
              `${e.record.evidence.operation} ${e.record.evidence.channel} ${e.record.evidence.reason}`,
            ]
          : [],
      ),
    ).toEqual(["parts.picture.putImage unknown Restored"]);
    expect(breachesOf(run)).toEqual([]);
  });
});
