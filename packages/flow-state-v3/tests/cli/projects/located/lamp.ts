import { app, definition, machine } from "../../../../src/index.ts";
import { loose } from "../../../../src/test/loose.ts";

// Findings the source adapter locates differently: a key written in a body, `colour: "red"`, whose
// line it reads along the definition path, and a key a helper computes, which it cannot.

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

const Shade = definition({ id: "Located/Shade", states: ["UP"], events: {} });

// The same key in a later machine's body: its own line, not the first `colour` in the file.
export const ShadeMachine = machine(Shade, ({ S }) =>
  loose({
    default: S.UP,
    colour: "grey",
  }),
);

export const located = app({
  id: "located",
  machines: { lamp: LampMachine, dim: DimMachine, shade: ShadeMachine },
});
