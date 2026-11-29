import { describe, expect, it } from "vite-plus/test";
import { Room, RoomMachine } from "../../../fixtures/home/machines/room.ts";
import { SensorsFake, ThermostatFake } from "../../../fixtures/home/server/layer.ts";
import { runRules } from "../../../fixtures/rules.ts";
import { Story, turnsOf } from "../../../src/host/testing/index.ts";
import { played } from "../../rules/played.ts";

// setContext and a machine Story's context (Stories R22, I27), held pending: a subject's context comes
// from a provider actor of the slot's definition, and a stand-in the Story sets needs a Runtime
// context-override seam the definition's own events cannot give.

const room = (id: string) =>
  Story.machine(RoomMachine, {
    id,
    runRules,
    input: { room: "lounge" },
    context: { mode: "HOME" },
    fixtures: [SensorsFake, ThermostatFake],
  });

describe("setContext (Stories R22, I27)", () => {
  it("Stories R22: a changed mode runs one onContext turn; the same mode again runs none (wrong ending: a turn on the equal value)", async () => {
    const run = await played(
      room("home/room-set-context")
        .setContext({ mode: "VACATION" })
        .checkpoint("away")
        .setContext({ mode: "VACATION" })
        .checkpoint("same"),
    );

    expect(turnsOf(run, Room.E.ModeChanged)).toHaveLength(1);
  });

  it("Stories R22: the initial context is a silent baseline, and a reload keeps the last mode set, silently (wrong ending: the option's mode after the reload)", async () => {
    const run = await played(
      room("home/room-context-reload")
        .checkpoint("start")
        .setContext({ mode: "AWAY" })
        .reload()
        .checkpoint("reloaded"),
    );

    expect(turnsOf(run, Room.E.ModeChanged)).toHaveLength(1);
    expect(run.checkpoints.start.context).toEqual({ mode: "HOME" });
    expect(run.checkpoints.reloaded.context).toEqual({ mode: "AWAY" });
  });
});
