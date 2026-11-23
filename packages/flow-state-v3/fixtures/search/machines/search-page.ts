import { Schema } from "effect";
import { definition, deny, Flow, machine } from "../../../src/index.ts";
import { results } from "../operations/reads.ts";
import { Filters } from "./filters.ts";

/**
 * The results page: the query and page shown, its rows and total as last read, and a notice.
 */
export const SearchPage = definition({
  id: "Search/SearchPage",
  states: ["EMPTY", "RESULTS"],
  events: {
    Search: { q: Schema.String },
    Page: { page: Schema.Int },
    Refresh: {},
    ClearResults: {},
    Close: {},
    ToggleFacet: { facet: Schema.String },
  },
  internalEvents: {
    Shown: { rows: Schema.Array(Schema.String), total: Schema.Number },
    Failed: {},
  },
  memory: {
    q: Flow.initial(Schema.String, ""),
    page: Flow.initial(Schema.Int, 0),
    rows: Flow.initial(Schema.Array(Schema.String), []),
    total: Flow.initial(Schema.Number, 0),
    notice: Flow.initial(Schema.String, ""),
  },
  operations: ({ E }) => ({
    results: results.outcomes({
      value: E.Shown.from((v) => ({ rows: v.rows, total: v.total })),
      failure: { NoResponse: E.Failed, Defect: E.Failed, Interrupted: E.Failed },
    }),
  }),
  traits: { filters: Filters.resetOn(Schema.String) },
});

/**
 * A query, once it has text, shows its first page; the shown page is placed while the page is
 * open, so it is read when missing or stale and kept while shown. Refresh reads it again now;
 * clearing drops what was read; closing leaves it. Its filters belong to the query: a new query
 * starts them empty, and a change of facets goes back to the first page.
 */
export const SearchPageMachine = machine(SearchPage, ({ S, E, O }) => ({
  default: S.EMPTY,
  traits: {
    filters: {
      resetOn: ({ memory }) => memory.q,
      callbacks: { onChanged: { updateMemory: () => ({ page: 0 }) } },
    },
  },
  on: {
    ToggleFacet: { raise: [E.filters.Toggle.from(({ event }) => ({ facet: event.facet }))] },
    Search: {
      target: S.RESULTS,
      guard: [({ event }) => event.q.trim() !== "" || deny("EmptyQuery")],
      updateMemory: ({ event }) => ({ q: event.q.trim(), page: 0, notice: "" }),
    },
  },
  states: {
    EMPTY: {},
    RESULTS: {
      activities: [O.results.subscribe(({ memory }) => ({ q: memory.q, page: memory.page }))],
      on: {
        Page: { updateMemory: ({ event }) => ({ page: event.page }) },
        Shown: { updateMemory: ({ event }) => ({ rows: event.rows, total: event.total }) },
        Failed: { updateMemory: () => ({ notice: "results unavailable" }) },
        Refresh: { actions: [O.results.refetch] },
        ClearResults: { actions: [O.results.clear(({ memory }) => ({ q: memory.q }))] },
        Close: { target: S.EMPTY, updateMemory: () => ({ rows: [], total: 0 }) },
      },
    },
  },
}));
