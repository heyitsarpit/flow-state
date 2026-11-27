// @effect-diagnostics unstableApiUsage:off -- production adapters use HttpClient, matching home app setup
import { Effect, Layer, Option, Schedule, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import {
  actorRef,
  app,
  definition,
  deny,
  Flow,
  machine,
  Outcome,
  runtimeSetup,
  trait,
  transaction,
} from "../../../src/index.ts";
import { SensorsHttp } from "../adapters/sensors.ts";
import { ThermostatHttp } from "../adapters/thermostat.ts";
import { homeGrownApp } from "../app.ts";
import { setTarget } from "../operations/writes.ts";
import { ThermostatApi } from "../services.ts";
import { SensorsFake, ThermostatFake } from "../server/layer.ts";
import { Thermostat } from "../server/thermostat.ts";

export const HeaterUnit = trait(
  {
    id: "home/HeaterUnit",
    hostEvents: {
      Pause: {},
      Resume: {},
      ArmBeat: {},
      SetTarget: { room: Schema.String, celsius: Schema.Number },
    },
    internalEvents: {
      TargetSet: {},
      TargetFailed: {},
      TargetUnsure: Flow.uncertain({}),
      Heartbeat: { firedAt: Schema.Number },
    },
    operations: ({ E }) => ({
      setTarget: setTarget.outcomes({
        success: E.TargetSet,
        failure: { Offline: E.TargetFailed },
        unknown: E.TargetUnsure,
      }),
    }),
    schedules: { beat: { pausedBy: ["pending"] } },
    memory: {
      room: Flow.initial(Schema.String, "kitchen"),
      beats: Flow.initial(Schema.Number, 0),
      lastFiredAt: Flow.initial(Schema.Number, 0),
    },
  },
  ({ E, O }) => ({
    schedules: {
      beat: {
        schedule: Schedule.spaced("1 second"),
        armOn: [E.ArmBeat],
        disarmOn: [E.Pause],
        paused: {
          pending: ({ memory, operations }) => {
            const row = O.setTarget.get(operations, { room: memory.room });

            return Option.isSome(row) && row.value.pending;
          },
        },
        send: E.Heartbeat.from(({ firedAt }) => ({ firedAt })),
      },
    },
    on: {
      SetTarget: {
        actions: [
          O.setTarget.commit(({ event }) => ({ room: event.room, celsius: event.celsius })),
        ],
      },
      Heartbeat: {
        updateMemory: ({ memory, event }) => ({
          beats: memory.beats + 1,
          lastFiredAt: event.firedAt,
        }),
      },
    },
  }),
);

export const HostWithUnit = definition({
  id: "home/HostWithUnit",
  states: [{ ONLINE: Flow.state(["IDLE"], { traits: { unit: HeaterUnit } }) }],
  events: {
    SetTarget: { room: Schema.String, celsius: Schema.Number },
    ArmBeat: {},
  },
  memory: { room: Flow.initial(Schema.String, "kitchen") },
});

export const HostWithUnitMachine = machine(HostWithUnit, ({ S, E }) => ({
  default: S.ONLINE,
  states: {
    ONLINE: {
      default: S.ONLINE.IDLE,
      traits: { unit: {} },
      on: {
        ArmBeat: { raise: [E.unit.ArmBeat] },
        SetTarget: { raise: [E.unit.SetTarget.from(({ event }) => event)] },
      },
      states: { IDLE: {} },
    },
  },
}));

export const kitchenUnit = actorRef(HostWithUnitMachine, "kitchen");

const saveRoom = transaction({
  id: "home/saveRoom",
  input: {},
  key: [],
  concurrency: "reject",
  services: [ThermostatApi],
  commit: (_input, { attempt }) =>
    ThermostatApi.use((api) =>
      api.setTarget({ room: "ping", celsius: 20 }, { idempotencyKey: attempt.id }),
    ).pipe(Effect.catchTag("NoResponse", (e) => Outcome.unknown(e))),
});

export const CopyUnit = trait(
  {
    id: "home/CopyUnit",
    hostEvents: {
      Save: { room: Schema.String },
    },
    internalEvents: {
      Saved: {},
      SaveFailed: {},
      SaveUnsure: Flow.uncertain({}),
      Heartbeat: { firedAt: Schema.Number },
    },
    operations: ({ E }) => ({
      save: saveRoom.outcomes({
        success: E.Saved,
        failure: { Offline: E.SaveFailed },
        unknown: E.SaveUnsure,
      }),
    }),
    schedules: { beat: { pausedBy: ["saving"] } },
    memory: {
      room: Flow.input(Schema.String),
      beats: Flow.initial(Schema.Number, 0),
    },
  },
  ({ E, O }) => ({
    schedules: {
      beat: {
        schedule: Schedule.spaced("1 second"),
        paused: {
          saving: ({ operations }) => {
            const row = O.save.get(operations);

            return Option.isSome(row) && row.value.pending;
          },
        },
        send: E.Heartbeat.from(({ firedAt }) => ({ firedAt })),
      },
    },
    on: {
      Save: [
        {
          guard: ({ memory, event }) => (memory.room === event.room ? true : deny("otherRoom")),
          actions: [O.save.commit(() => ({}))],
        },
        {},
      ],
      Heartbeat: {
        updateMemory: ({ memory }) => ({ beats: memory.beats + 1 }),
      },
    },
  }),
);

export const HostWithUnits = definition({
  id: "home/HostWithUnits",
  states: [
    {
      ONLINE: Flow.state(["IDLE"], {
        traits: { units: CopyUnit.each({ of: "rooms", by: "id", max: 4 }) },
      }),
    },
  ],
  events: {
    Save: { room: Schema.String },
  },
  memory: {
    rooms: Flow.initial(Schema.Array(Schema.Struct({ id: Schema.String })), [
      { id: "kitchen" },
      { id: "study" },
    ]),
  },
});

export const HostWithUnitsMachine = machine(HostWithUnits, ({ S, E }) => ({
  default: S.ONLINE,
  states: {
    ONLINE: {
      default: S.ONLINE.IDLE,
      traits: {
        units: { input: ({ item }) => ({ room: item.id }) },
      },
      on: {
        Save: { raise: [E.units.Save.from(({ event }) => event)] },
      },
      states: { IDLE: {} },
    },
  },
}));

export const unitsHost = actorRef(HostWithUnitsMachine, "rooms");

export const homeScheduleApp = app({
  id: "home",
  machines: {
    ...homeGrownApp.machines,
    unitHost: HostWithUnitMachine,
    unitsHost: HostWithUnitsMachine,
  },
});

const unitSetup = runtimeSetup({
  app: homeScheduleApp,
  services: Layer.mergeAll(
    ThermostatHttp("https://thermostat.example").pipe(Layer.provide(FetchHttpClient.layer)),
    SensorsHttp("https://sensors.example").pipe(Layer.provide(FetchHttpClient.layer)),
    layerIndexedDb(),
  ),
  scope: "home",
  persistence: { captureMs: 0 },
});

export const instanceRecheckedStory = Story.app(unitSetup, {
  id: "home/instance-rechecked",
  fixtures: [ThermostatFake, SensorsFake],
  runRules,
})
  .ensure(kitchenUnit)
  .world(Thermostat.setTarget.hold())
  .send(kitchenUnit, HostWithUnit.E.SetTarget({ room: "kitchen", celsius: 22 }))
  .send(kitchenUnit, HostWithUnit.E.ArmBeat())
  .advance("3 seconds")
  .checkpoint("pausedWhilePending")
  .world(Thermostat.setTarget.release())
  .advance("1.5 seconds")
  .checkpoint("resumedAfterSettle");

export const eachCopiesNoLeakStory = Story.app(unitSetup, {
  id: "home/each-copies-no-leak",
  fixtures: [ThermostatFake, SensorsFake],
  runRules,
})
  .ensure(unitsHost)
  .world(Thermostat.setTarget.hold())
  .send(unitsHost, HostWithUnits.E.Save({ room: "kitchen" }))
  .advance("2.5 seconds")
  .checkpoint("whileKitchenPending")
  .world(Thermostat.setTarget.release())
  .advance("1.5 seconds")
  .checkpoint("afterKitchenSettled");
