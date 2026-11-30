// Reloads, hydration and tabs

// Prose: TBD

import assert from "node:assert/strict";
import { Context, Effect, Layer, Schema } from "effect";
import { actorRef, app, definition, Flow, machine, resource, runtimeSetup } from "flow-state";
import { layerMemory } from "flow-state/persistence";
import { Fake, Story, Tab } from "flow-state/testing";

// Prose: TBD

// Example: a saved machine in a persisted setup
export const Cart = definition({
  id: "Docs/TestCart",
  persist: true,
  states: ["OPEN"],
  events: { Add: { sku: Schema.String } },
  memory: { skus: Flow.initial(Schema.Array(Schema.String), []) },
});

export const CartMachine = machine(Cart, ({ S }) => ({
  default: S.OPEN,
  states: {
    OPEN: {
      on: { Add: { updateMemory: ({ memory, event }) => ({ skus: [...memory.skus, event.sku] }) } },
    },
  },
}));

export const cart = actorRef(CartMachine, "cart");

export const shopApp = app({ id: "shop", machines: { cart: CartMachine } });

export const shopSetup = runtimeSetup({
  app: shopApp,
  services: layerMemory(),
  scope: "shop",
  persistence: { captureMs: 0 },
});

export const shopStory = (id: string) =>
  Story.app(shopSetup, { id, fixtures: [], runRules: [] }).ensure(cart);

// Prose: TBD

// Example: reload while the store holds a write, and choose what the dying tab's write becomes
export const reloadsAborting = shopStory("shop/reload-abort")
  .send(cart, Cart.E.Add({ sku: "tea" }))
  .world(Fake.storage.hold())
  .send(cart, Cart.E.Add({ sku: "jam" }))
  .reload({ inflight: "abort" })
  .checkpoint("reloaded");

export const reloadsLanding = shopStory("shop/reload-land")
  .send(cart, Cart.E.Add({ sku: "tea" }))
  .world(Fake.storage.hold())
  .send(cart, Cart.E.Add({ sku: "jam" }))
  .reload({ inflight: "land" })
  .checkpoint("reloaded");

// Example: check which writes survived
const aborted = await reloadsAborting.run();
const landed = await reloadsLanding.run();

assert.deepEqual(aborted.checkpoints.reloaded.read(cart)?.memory.skus, ["tea"]);

assert.deepEqual(landed.checkpoints.reloaded.read(cart)?.memory.skus, ["tea", "jam"]);

// Prose: TBD

// Example: a read the server can capture
export class Catalog extends Context.Service<
  Catalog,
  { readonly suggest: (q: string) => Effect.Effect<ReadonlyArray<string>> }
>()("Docs/TestCatalog") {}

export const CatalogLive = Layer.succeed(Catalog, {
  suggest: (q) => Effect.succeed(["shoes", "shorts"].filter((product) => product.startsWith(q))),
});

export const CatalogOffline = Layer.succeed(Catalog, { suggest: () => Effect.never });

export const suggestions = resource({
  id: "Docs/TestSuggestions",
  input: { q: Schema.String },
  key: ["q"],
  services: [Catalog],
  staleTime: "10 minutes",
  gcTime: "1 minute",
  lookup: (input) =>
    Catalog.use((catalog) => catalog.suggest(input.q)).pipe(
      Effect.map((found) => ({ suggestions: found })),
    ),
});

export const SearchBox = definition({
  id: "Docs/TestSearchBox",
  states: ["IDLE"],
  events: { Type: { text: Schema.String } },
  internalEvents: { Suggested: { suggestions: Schema.Array(Schema.String) }, Failed: {} },
  memory: { suggestions: Flow.initial(Schema.Array(Schema.String), []) },
  operations: ({ E }) => ({
    suggestions: suggestions.outcomes({
      success: E.Suggested.from((found) => ({ suggestions: found.suggestions })),
      failure: { Defect: E.Failed, Interrupted: E.Failed },
    }),
  }),
});

export const SearchBoxMachine = machine(SearchBox, ({ S, O }) => ({
  default: S.IDLE,
  on: {
    Type: { actions: [O.suggestions.lookup(({ event }) => ({ q: event.text }))] },
    Suggested: { updateMemory: ({ event }) => ({ suggestions: event.suggestions }) },
    Failed: {},
  },
  states: { IDLE: {} },
}));

export const box = actorRef(SearchBoxMachine, "box");

// Prose: TBD

// Example: render on the server, then open the page with the server's data
export const searchApp = app({ id: "search", machines: { box: SearchBoxMachine } });

export const serverSetup = runtimeSetup({ app: searchApp, services: CatalogLive, scope: "search" });

export const clientSetup = runtimeSetup({
  app: searchApp,
  services: Layer.merge(CatalogLive, layerMemory()),
  scope: "search",
  persistence: { captureMs: 0 },
});

export const rendered = Story.app(serverSetup, {
  id: "search/server-render",
  fixtures: [CatalogLive],
  runRules: [],
})
  .ensure(box)
  .send(box, SearchBox.E.Type({ text: "sh" }))
  .dehydrate("page", { within: "1 second" });

export const opened = Story.app(clientSetup, {
  id: "search/hydrated",
  fixtures: [CatalogOffline],
  runRules: [],
})
  .hydrate(rendered, "page")
  .ensure(box)
  .send(box, SearchBox.E.Type({ text: "sh" }))
  .checkpoint("opened");

// Example: check the page shows the server's data, though its own catalog never answers
const hydrated = await opened.run();

assert.deepEqual(hydrated.checkpoints.opened.read(box)?.memory.suggestions, ["shoes", "shorts"]);

// Prose: TBD

// Example: open the shop in a second tab
const second = Tab("second");

export const twoTabs = shopStory("shop/two-tabs")
  .send(cart, Cart.E.Add({ sku: "tea" }))
  .openTab(second, (tab) => tab.ensure(cart).checkpoint("second"))
  .send(cart, Cart.E.Add({ sku: "jam" }))
  .checkpoint("first");

// Example: check each tab shows its own cart
const tabbed = await twoTabs.run();

assert.deepEqual(tabbed.checkpoints.first.read(cart)?.memory.skus, ["tea", "jam"]);

assert.deepEqual(tabbed.checkpoints.second.read(cart)?.memory.skus, []);
