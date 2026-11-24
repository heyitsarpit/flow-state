import { Schema } from "effect";
import { definition, Flow, machine } from "../../../src/index.ts";

/**
 * The member's display preferences on this device: how long a toast shows, in milliseconds, and
 * how many toasts show at once.
 */
export const Preferences = definition({
  id: "Kanban/Preferences",
  persist: true,
  states: ["READY"],
  events: { SetToasts: { showFor: Schema.Number, visible: Schema.Number } },
  memory: {
    toastMs: Flow.initial(Schema.Number, 5000),
    visibleToasts: Flow.initial(Schema.Number, 3),
  },
});

/**
 * The preferences: the member sets how long toasts show and how many show at once.
 */
export const PreferencesMachine = machine(Preferences, ({ S }) => ({
  default: S.READY,
  on: {
    SetToasts: {
      updateMemory: ({ event }) => ({ toastMs: event.showFor, visibleToasts: event.visible }),
    },
  },
}));
