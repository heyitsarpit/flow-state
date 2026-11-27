import { rules } from "../../../src/index.ts";
import { Story } from "../../../src/host/testing/index.ts";
import { Room } from "../machines/room.ts";
import { Sensor } from "../machines/sensor.ts";
import { Sensors } from "../server/sensors.ts";
import { House } from "../machines/house.ts";
import { homeProbesSetup, house, probedRoom } from "../grown-app.ts";
import { SensorsFake, ThermostatFake } from "../server/layer.ts";
import { runRules } from "../../rules.ts";

/**
 * Ruled `Home/Sensor` trait attached directly via `.rules(...)` (only `Definition` and
 * `Machine` pass to `rules()`): fault count stays non-negative, pausing sets `paused`, and
 * `Fault` never decreases the fault count.
 *
 * On promotion, chain `.rules(...)` directly onto `Sensor` in `machines/sensor.ts` (replacing
 * any bare `Sensor` export) so `Room`'s placed `.each(...).resumable()` probes run judged without
 * duplicating `Home/Room`.
 */
export const RuledSensor = Sensor.rules(({ E, turn }) => ({
  invariants: {
    NonNegativeFaults: ({ memory }) => memory.faults >= 0,
  },
  turns: {
    PausedStays: turn({
      on: E.Pause,
      check: ({ after }) => after.memory.paused,
    }),
    FaultCountNeverDrops: turn({
      on: E.Fault,
      check: ({ before, after }) => after.memory.faults >= before.memory.faults,
    }),
  },
}));

/**
 * Rules for `Home/Room`: online rooms keep a finite non-negative target temperature, and `Connected`
 * lands in `ONLINE` reading the house's current mode context.
 *
 * On promotion, chain `.rules(roomRules)` directly onto `RoomMachine` in `machines/room.ts` and
 * pass `runRules` to `probesStory` in `stories/fragments.ts`.
 */
export const roomRules = rules(Room, ({ S, E, turn }) => ({
  invariants: {
    ValidTarget: {
      in: S.ONLINE,
      check: ({ memory }) => Number.isFinite(memory.target) && memory.target >= 0,
    },
  },
  turns: {
    ConnectedOnline: turn({
      on: E.Connected,
      check: ({ before, after }) =>
        after.state.startsWith("ONLINE") && before.context.mode !== undefined,
    }),
  },
}));

/**
 * Ruled `Home` story targeting the real `homeProbesSetup` / `probesStory` (multi-copy `probes`
 * frozen offline and resumed online). On promotion, `probesStory` already runs with `runRules`
 * against the ruled `Sensor` and `RoomMachine`.
 */
export const multiCopyProbesStory = Story.app(homeProbesSetup, {
  id: "home/ruled-probes-multi-copy",
  fixtures: [ThermostatFake, SensorsFake],
  runRules,
})
  .ensure(house)
  .ensure(probedRoom("lounge"))
  .send(probedRoom("lounge"), Room.E.Connected())
  .send(probedRoom("lounge"), Room.E.AddSensor({ id: "t1", kind: "temperature" }))
  .send(probedRoom("lounge"), Room.E.AddSensor({ id: "t2", kind: "motion" }))
  .world(Sensors.warm({ room: "lounge", celsius: 21 }))
  .send(probedRoom("lounge"), Room.E.Calibrate())
  .checkpoint("calibrated")
  .send(house, House.E.StartVacation({ until: 36_000_000 }))
  .checkpoint("away")
  .send(house, House.E.Arrive())
  .send(probedRoom("lounge"), Room.E.Disconnected())
  .checkpoint("offline")
  .send(probedRoom("lounge"), Room.E.Connected())
  .send(probedRoom("lounge"), Room.E.RemoveSensor({ id: "t1" }))
  .checkpoint("removed");
