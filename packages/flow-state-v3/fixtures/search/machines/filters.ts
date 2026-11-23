import { Schema } from "effect";
import { Flow, trait } from "../../../src/index.ts";

/**
 * The results page's filters: the facets chosen for the current query. Choosing or dropping a
 * facet tells the page, which goes back to its first page.
 */
export const Filters = trait(
  {
    id: "Search/Filters",
    hostEvents: { Toggle: { facet: Schema.String } },
    callbacks: { onChanged: Flow.callback({ count: Schema.Number }) },
    memory: { chosen: Flow.initial(Schema.Array(Schema.String), []) },
  },
  ({ callbacks }) => ({
    on: {
      Toggle: {
        updateMemory: ({ event, memory }) => ({
          chosen: memory.chosen.includes(event.facet)
            ? memory.chosen.filter((f) => f !== event.facet)
            : [...memory.chosen, event.facet],
        }),
        notify: [callbacks.onChanged.from(({ memory }) => ({ count: memory.chosen.length }))],
      },
    },
  }),
);
