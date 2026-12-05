import { describe, expect, it } from "vite-plus/test";
import { Evidence, PartCause, StepShown } from "../../src/host/internals.ts";
import { type Cut, evidenceOf, type StoryRun, turnsOf } from "../../src/host/testing/index.ts";
import { Addon, AddonNote } from "../../fixtures/wizard/machines/addon.ts";
import { Quote } from "../../fixtures/wizard/machines/quote.ts";
import { playedFragments } from "../fragments.ts";

// The cover's add-ons in the wizard's `Quote`: `Addon.each` placed on COVER, a state, not
// resumable, each copy placing its own `AddonNote` reset by its level. Expected results are the
// Changes Spec's instances table and End table (R12, R13, R16; I3, I8), and W4 and R15.

const stories = () => import("../../fixtures/wizard/stories/fragments.ts");

const adaAt = async (cut: Cut) => cut.read((await stories()).ada);

const addonsAt = async (cut: Cut) =>
  (await adaAt(cut))?.memory.addons.map((a) => [a.key, a.level, a.lastNote, a.note?.text]);

// The ids the instance at an address was published with, in order, each once.
const idsAt = (run: StoryRun, address: string) => [
  ...new Set(
    run.evidence.flatMap((e) =>
      Evidence.$is("Published")(e)
        ? e.instances.filter((i) => i.address === address).map((i) => i.id)
        : [],
    ),
  ),
];

const told = (run: StoryRun) =>
  evidenceOf(run, AddonNote.callbacks.onCleared).map((e) => e.address);

describe("add-ons placed on the cover (Changes R12, R13; the instances table)", () => {
  it("Changes R12: an add-on added on the cover joins, and the one already there carries on: no end, no callback, its memory kept", async () => {
    const run = await playedFragments((await stories()).quoteAddons);
    const added = turnsOf(run, Quote.E.AddAddon);

    expect(await addonsAt(run.checkpoints.two)).toEqual([
      ["breakdown", "roadside", "", "keys at the desk"],
      ["legal", "", "", ""],
    ]);
    expect(added.map((t) => t.steps.map((s) => [s._tag, s.address]))).toEqual([
      [
        ["Start", "addons[breakdown]"],
        ["Start", "addons[breakdown]/note"],
      ],
      [
        ["Start", "addons[legal]"],
        ["Start", "addons[legal]/note"],
      ],
    ]);
    expect(
      added.flatMap((t) => t.parts.filter((p) => PartCause.$is("Abandoned")(p.cause))),
    ).toEqual([]);
  });

  it("Changes R15: after the list is put in reverse, a level for one add-on reaches the copies in the list's new order", async () => {
    const run = await playedFragments((await stories()).quoteAddons);
    const [, sorted] = turnsOf(run, Quote.E.AddonLevel);

    expect(await addonsAt(run.checkpoints.sorted)).toEqual([
      ["legal", "basic", "", ""],
      ["breakdown", "roadside", "", "keys at the desk"],
    ]);
    expect(
      sorted?.parts.flatMap((p) => (PartCause.$is("Raise")(p.cause) ? [p.address] : [])),
    ).toEqual(["addons[legal]", "addons[breakdown]"]);
  });

  it("Changes R16, I3: a new level starts the add-on's note again with a new id, and the old note hands its text back", async () => {
    const run = await playedFragments((await stories()).quoteAddons);

    expect(await addonsAt(run.checkpoints.relevelled)).toEqual([
      ["legal", "basic", "", ""],
      ["breakdown", "national", "keys at the desk", ""],
    ]);
    expect(told(run)).toEqual([
      "addons[breakdown]/note",
      "addons[legal]/note",
      "addons[breakdown]/note",
    ]);
    // One id per incarnation of the note: its start, roadside, national, the cover entered again.
    expect(idsAt(run, "addons[breakdown]/note")).toHaveLength(4);
  });

  it("Changes End table: an add-on removed from the list hands its level back (KeyGone), and its note, ended with it, says nothing (HostEnded)", async () => {
    const run = await playedFragments((await stories()).quoteAddons);
    const [removed] = turnsOf(run, Quote.E.RemoveAddon);

    expect(
      removed?.steps.map((s) => (StepShown.$is("End")(s) ? [s.address, s.cause] : [])),
    ).toEqual([
      ["addons[legal]/note", "HostEnded"],
      ["addons[legal]", "KeyGone"],
    ]);
    expect(evidenceOf(run, Addon.callbacks.onDraft).map((e) => e.address)).toEqual([
      "addons[legal]",
      "addons[breakdown]",
    ]);
    expect((await adaAt(run.checkpoints.removed))?.memory.addonDrafts).toEqual({ legal: "basic" });
    expect(told(run)).toHaveLength(3);
  });
});

