import { Struct } from "effect";
import { describe, expect, it } from "vite-plus/test";
import type { Cut } from "../../src/host/testing/index.ts";
import { instanceResets, LIMITS, playedFragments, repairsOf, sweptClean } from "../fragments.ts";

// Fragments in the home fixture: `Sensor` placed once per listed sensor on `Room`'s ONLINE node,
// `.each({ of: "sensors", by: "id", max: 32 }).resumable()`. Expected results are the Changes
// Spec's instance table (`algorithm`, Instances), Holders table and R12 to R17, and Machines O1 and
// O8.

const stories = () => import("../../fixtures/home/stories/fragments.ts");

// The lounge's probes at a cut: the snapshot's keyed list under the slot's name (Machines O8).
const probesAt = async (cut: Cut) => {
  const { lounge } = await stories();

  return cut.read(lounge)?.memory.probes ?? [];
};

// Copies without their read count: a reload places each copy's read again (Operations P12).
const unread = <P extends { readonly reads: number }>(probes: ReadonlyArray<P>) =>
  probes.map((probe) => Struct.omit(probe, ["reads"]));

const keysAt = async (cut: Cut) => (await probesAt(cut)).map((p) => p.key);

type Probe = Awaited<ReturnType<typeof probesAt>>[number];

const field = async <K extends keyof Probe>(cut: Cut, name: K) =>
  (await probesAt(cut)).map((p) => [p.key, p[name]] as const);

describe("probes placed per listed sensor (Changes R12, R13, I1, I2; Machines O1, O8)", () => {
  it("Changes R13: each listed sensor is a live copy in list order, each with its key and its input filled from its item", async () => {
    const run = await playedFragments((await stories()).probesUsual);

    expect(await probesAt(run.checkpoints.listed)).toMatchObject([
      { key: "t1", id: "t1", room: "lounge", kind: "temperature", paused: false, faults: 0 },
      { key: "m1", id: "m1", room: "lounge", kind: "motion", paused: false, faults: 0 },
      { key: "t2", id: "t2", room: "lounge", kind: "temperature", paused: false, faults: 0 },
    ]);
  });
});

describe("probes frozen while the room is offline (Changes Instances, Holders; Operations FreezeAndCalls)", () => {
  it("Changes Instances: a resumable copy whose node is left freezes, keeping its memory, and is still shown", async () => {
    const run = await playedFragments((await stories()).probesOffline);

    expect(await field(run.checkpoints.offline, "calibrations")).toEqual([
      ["t1", 1],
      ["m1", 1],
      ["t2", 1],
    ]);
  });

  it("Changes Holders, Freeze: each waiting lookup of a frozen copy is owed one Interrupted row, heard only after its thaw, once", async () => {
    const run = await playedFragments((await stories()).probesOffline);

    expect(await field(run.checkpoints.offline, "misses")).toEqual([
      ["t1", 0],
      ["m1", 0],
      ["t2", 0],
    ]);
    expect(await field(run.checkpoints["answered offline"], "misses")).toEqual([
      ["t1", 0],
      ["m1", 0],
      ["t2", 0],
    ]);
    expect(await field(run.checkpoints["online again"], "misses")).toEqual([
      ["t1", 1],
      ["m1", 1],
      ["t2", 1],
    ]);
  });

  it("Operations FreezeAndCalls: a freeze leaves the entry's request running while the card still holds it", async () => {
    const run = await playedFragments((await stories()).probesOffline);
    const { Sensors } = await import("../../fixtures/home/server/sensors.ts");

    expect(run.checkpoints["answered offline"].read(Sensors.reading).at(-1)?.status).toBe(
      "answered",
    );
  });

  it("Changes Instances: a frozen copy whose key leaves the list ends there, and only the others thaw", async () => {
    const run = await playedFragments((await stories()).probeRemovedOffline);

    expect(await keysAt(run.checkpoints.removed)).toEqual(["t1", "t2"]);
    expect(await field(run.checkpoints["online again"], "calibrations")).toEqual([
      ["t1", 1],
      ["t2", 1],
    ]);
  });
});

