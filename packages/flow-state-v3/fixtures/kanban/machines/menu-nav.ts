import { Schema } from "effect";
import { Flow, trait } from "../../../src/index.ts";

/**
 * Where a card menu's user is while it is open: the item highlighted, and the item whose action
 * last failed, with why. Each opening starts fresh.
 */
export const MenuNav = trait(
  {
    id: "Kanban/MenuNav",
    hostEvents: {
      Highlight: { item: Schema.String },
      Failed: { item: Schema.String, reason: Schema.String },
    },
    memory: {
      highlighted: Flow.initial(Schema.NullOr(Schema.String), null),
      failed: Flow.initial(
        Schema.NullOr(Schema.Struct({ item: Schema.String, reason: Schema.String })),
        null,
      ),
    },
  },
  () => ({
    on: {
      Highlight: { updateMemory: ({ event }) => ({ highlighted: event.item }) },
      Failed: {
        updateMemory: ({ event }) => ({ failed: { item: event.item, reason: event.reason } }),
      },
    },
  }),
);
