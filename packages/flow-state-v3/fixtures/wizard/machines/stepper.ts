import { Schema } from "effect";
import { Flow, trait } from "../../../src/index.ts";

/**
 * A number stepper, as a screen shows one beside a count: one more, one fewer, never below none.
 */
export const Stepper = trait(
  {
    id: "Wizard/Stepper",
    hostEvents: { More: {}, Fewer: {} },
    memory: { count: Flow.initial(Schema.Number, 0) },
  },
  () => ({
    on: {
      More: { updateMemory: ({ memory }) => ({ count: memory.count + 1 }) },
      Fewer: { updateMemory: ({ memory }) => ({ count: Math.max(0, memory.count - 1) }) },
    },
  }),
);
