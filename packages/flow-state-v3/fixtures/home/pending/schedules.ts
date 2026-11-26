// @effect-diagnostics unstableApiUsage:off -- production adapters use HttpClient, matching home app setup
import { Layer, Option, Schedule, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Story } from "../../../src/host/testing/index.ts";
import {
  actorRef,
  app,
  definition,
  Flow,
  machine,
  runtimeSetup,
  trait,
} from "../../../src/index.ts";
import { SensorsHttp } from "../adapters/sensors.ts";
import { ThermostatHttp } from "../adapters/thermostat.ts";
import { homeGrownApp } from "../app.ts";
import { setTarget } from "../operations/writes.ts";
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
      beatsWhilePending: Flow.initial(Schema.Number, 0),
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
        updateMemory: ({ memory, event, operations }) => {
          const row = O.setTarget.get(operations, { room: memory.room });
          const pending = Option.isSome(row) && row.value.pending;

          return {
            beats: memory.beats + 1,
            beatsWhilePending: pending ? memory.beatsWhilePending + 1 : memory.beatsWhilePending,
            lastFiredAt: event.firedAt,
          };
        },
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

export const homeScheduleApp = app({
  id: "home",
  machines: {
    ...homeGrownApp.machines,
    unitHost: HostWithUnitMachine,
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
