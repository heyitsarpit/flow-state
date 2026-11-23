import { describe, expect, it } from "vite-plus/test";
import { type Cut, turnsOf } from "../../src/host/testing/index.ts";
import { Room } from "../../fixtures/home/machines/room.ts";
import { playedFragments, tagged } from "../fragments.ts";

// A raise into `Room`'s probes, placed `.each` on its ONLINE node: every live copy, in list order,
// and no frozen one (Changes R15, W10; Machines O1). The fixture loads inside each test, since
// `trait` and `Flow.state` are not built.

const stories = () => import("../../fixtures/home/stories/fragments.ts");

const probesAt = async (cut: Cut) => {
  const { lounge } = await stories();

  return cut.read(lounge)?.memory.probes ?? [];
};

type Probe = Awaited<ReturnType<typeof probesAt>>[number];

const field = async <K extends keyof Probe>(cut: Cut, name: K) =>
  (await probesAt(cut)).map((p) => [p.key, p[name]] as const);

describe("a raise into the probes (Changes R15, W10)", () => {
  it("Changes R15: a calibration raised into the probes reaches every live copy once", async () => {
    const run = await playedFragments((await stories()).probesUsual);

    expect(await field(run.checkpoints.calibrated, "calibrations")).toEqual([
      ["t1", 1],
      ["m1", 1],
      ["t2", 1],
    ]);
    // In list order (Changes R15): the raise's parts after the source's, one per copy.
    expect(
      turnsOf(run, Room.E.Calibrate).map((t) => t.parts.slice(1).map((p) => p.address)),
    ).toEqual([["probes[t1]", "probes[m1]", "probes[t2]"]]);
  });

  it("Changes R15: the vacation pauses every probe and coming home resumes every probe", async () => {
    const run = await playedFragments((await stories()).probesUsual);

    expect(await field(run.checkpoints.away, "paused")).toEqual([
      ["t1", true],
      ["m1", true],
      ["t2", true],
    ]);
    expect(await field(run.checkpoints.home, "paused")).toEqual([
      ["t1", false],
      ["m1", false],
      ["t2", false],
    ]);
  });

  it("Changes W10: a raise with no live copy is recorded and does nothing: no issue, no skip, no refusal", async () => {
    const run = await playedFragments((await stories()).probesNone);

    expect(await probesAt(run.checkpoints.away)).toEqual([]);
    expect(turnsOf(run, Room.E.ModeChanged).map((e) => e.parts.length)).toEqual([1]);
    expect(tagged(run, "Unhandled")).toEqual([]);
    expect(run.checkpoints.away.read((await stories()).lounge)?.issues).toEqual([]);
  });

  it("Changes R15: under a burst of list changes, the pause reaches the 32 live copies, a copy removed after it is gone; a copy's input is taken once, at its start", async () => {
    const run = await playedFragments((await stories()).probesMany);
    const away = await field(run.checkpoints.away, "paused");

    expect(away).toHaveLength(31);
    expect(away.every(([, paused]) => paused)).toBe(true);
    expect(away.map(([key]) => key)).not.toContain("p05");
    expect(await field(run.checkpoints.away, "kind")).toContainEqual(["p03", "motion"]);
  });
});
