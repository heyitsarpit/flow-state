import { Schema } from "effect";
import { Flow, trait } from "../../../src/index.ts";

/**
 * The board's filter bar: the text cards are filtered by.
 */
export const FilterBar = trait(
  {
    id: "Kanban/FilterBar",
    hostEvents: { Filter: { text: Schema.String } },
    memory: { text: Flow.initial(Schema.String, "") },
  },
  () => ({ on: { Filter: { updateMemory: ({ event }) => ({ text: event.text }) } } }),
);
