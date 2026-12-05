import { app, definition, machine } from "../../../../src/index.ts";
import { loose } from "../../../../src/test/loose.ts";

// An app with findings of its own beside a machine's: one machine under two keys, two machines
// with one id, and a body naming a state its definition lacks. `app()` returns a value as
// `machine()` does, so the module loads and `flow check` lists all three.

const Bell = definition({ id: "Twice/Bell", states: ["QUIET"], events: { Ring: {} } });

export const BellMachine = machine(Bell, ({ S }) => ({ default: S.QUIET }));

const Chime = definition({ id: "Twice/Bell", states: ["QUIET"], events: {} });

export const ChimeMachine = machine(Chime, ({ S }) => ({ default: S.QUIET }));

const Lamp = definition({ id: "Twice/Lamp", states: ["OFF"], events: {} });

export const LampMachine = machine(Lamp, ({ S }) => loose({ default: S.OFF, states: { DIM: {} } }));

/**
 * The twice project's app.
 */
export const twice = app({
  id: "twice",
  machines: { bell: BellMachine, again: BellMachine, chime: ChimeMachine, lamp: LampMachine },
});
