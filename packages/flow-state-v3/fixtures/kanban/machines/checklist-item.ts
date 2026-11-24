import { Schema } from "effect";
import { deny, Flow, trait } from "../../../src/index.ts";

/**
 * One item of a card's checklist: its text, whether it needs a sign-off, and whether it is done.
 * Each check marks it done and tells the board's view, so it can tick the box with its animation;
 * an item that needs a sign-off refuses to be checked here.
 */
export const ChecklistItem = trait(
  {
    id: "Kanban/ChecklistItem",
    hostEvents: { Check: {} },
    memory: {
      id: Flow.input(Schema.String),
      text: Flow.input(Schema.String),
      signOff: Flow.input(Schema.Boolean),
      done: Flow.initial(Schema.Boolean, false),
    },
    emits: { Checked: { text: Schema.String } },
  },
  ({ emits }) => ({
    on: {
      Check: {
        guard: [({ memory }) => !memory.signOff || deny("NeedsSignOff")],
        updateMemory: () => ({ done: true }),
        emit: [emits.Checked.from(({ memory }) => ({ text: memory.text }))],
      },
    },
  }),
);