describe("a probe that drops its own sensor (Changes R12, I10, X3; the views and the fold)", () => {
  it("Changes R12: the copy whose callback removes its key ends in the same turn, and the walk's one filling writes the list", async () => {
    const run = await playedFragments((await stories()).probeFailed);

    expect(await keysAt(run.checkpoints.failed)).toEqual(["t1", "t2"]);
    expect(await field(run.checkpoints.failed, "faults")).toEqual([
      ["t1", 0],
      ["t2", 0],
    ]);
  });

  it("Changes I10: an ended copy's schedule is not armed in the turn that ended it, so no alarm outlives its scope (I12, judged at every cut by `played`); healthy copies hold theirs", async () => {
    const run = await playedFragments((await stories()).probeFailed);

    expect(await field(run.checkpoints.later, "faults")).toEqual([
      ["t1", 0],
      ["t2", 0],
    ]);
  });
});

describe("a frozen copy's timer (Schedules I9; Changes Instances, Freeze)", () => {
  it("Schedules I9: a flaky sensor's recheck has an alarm while its probe is live, none while the room is offline and the probe frozen, and one again once it is back (judged after every step by `played`)", async () => {
    const run = await playedFragments((await stories()).probeRecheckFrozen);

    expect(await field(run.checkpoints.rechecking, "faults")).toEqual([
      ["t1", 1],
      ["m1", 0],
      ["t2", 0],
    ]);
    expect(await keysAt(run.checkpoints["online again"])).toEqual(["t1", "m1", "t2"]);
  });
});

describe("two copies whose callbacks write one host field in one turn (Changes, the views and the fold; W5)", () => {
  it("Changes W5: the one filling reached by two copies folds its writes in walk order, so both sensors leave the list and the turn is not refused", async () => {
    const run = await playedFragments((await stories()).probesFailedTogether);

    expect(await keysAt(run.checkpoints.failed)).toEqual(["m1"]);
    expect(run.checkpoints.failed.read((await stories()).lounge)?.memory.sensors).toEqual([
      { id: "m1", kind: "motion" },
    ]);
    expect(run.checkpoints.failed.read((await stories()).lounge)?.issues).toEqual([]);
  });
});

describe("probes across reloads (Changes I14, R26; Restore R1)", () => {
  it("Changes I14: a reload brings each copy back with its memory and status, with no start, end or part", async () => {
    const run = await playedFragments((await stories()).probesReloaded);

    expect(instanceResets(run)).toEqual([]);
    expect(unread(await probesAt(run.checkpoints["reloaded live"]))).toEqual(
      unread(await probesAt(run.checkpoints.calibrated)),
    );
    expect(await field(run.checkpoints["online again"], "calibrations")).toEqual([
      ["t1", 1],
      ["m1", 1],
      ["t2", 1],
    ]);
  });

  it(
    "Changes I14: a reload at sampled steps of the probes Stories breaks no run rule",
    async () => {
      await sweptClean(Object.values((await stories()).probesStories));
    },
    LIMITS.fragmentSweep,
  );
});

describe("the repaired list (Changes Instances; Machines O1)", () => {
  it("Machines O1: keys past `max` are dropped with their repair, never refused, and a dropped key becomes a copy when an earlier key leaves", async () => {
    const run = await playedFragments((await stories()).probesPastMax);

    expect(await keysAt(run.checkpoints.full)).toHaveLength(32);
    expect((await keysAt(run.checkpoints.full)).at(-1)).toBe("s31");
    expect(repairsOf(run)).toEqual([{ address: "probes", keys: ["s32"] }]);
    expect(await keysAt(run.checkpoints["one gone"])).toEqual(
      Array.from({ length: 32 }, (_, n) => `s${String(n + 1).padStart(2, "0")}`),
    );
  });

  it("Changes Instances: a repeated key keeps its first position, with its repair, and the turn is not refused", async () => {
    const run = await playedFragments((await stories()).probesDuplicate);

    expect(await probesAt(run.checkpoints.twice)).toMatchObject([
      { key: "t1", kind: "temperature" },
      { key: "m1", kind: "motion" },
    ]);
    expect(repairsOf(run)).toEqual([{ address: "probes", keys: ["t1"] }]);
    expect(run.checkpoints.twice.read((await stories()).lounge)?.issues).toEqual([]);
  });
});

