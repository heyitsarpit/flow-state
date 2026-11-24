import { Schema } from "effect";
import { deny, Flow, trait } from "../../../src/index.ts";

/**
 * One toast the toaster shows, placed once per toast: why its undo last failed, if it did. What
 * a toast knows goes with it when it closes, so a toast shown again under the same id starts
 * clean. Asked to close with the others, it tells the toaster which toast it is.
 */
export const Toast = trait(
  {
    id: "Kanban/Toast",
    hostEvents: {
      UndoFailed: { id: Schema.String, reason: Schema.String },
      UndoDone: { id: Schema.String },
      Close: {},
    },
    callbacks: { onClosed: Flow.callback({ id: Schema.String }) },
    memory: {
      id: Flow.input(Schema.String),
      failed: Flow.initial(Schema.NullOr(Schema.String), null),
    },
  },
  ({ callbacks }) => ({
    on: {
      UndoFailed: [
        {
          guard: [({ event, memory }) => event.id === memory.id || deny("OtherToast")],
          updateMemory: ({ event }) => ({ failed: event.reason }),
        },
        {},
      ],
      UndoDone: [
        {
          guard: [({ event, memory }) => event.id === memory.id || deny("OtherToast")],
          updateMemory: () => ({ failed: null }),
        },
        {},
      ],
      Close: { notify: [callbacks.onClosed.from(({ memory }) => ({ id: memory.id }))] },
    },
  }),
);
