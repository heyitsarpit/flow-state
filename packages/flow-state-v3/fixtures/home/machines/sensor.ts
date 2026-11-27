import { Duration, Schema } from "effect";
import { deny, Flow, trait } from "../../../src/index.ts";
import { readings } from "../operations/reads.ts";

/**
 * One of a room's sensors, placed once per sensor the room lists: its kind, whether the house's
 * vacation holds it, its last reading of the room and how many it heard, how often it was
 * calibrated, how many reads came back with nothing, and its faults. A live sensor keeps its
 * room's reading shown while it is not paused. The house's mode reaches a probe only while its
 * room is online; a calibration asks for the reading again through its own lookup. A fault
 * reported for it is counted and handed to the room, which drops it; one reported flaky is counted
 * and kept. A faulty sensor is checked again a minute per fault later.
 */
export const Sensor = trait(
  {
    id: "Home/Sensor",
    hostEvents: {
      Pause: {},
      Resume: {},
      Calibrate: {},
      Fault: { ids: Schema.Array(Schema.String) },
      Flaky: { ids: Schema.Array(Schema.String) },
    },
    internalEvents: { Read: { celsius: Schema.Number }, Unread: {}, Recheck: {} },
    callbacks: { onFailed: Flow.callback({ id: Schema.String }) },
    memory: {
      id: Flow.input(Schema.String),
      room: Flow.input(Schema.String),
      kind: Flow.input(Schema.Literals(["temperature", "motion"])),
      paused: Flow.initial(Schema.Boolean, false),
      celsius: Flow.initial(Schema.NullOr(Schema.Number), null),
      reads: Flow.initial(Schema.Number, 0),
      calibrations: Flow.initial(Schema.Number, 0),
      misses: Flow.initial(Schema.Number, 0),
      faults: Flow.initial(Schema.Number, 0),
    },
    operations: ({ E }) => ({
      readings: readings.outcomes({
        value: E.Read.from((v) => ({ celsius: v.celsius })),
        failure: { NoResponse: E.Unread, Defect: E.Unread, Interrupted: E.Unread },
      }),
      probe: readings.outcomes({
        success: E.Read.from((v) => ({ celsius: v.celsius })),
        failure: { NoResponse: E.Unread, Defect: E.Unread, Interrupted: E.Unread },
      }),
    }),
    schedules: { recheck: { pausedBy: ["Healthy"] } },
  },
  ({ E, O, callbacks }) => ({
    activities: [
      O.readings.subscribe(({ memory }) => ({ room: memory.room }), {
        when: ({ memory }) => !memory.paused,
      }),
    ],
    schedules: {
      recheck: {
        schedule: ({ memory }) => Duration.minutes(memory.faults),
        send: E.Recheck,
        armOn: [E.Fault, E.Flaky],
        paused: { Healthy: ({ memory }) => memory.faults === 0 },
      },
    },
    on: {
      Pause: { updateMemory: () => ({ paused: true }) },
      Resume: { updateMemory: () => ({ paused: false }) },
      Calibrate: {
        updateMemory: ({ memory }) => ({ calibrations: memory.calibrations + 1 }),
        actions: [O.probe.lookup(({ memory }) => ({ room: memory.room }))],
      },
      Read: {
        updateMemory: ({ event, memory }) => ({ celsius: event.celsius, reads: memory.reads + 1 }),
      },
      Unread: { updateMemory: ({ memory }) => ({ celsius: null, misses: memory.misses + 1 }) },
      Fault: [
        {
          guard: [({ event, memory }) => event.ids.includes(memory.id) || deny("OtherSensor")],
          updateMemory: ({ memory }) => ({ faults: memory.faults + 1 }),
          notify: [callbacks.onFailed.from(({ memory }) => ({ id: memory.id }))],
        },
        {},
      ],
      Flaky: [
        {
          guard: [({ event, memory }) => event.ids.includes(memory.id) || deny("OtherSensor")],
          updateMemory: ({ memory }) => ({ faults: memory.faults + 1 }),
        },
        {},
      ],
      Recheck: {},
    },
  }),
).rules(({ E, turn }) => ({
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
