import { describe, expect, it } from "vite-plus/test";
import { Evidence } from "../../src/host/internals.ts";
import { Player } from "../../fixtures/player/machines/player.ts";
import { stress } from "../../fixtures/player/stories/usual.ts";
import { turnsOf } from "../../src/host/testing/index.ts";
import { played } from "../rules/played.ts";

const LEAVES = new Set(["OFF", "ON.BUFFERING", "ON.PLAYING", "ON.PAUSED"]);

describe("player: stress", () => {
  it("forty listens publish only leaf states, and every tick turns from PLAYING (Turn R1, I1, R14)", async () => {
    const run = await played(stress);

    const states = run.evidence.flatMap((e) => (Evidence.$is("Published")(e) ? [e.state] : []));

    const ticks = turnsOf(run, Player.E.Tick).map((e) => e.from);

    expect(stress.steps.length).toBeGreaterThanOrEqual(250);
    expect(states.filter((s) => !LEAVES.has(s))).toEqual([]);
    expect(ticks.length).toBeGreaterThan(40);
    expect(new Set(ticks)).toEqual(new Set(["ON.PLAYING"]));
  });
});
