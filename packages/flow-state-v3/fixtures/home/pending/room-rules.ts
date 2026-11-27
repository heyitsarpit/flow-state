// @effect-diagnostics unstableApiUsage:off -- the production adapters' port is Effect's HttpClient, as the app's real Layer would be
import { Duration, Layer, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../../../src/index.ts";
import { Story } from "../../../src/host/testing/index.ts";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { SensorsHttp } from "../adapters/sensors.ts";
import { ThermostatHttp } from "../adapters/thermostat.ts";
import { SensorsFake, ThermostatFake } from "../server/layer.ts";
import { House, HouseMachine } from "../machines/house.ts";
import { Sensor as SensorTrait } from "../machines/sensor.ts";

const SensorSpec = { id: Schema.String, kind: Schema.Literals(["temperature", "motion"]) };

/**
 * Ruled `Home/Sensor` trait (Rules O7, V8): fault count never drops on `Fault` and never goes
 * negative; pausing sets `paused` to `true`.
 */
export const RuledSensor = SensorTrait.rules(({ E, turn }) => ({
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
 * Room definition placing `RuledSensor` via `.each(...).resumable()` so per-copy judging and
 * freeze/resume behavior can be checked alongside `Room`'s own states.
 */
export const RuledRoom = definition({
  id: "Home/Room",
  persist: true,
  states: [
    "OFFLINE",
    {
      ONLINE: Flow.state(["IDLE", "HEATING"], {
        traits: { probes: RuledSensor.each({ of: "sensors", by: "id", max: 32 }).resumable() },
      }),
    },
  ],
  events: {
    Connected: {},
    Disconnected: {},
    AddSensor: SensorSpec,
    RemoveSensor: { id: Schema.String },
    PauseAll: {},
    ResumeAll: {},
    Calibrate: {},
    SensorFailed: { id: Schema.String },
  },
  memory: {
    room: Flow.input(Schema.String),
    sensors: Flow.initial(Schema.Array(Schema.Struct(SensorSpec)), []),
    target: Flow.initial(Schema.Number, 20),
  },
});

export const RuledRoomMachine = machine(RuledRoom, ({ S, E }) => ({
  default: S.OFFLINE,
  on: {
    AddSensor: {
      updateMemory: ({ event, memory }) => ({
        sensors: [...memory.sensors, { id: event.id, kind: event.kind }],
      }),
    },
    RemoveSensor: {
      updateMemory: ({ event, memory }) => ({
        sensors: memory.sensors.filter((s) => s.id !== event.id),
      }),
    },
  },
  states: {
    OFFLINE: { on: { Connected: S.ONLINE } },
    ONLINE: {
      default: S.ONLINE.IDLE,
      traits: {
        probes: {
          input: ({ item, memory }) => ({ id: item.id, room: memory.room, kind: item.kind }),
          callbacks: { onFailed: {} },
        },
      },
      on: {
        Disconnected: S.OFFLINE,
        PauseAll: { raise: [E.probes.Pause] },
        ResumeAll: { raise: [E.probes.Resume] },
        Calibrate: { raise: [E.probes.Calibrate] },
        SensorFailed: {
          raise: [E.probes.Fault.from(({ event }) => ({ ids: [event.id] }))],
        },
      },
      states: {
        IDLE: {},
        HEATING: {},
      },
    },
  },
})).rules(({ S }) => ({
  invariants: {
    ValidTarget: {
      in: S.ONLINE,
      check: ({ memory }) => memory.target > 0,
    },
  },
}));

export const loungeActor = actorRef(RuledRoomMachine, { room: "lounge" });

export const homeHouse = actorRef(HouseMachine, "home");

export const ruledHomeApp = app({
  id: "home-ruled",
  machines: {
    house: HouseMachine,
    rooms: RuledRoomMachine,
  },
});

export const ruledHomeSetup = runtimeSetup({
  app: ruledHomeApp,
  services: Layer.mergeAll(
    ThermostatHttp("https://thermostat.example").pipe(Layer.provide(FetchHttpClient.layer)),
    SensorsHttp("https://sensors.example").pipe(Layer.provide(FetchHttpClient.layer)),
    layerIndexedDb(),
  ),
  scope: "home",
  persistence: { captureMs: 0 },
});

/**
 * Multi-copy Story exercising `RuledSensor` across `t1` and `t2`, going offline to freeze
 * `.resumable()` copies and returning online without tripping turns rules on entry/reset/exit.
 */
export const multiCopyProbesStory = Story.app(ruledHomeSetup, {
  id: "home/ruled-probes-multi-copy",
  fixtures: [ThermostatFake, SensorsFake],
  runRules: [],
})
  .ensure(homeHouse)
  .ensure(loungeActor)
  .send(loungeActor, RuledRoom.E.Connected())
  .send(loungeActor, RuledRoom.E.AddSensor({ id: "t1", kind: "temperature" }))
  .send(loungeActor, RuledRoom.E.AddSensor({ id: "t2", kind: "motion" }))
  .send(loungeActor, RuledRoom.E.PauseAll())
  .checkpoint("paused")
  .send(loungeActor, RuledRoom.E.Disconnected())
  .advance(Duration.seconds(5))
  .checkpoint("offline")
  .send(loungeActor, RuledRoom.E.Connected())
  .send(loungeActor, RuledRoom.E.RemoveSensor({ id: "t1" }))
  .checkpoint("removed");
