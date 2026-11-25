import { Schema } from "effect";
import { actorRef, app, definition, Flow, machine } from "../../../../src/index.ts";

// A note pad that keeps the text a user pastes, as written: pasted text can hold a right-to-left
// override, a line or paragraph separator, a C1 control and a terminal escape, and every one of
// them reaches the pad's memory and its event's payload.

export const Pad = definition({
  id: "Forged/Pad",
  states: ["EMPTY", "WRITTEN"],
  events: { Write: { text: Schema.String } },
  memory: { text: Flow.initial(Schema.String, "") },
});

export const PadMachine = machine(Pad, ({ S }) => ({
  default: S.EMPTY,
  on: { Write: { target: S.WRITTEN, updateMemory: ({ event }) => ({ text: event.text }) } },
}));

/**
 * The one pad the Story writes on.
 */
export const pad = actorRef(PadMachine, "pad");

/**
 * The forged project's app.
 */
export const forged = app({ id: "forged", machines: { pad: PadMachine } });
