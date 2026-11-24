import { app, definition, machine } from "../../../../src/index.ts";
import { loose } from "../../../../src/test/loose.ts";

// Two findings the source adapter locates differently: a key written in the body, whose line it
// can read along the definition path, and a key a helper computes, which it cannot.

const Lamp = definition({ id: "Located/Lamp", states: ["OFF", "ON"], events: { Flip: {} } });

export const LampMachine = machine(Lamp, ({ S }) =>
  loose({
    default: S.OFF,
    on: { Flip: { target: S.ON } },
    colour: "red",
  }),
);

const Dim = definition({ id: "Located/Dim", states: ["LOW"], events: {} });

const computed = (name: string) => ({ [`${name}our`]: "blue" });

export const DimMachine = machine(Dim, ({ S }) => loose({ default: S.LOW, ...computed("col") }));

export const located = app({ id: "located", machines: { lamp: LampMachine, dim: DimMachine } });