describe("who hears a probe's read (Changes R17, I9, Holders)", () => {
  it("Changes R17: a life-held read of an ended probe never reaches the probe that takes its key next; its row closes as evidence", async () => {
    const run = await playedFragments((await stories()).probeReturned);

    const t1 = async (name: "returned" | "answered") =>
      (await probesAt(run.checkpoints[name])).find((p) => p.key === "t1");

    expect(await t1("returned")).toMatchObject({ calibrations: 0, misses: 0 });
    expect(await t1("answered")).toMatchObject({ calibrations: 0, misses: 0, reads: 1 });
    expect(await keysAt(run.checkpoints.answered)).toEqual(["m1", "t2", "t1"]);
  });
});

describe("probes under load and when their room ends (L5, S6; Changes Instances, End table)", () => {
  it("Machines O1: a burst of list changes while the room's reading is held leaves one copy per listed sensor, the first 32, each resumed", async () => {
    const run = await playedFragments((await stories()).probesBurst);
    const keys = await keysAt(run.checkpoints.burst);

    expect(keys).toHaveLength(32);
    expect(keys).not.toContain("b37");
    expect(keys.at(-1)).toBe("b38");
    expect((await field(run.checkpoints.burst, "paused")).every(([, paused]) => !paused)).toBe(
      true,
    );
  });

  it("Changes End table, ActorEnded: a room disposed with live probes and a read on the wire ends them all, and ensured again starts with none", async () => {
    const run = await playedFragments((await stories()).probesRoomDisposed);

    expect(run.checkpoints.disposed.read((await stories()).lounge)).toMatchObject({
      lifecycle: "disposed",
      memory: { probes: [] },
    });
    expect(await keysAt(run.checkpoints.again)).toEqual([]);
  });

  it("Changes Instances: copies removed before their room is disposed end one by one, and the room ensured again starts with none", async () => {
    const run = await playedFragments((await stories()).probesChildFirst);

    expect(await keysAt(run.checkpoints.emptied)).toEqual([]);
    expect(await keysAt(run.checkpoints.again)).toEqual([]);
  });

  it("Changes End table, ActorEnded: a forgotten room's frozen probes end with it and its record", async () => {
    const run = await playedFragments((await stories()).probesRoomForgotten);

    expect(run.checkpoints.forgotten.read((await stories()).lounge)).toMatchObject({
      lifecycle: "disposed",
      memory: { probes: [] },
    });
    expect(
      [...run.checkpoints.forgotten.records.stored.keys()].filter((k) => k.includes("Home/Room/")),
    ).toEqual([]);
    expect(await keysAt(run.checkpoints.again)).toEqual([]);
  });
});

describe("a frozen copy's placement (Operations Placements, the entry table; Changes Holders)", () => {
  it("Operations Placements: a freeze unplaces the copy's read, so the room's reading, held by nothing else, goes; a thaw places it again and asks anew", async () => {
    const run = await playedFragments((await stories()).probePlacementFreeze);
    const { Sensors } = await import("../../fixtures/home/server/sensors.ts");

    expect(run.checkpoints.placed.read(Sensors.reading)).toHaveLength(1);
    expect(run.checkpoints.offline.read(Sensors.reading)).toHaveLength(1);
    expect(run.checkpoints["online again"].read(Sensors.reading)).toHaveLength(2);
  });
});

describe("a probe listed again hears none of its predecessor's reads (Changes R5, R17, I9)", () => {
  it("Changes R17: the interrupted read of a probe removed while offline is not heard by the probe listed again under its id. Wrong ending: the new probe counts a miss", async () => {
    const run = await (await stories()).probeListedAgain.run();

    expect(await field(run.checkpoints["listed again"], "misses")).toEqual([["t1", 0]]);
    expect(await field(run.checkpoints["listed again"], "calibrations")).toEqual([["t1", 0]]);
  });
  it("Changes Holders, a reload ends every life: a frozen probe's interrupted read is not saved, so after a reload the probe listed again hears nothing of it", async () => {
    const run = await (await stories()).probeListedAgainReloaded.run();

    expect(await field(run.checkpoints["listed again"], "misses")).toEqual([["t1", 0]]);
    expect(await field(run.checkpoints["listed again"], "calibrations")).toEqual([["t1", 0]]);
  });
});
