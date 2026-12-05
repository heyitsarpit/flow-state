import { samplesOf } from "../../../src/host/testing/index.ts";
import { House } from "../machines/house.ts";
import { Sensors } from "../server/sensors.ts";
import { house } from "../grown-app.ts";
import { Room } from "../machines/room.ts";
import { lounge, probesStory } from "./fragments.ts";

/**
 * What a household and the hub do to a room's probes, for generated runs: sensors listed (an empty
 * id and a repeated one among them), changed and removed, a failure reported for one, for none and
 * for two at once, a calibration, the room going offline and back, and a vacation; the room's
 * reading warms.
 */
export const probesSamples = samplesOf({
  id: "home-probes",
  story: probesStory("home-probes/samples"),
  names: { setup: "homeProbesSetup", fixtures: ["ThermostatFake", "SensorsFake"] },
  actors: { house, lounge },
  servers: { Sensors },
  failures: [],
  landedFailures: [],
  values: {},
  controls: [Sensors.warm({ room: "lounge", celsius: 23 })],
  steps: (story) =>
    story
      .send(lounge, Room.E.Connected())
      .send(lounge, Room.E.AddSensor({ id: "t1", kind: "temperature" }))
      .send(lounge, Room.E.AddSensor({ id: "", kind: "motion" }))
      .send(lounge, Room.E.AddSensor({ id: "t1", kind: "motion" }))
      .send(lounge, Room.E.SensorChanged({ id: "t1", kind: "motion" }))
      .send(lounge, Room.E.RemoveSensor({ id: "t1" }))
      .send(lounge, Room.E.SensorFailed({ id: "t1" }))
      .send(lounge, Room.E.HubFailed({ ids: [] }))
      .send(lounge, Room.E.HubFailed({ ids: ["t1", ""] }))
      .send(lounge, Room.E.Calibrate())
      .send(lounge, Room.E.Disconnected())
      .send(house, House.E.StartVacation({ until: 2 ** 31 - 1 }))
      .send(house, House.E.Arrive()),
});
