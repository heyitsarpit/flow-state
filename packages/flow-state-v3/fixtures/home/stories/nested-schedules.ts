// @effect-diagnostics unstableApiUsage:off -- production adapters use HttpClient, matching home app setup
import { Layer, Predicate, Schedule, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../../../src/index.ts";
import { SensorsHttp } from "../adapters/sensors.ts";
import { ThermostatHttp } from "../adapters/thermostat.ts";
import { homeGrownApp } from "../app.ts";
import { SensorsFake, ThermostatFake } from "../server/layer.ts";

export const NestedRoom = definition({
  id: "home/NestedRoom",
  states: ["DISCONNECTED", { ACTIVE: ["IDLE", "HEAT"] }],
  events: {
    Connect: {},
    Disconnect: {},
    Heat: {},
    Idle: {},
    StopInner: {},
  },
  internalEvents: {
    OuterCheck: { name: Schema.String, output: Schema.Number, attempt: Schema.Number },
    InnerCheck: { name: Schema.String, output: Schema.Number, attempt: Schema.Number },
  },
  memory: {
    outerFires: Flow.initial(Schema.Number, 0),
    innerFires: Flow.initial(Schema.Number, 0),
    lastOuterName: Flow.initial(Schema.String, "none"),
    lastInnerName: Flow.initial(Schema.String, "none"),
    lastOuterOutput: Flow.initial(Schema.Number, -1),
    lastInnerOutput: Flow.initial(Schema.Number, -1),
  },
  schedules: {
    check: {},
  },
});

export const NestedRoomMachine = machine(NestedRoom, ({ S, E }) => ({
  default: S.DISCONNECTED,
  states: {
    DISCONNECTED: {
      on: { Connect: { target: S.ACTIVE } },
    },
    ACTIVE: {
      default: S.ACTIVE.IDLE,
      schedules: {
        check: {
          schedule: Schedule.spaced("2 seconds"),
          send: E.OuterCheck.from(({ name, output, attempt }) => ({
            name,
            output: Predicate.isNumber(output) ? output : -1,
            attempt,
          })),
        },
      },
      on: {
        Disconnect: { target: S.DISCONNECTED },
        Heat: { target: S.ACTIVE.HEAT },
        Idle: { target: S.ACTIVE.IDLE },
        OuterCheck: {
          updateMemory: ({ memory, event }) => ({
            outerFires: memory.outerFires + 1,
            lastOuterName: event.name,
            lastOuterOutput: event.output,
          }),
        },
      },
      states: {
        IDLE: {},
        HEAT: {
          schedules: {
            check: {
              schedule: Schedule.spaced("500 millis"),
              disarmOn: [E.StopInner],
              send: E.InnerCheck.from(({ name, output, attempt }) => ({
                name,
                output: Predicate.isNumber(output) ? output : -1,
                attempt,
              })),
            },
          },
          on: {
            InnerCheck: {
              updateMemory: ({ memory, event }) => ({
                innerFires: memory.innerFires + 1,
                lastInnerName: event.name,
                lastInnerOutput: event.output,
              }),
            },
          },
        },
      },
    },
  },
}));

export const nestedRoom = actorRef(NestedRoomMachine, "nested-room");

export const homeNestedApp = app({
  id: "home",
  machines: {
    ...homeGrownApp.machines,
    nestedRoom: NestedRoomMachine,
  },
});

const nestedSetup = runtimeSetup({
  app: homeNestedApp,
  services: Layer.mergeAll(
    ThermostatHttp("https://thermostat.example").pipe(Layer.provide(FetchHttpClient.layer)),
    SensorsHttp("https://sensors.example").pipe(Layer.provide(FetchHttpClient.layer)),
    layerIndexedDb(),
  ),
  scope: "home",
  persistence: { captureMs: 0 },
});

export const nestedSchedulesStory = Story.app(nestedSetup, {
  id: "home/nested-schedules",
  fixtures: [ThermostatFake, SensorsFake],
  runRules,
})
  .ensure(nestedRoom)
  .send(nestedRoom, NestedRoom.E.Connect())
  .send(nestedRoom, NestedRoom.E.Heat())
  .advance("1.6 seconds")
  .checkpoint("afterInnerOnly")
  .advance("1 second")
  .checkpoint("afterBothFired")
  .send(nestedRoom, NestedRoom.E.StopInner())
  .advance("2 seconds")
  .checkpoint("afterInnerStoppedOuterStillRunning")
  .send(nestedRoom, NestedRoom.E.Disconnect())
  .advance("3 seconds")
  .checkpoint("afterParentExit")
  .send(nestedRoom, NestedRoom.E.Connect())
  .send(nestedRoom, NestedRoom.E.Heat())
  .advance("600 millis")
  .send(nestedRoom, NestedRoom.E.Disconnect())
  .advance("2 seconds")
  .checkpoint("afterParentExitWithArmedInner");
