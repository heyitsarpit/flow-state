import { Schema } from "effect";
import { definition, deny, Flow, machine } from "../../../src/index.ts";

/**
 * How long a toast shows, in milliseconds, and how many show at once, until the member says.
 */
export const TOASTS_AS_THEY_START = { showFor: 5000, visible: 3 } as const;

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
    toastMs: Flow.initial(Schema.Number, TOASTS_AS_THEY_START.showFor),
    visibleToasts: Flow.initial(Schema.Number, TOASTS_AS_THEY_START.visible),
  },
});

/**
 * The preferences: the member sets how long toasts show and how many show at once, at least one
 * and never a negative length.
 */
export const PreferencesMachine = machine(Preferences, ({ S }) => ({
  default: S.READY,
  on: {
    SetToasts: {
      guard: [
        ({ event }) => event.visible >= 1 || deny("NoneVisible"),
        ({ event }) => event.showFor >= 0 || deny("NegativeLength"),
      ],
      updateMemory: ({ event }) => ({ toastMs: event.showFor, visibleToasts: event.visible }),
    },
  },
}));
