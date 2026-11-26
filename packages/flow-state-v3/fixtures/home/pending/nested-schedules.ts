import { Schedule, Schema } from "effect";
import { Story } from "../../../src/host/testing/index.ts";
import { definition, Flow, machine } from "../../../src/index.ts";

export const makeNestedSchedulesApp = () => {
  const NestedRoom = definition({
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
      Check: { name: Schema.String, output: Schema.Number, attempt: Schema.Number },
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

  const NestedRoomMachine = machine(NestedRoom, ({ S, E }) => ({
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
            send: E.Check.from(({ name, output, attempt }) => ({ name, output, attempt })),
          },
        },
        on: {
          Disconnect: { target: S.DISCONNECTED },
          Heat: { target: S.ACTIVE.HEAT },
          Idle: { target: S.ACTIVE.IDLE },
          Check: {
            guard: [({ state }) => state === "ACTIVE.IDLE"],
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
                send: E.Check.from(({ name, output, attempt }) => ({ name, output, attempt })),
              },
            },
            on: {
              Check: {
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

  const nestedSchedulesStory = Story.machine(NestedRoomMachine, {
    id: "home/nested-schedules",
  })
    .send(NestedRoom.E.Connect())
    .send(NestedRoom.E.Heat())
    .advance("1.6 seconds")
    .checkpoint("afterInnerOnly")
    .advance("1 second")
    .checkpoint("afterBothFired")
    .send(NestedRoom.E.StopInner())
    .advance("2 seconds")
    .checkpoint("afterInnerStoppedOuterStillRunning")
    .send(NestedRoom.E.Disconnect())
    .advance("3 seconds")
    .checkpoint("afterParentExit")
    .send(NestedRoom.E.Connect())
    .send(NestedRoom.E.Heat())
    .advance("600 millis")
    .send(NestedRoom.E.Disconnect())
    .advance("2 seconds")
    .checkpoint("afterParentExitWithArmedInner");

  return { NestedRoom, NestedRoomMachine, nestedSchedulesStory };
};