describe("add-ons left and entered again (Changes End table, Left; the instances table)", () => {
  it("Changes R13: back on the cover, each add-on starts again in the turn that enters it, its note with it, from the level it handed back", async () => {
    const run = await playedFragments((await stories()).quoteAddons);
    const [back] = turnsOf(run, Quote.E.Back);

    expect((await adaAt(run.checkpoints.review))?.memory.addonDrafts).toEqual({
      legal: "basic",
      breakdown: "national",
    });
    expect(back?.steps.map((s) => [s._tag, s.address])).toEqual([
      ["Start", "addons[breakdown]"],
      ["Start", "addons[breakdown]/note"],
    ]);
    expect(await addonsAt(run.checkpoints["cover again"])).toEqual([
      ["breakdown", "national", "", ""],
    ]);
  });
});

describe("a schedule armed in the turn its instance resets (Changes I10, R18)", () => {
  it("Changes I10: the note that armed its save ends in that turn and its alarm goes with it; the fresh note armed nothing, so two minutes on nothing is saved", async () => {
    const run = await playedFragments((await stories()).quoteAddonChosen);
    const note = async (cut: Cut) => (await adaAt(cut))?.memory.addons[0]?.note;

    expect((await adaAt(run.checkpoints.chosen))?.memory.addons[0]?.lastNote).toBe("keys");
    expect(await note(run.checkpoints.chosen)).toMatchObject({ text: "", saves: 0 });
    expect(await note(run.checkpoints.later)).toMatchObject({ text: "", saved: "", saves: 0 });
  });
});

describe("the wrong endings of add-ons (Changes W4; R16)", () => {
  it("Changes W4: clearing the add-ons writes the levels while the removed add-on's callback writes them too: two sites, one key, so the clear is refused whole", async () => {
    const run = await playedFragments((await stories()).quoteAddonsCleared);
    const refused = await adaAt(run.checkpoints.refused);

    expect(refused?.memory.addons.map((a) => a.key)).toEqual(["breakdown"]);
    expect(refused?.memory.addonDrafts).toEqual({});
    expect(refused?.issues).toHaveLength(1);
    expect(evidenceOf(run, Addon.callbacks.onDraft)).toEqual([]);
  });

  it("Changes R16: a quote disposed on its cover ends its add-ons with it, and no callback runs: nothing is handed back", async () => {
    const run = await playedFragments((await stories()).quoteAddonsDisposed);

    expect((await adaAt(run.checkpoints.disposed))?.lifecycle).toBe("disposed");
    expect(evidenceOf(run, Addon.callbacks.onDraft)).toEqual([]);
    expect(told(run)).toEqual([]);
  });
});

describe("a trait inside a subroutine's state across a reload (Changes I14; Restore R1)", () => {
  it("Changes I14: the claims screen's stepper, two levels into the quote, comes back with its count, and goes on from it", async () => {
    const run = await playedFragments((await stories()).quoteStepperReloaded);
    const stepper = async (cut: Cut) => (await adaAt(cut))?.memory.MAIN_DRIVER?.stepper?.count;

    expect(await stepper(run.checkpoints.counted)).toBe(2);
    expect(await stepper(run.checkpoints.reloaded)).toBe(2);
    expect(await stepper(run.checkpoints["one fewer"])).toBe(1);
  });
});
