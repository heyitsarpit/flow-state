import { Layer, Schema } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import {
  actorRef,
  app,
  definition,
  Flow,
  machine,
  ReadRow,
  runtimeSetup,
} from "../../../src/index.ts";
import { SearchLive } from "../adapters/search.ts";
import { searchApp } from "../app.ts";
import { results } from "../operations/reads.ts";
import { saveSearch } from "../operations/writes.ts";
import { Catalog } from "../server/catalog.ts";
import { SearchFake } from "../server/layer.ts";

export const CachedSearch = definition({
  id: "search/CachedSearch",
  states: ["EMPTY", "OPEN", "UNKEYED"],
  events: {
    Enter: { q: Schema.String },
    Leave: {},
    RefetchNow: {},
    SavePin: { shopper: Schema.String, q: Schema.String },
    GoUnkeyed: {},
  },
  internalEvents: {
    Loaded: { q: Schema.String, total: Schema.Number },
    ReadFailed: {},
    Saved: {},
    SaveUnsure: Flow.uncertain({}),
  },
  memory: {
    q: Flow.initial(Schema.String, "shoe"),
    loadedCount: Flow.initial(Schema.Number, 0),
  },
  operations: ({ E }) => ({
    results: results.outcomes({
      value: E.Loaded.from((r, { key }) => ({ q: key.q, total: r.total })),
      failure: { NoResponse: E.ReadFailed, Defect: E.ReadFailed, Interrupted: E.ReadFailed },
    }),
    savePin: saveSearch.outcomes({
      success: E.Saved,
      failure: {},
      unknown: E.SaveUnsure,
    }),
  }),
});

export const CachedSearchMachine = machine(CachedSearch, ({ S, O }) => ({
  default: S.EMPTY,
  states: {
    EMPTY: {
      on: {
        Enter: {
          target: S.OPEN,
          updateMemory: ({ event }) => ({ q: event.q }),
        },
        RefetchNow: { actions: [O.results.refetch] },
        SavePin: {
          actions: [
            O.savePin.commit(({ event }) => ({ shopper: event.shopper, q: event.q }), {
              optimistic: ({ event }) => [
                results.set({ q: event.q, page: 0 }, { rows: [event.q], total: 1 }),
              ],
            }),
          ],
        },
        GoUnkeyed: { target: S.UNKEYED },
      },
    },
    OPEN: {
      activities: [O.results.subscribe(({ memory }) => ({ q: memory.q, page: 0 }))],
      on: {
        Enter: { updateMemory: ({ event }) => ({ q: event.q }) },
        Leave: { target: S.EMPTY },
        RefetchNow: { actions: [O.results.refetch] },
      },
    },
    UNKEYED: {
      activities: [
        O.results.subscribe(({ memory }) => ({ q: memory.q, page: 0 }), {
          when: () => false,
        }),
      ],
    },
  },
}));

export const cachedSearchActor = actorRef(CachedSearchMachine, "search-cache");

export const cachedSearchApp = app({
  id: "search",
  machines: {
    ...searchApp.machines,
    cached: CachedSearchMachine,
  },
});

const cachedSearchSetup = runtimeSetup({
  app: cachedSearchApp,
  services: Layer.merge(SearchLive("https://search.example"), layerIndexedDb()),
  scope: "search",
  persistence: { captureMs: 0 },
});

const searchStory = (id: string) =>
  Story.app(cachedSearchSetup, { id, fixtures: [SearchFake], runRules }).ensure(cachedSearchActor);

export const multiKeyReadsStory = searchStory("search/multi-key-rows")
  .send(cachedSearchActor, CachedSearch.E.Enter({ q: "shoe" }))
  .send(cachedSearchActor, CachedSearch.E.Enter({ q: "boot" }))
  .checkpoint("withBothKeys");

export const droppedRefetchStory = searchStory("search/dropped-refetch")
  .send(cachedSearchActor, CachedSearch.E.RefetchNow())
  .checkpoint("afterDroppedRefetch");

export const setEmptyEntryStory = searchStory("search/set-empty-entry")
  .world(Catalog.save.hold())
  .send(cachedSearchActor, CachedSearch.E.SavePin({ shopper: "ada", q: "boots" }))
  .checkpoint("optimisticEmptySet")
  .world(Catalog.save.release())
  .checkpoint("settledAfterSet");

export const isReadyRow = (row: ReadRow) => ReadRow.$is("Ready")(row);
