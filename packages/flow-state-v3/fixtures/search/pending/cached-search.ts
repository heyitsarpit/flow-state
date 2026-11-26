import { Layer, Schema } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Story } from "../../../src/host/testing/index.ts";
import {
  actorRef,
  app,
  definition,
  Flow,
  machine,
  runtimeSetup,
  trait,
} from "../../../src/index.ts";
import { SearchLive } from "../adapters/search.ts";
import { results } from "../operations/reads.ts";
import { saveSearch } from "../operations/writes.ts";
import { Catalog } from "../server/catalog.ts";
import { SearchFake } from "../server/layer.ts";

export const AltSearch = trait(
  {
    id: "search/AltSearch",
    internalEvents: {
      Loaded: { q: Schema.String, total: Schema.Number },
      ReadFailed: {},
    },
    memory: { altQ: Flow.initial(Schema.String, "sock") },
    operations: ({ E }) => ({
      results: results.outcomes({
        value: E.Loaded.from((r, { key }) => ({ q: key.q, total: r.total })),
        failure: { Defect: E.ReadFailed, Interrupted: E.ReadFailed },
      }),
    }),
  },
  ({ O }) => ({
    activities: [O.results.subscribe(({ memory }) => ({ q: memory.altQ, page: 0 }))],
  }),
);

export const CachedSearch = definition({
  id: "search/CachedSearch",
  states: ["EMPTY", { OPEN: Flow.state(["VIEW"], { traits: { alt: AltSearch } }) }, "UNKEYED"],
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
      failure: { Defect: E.ReadFailed, Interrupted: E.ReadFailed },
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
      default: S.OPEN.VIEW,
      traits: { alt: {} },
      activities: [O.results.subscribe(({ memory }) => ({ q: memory.q, page: 0 }))],
      on: {
        Enter: { updateMemory: ({ event }) => ({ q: event.q }) },
        Leave: { target: S.EMPTY },
        RefetchNow: { actions: [O.results.refetch] },
      },
      states: { VIEW: {} },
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

const searchSetup = runtimeSetup({
  app: app({ id: "search", machines: { CachedSearch: CachedSearchMachine } }),
  services: Layer.merge(SearchLive("https://search.example"), layerIndexedDb()),
  scope: "search",
  persistence: { captureMs: 0 },
});

const searchStory = (id: string) =>
  Story.app(searchSetup, { id, fixtures: [SearchFake] }).ensure(cachedSearchActor);

export const multiKeyReadsStory = searchStory("search/multi-key-rows")
  .send(cachedSearchActor, CachedSearch.E.Enter({ q: "shoe" }))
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
