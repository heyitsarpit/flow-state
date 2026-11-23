import { Schema } from "effect";
import { deny, Flow, trait } from "../../../src/index.ts";

/**
 * One item of a card's checklist: its text, whether it needs a sign-off, and whether it is done.
 * Checking it marks it done; an item that needs a sign-off refuses to be checked here.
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
  },
  () => ({
    on: {
      Check: {
        guard: [({ memory }) => !memory.signOff || deny("NeedsSignOff")],
        updateMemory: () => ({ done: true }),
      },
    },
  }),
);
