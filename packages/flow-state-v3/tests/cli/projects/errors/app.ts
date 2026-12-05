import { Schema } from "effect";
import { app, definition, machine } from "../../../../src/index.ts";
import { loose } from "../../../../src/test/loose.ts";

// Four machines with findings, as an untyped caller writes them: a body with an unknown key and
// a state it does not declare, a prop with no default, a fixed negative delay, and a schedule
// placed without the key and the restart its declaration names: two findings at one path.

const Lamp = definition({ id: "Errors/Lamp", states: ["OFF", "ON"], events: { Flip: {} } });

export const LampMachine = machine(Lamp, ({ S }) =>
  loose({
    default: S.OFF,
    colour: "red",
    on: { Flip: { target: S.ON } },
    states: { DIM: {} },
  }),
);

const Fan = definition({
  id: "Errors/Fan",
  states: ["STILL"],
  events: {},
  props: { speed: Schema.Number },
});

export const FanMachine = machine(Fan, ({ S }) => ({ default: S.STILL }));

const Clock = definition({
  id: "Errors/Clock",
  states: ["TICKING"],
  events: { Tick: {} },
  schedules: { tick: {} },
});

export const ClockMachine = machine(Clock, ({ S, E }) =>
  loose({
    default: S.TICKING,
    on: { Tick: {} },
    states: { TICKING: { schedules: { tick: { schedule: -1, send: E.Tick } } } },
  }),
);

const Pump = definition({
  id: "Errors/Pump",
  states: ["RUNNING"],
  events: { Pumped: {} },
  schedules: { pump: { key: { id: Schema.String }, restartOn: Schema.Number } },
});

export const PumpMachine = machine(Pump, ({ S, E }) =>
  loose({
    default: S.RUNNING,
    on: { Pumped: {} },
    states: { RUNNING: { schedules: { pump: { schedule: "1 minute", send: E.Pumped } } } },
  }),
);

export const errors = app({
  id: "errors",
  machines: { lamp: LampMachine, fan: FanMachine, clock: ClockMachine, pump: PumpMachine },
});
