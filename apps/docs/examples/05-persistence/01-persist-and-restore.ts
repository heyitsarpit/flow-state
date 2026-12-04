// Persist, restore and forget

// [!region full]
import assert from "node:assert/strict";
import { Effect, Layer, Option, Schema } from "effect";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "flow-state";
import {
  layerIndexedDb,
  layerMemory,
  Store,
  StorageFailure,
  StoreScope,
} from "flow-state/persistence";
import { Story, storeContract } from "flow-state/testing";

// Prose: TBD

// Example: a machine that is saved, and one that is not
export const Cart = definition({
  id: "Docs/Cart",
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

export const Search = definition({
  id: "Docs/Search",
  states: ["OPEN"],
  events: { Type: { text: Schema.String } },
  memory: { text: Flow.initial(Schema.String, "") },
});

export const SearchMachine = machine(Search, ({ S }) => ({
  default: S.OPEN,
  states: { OPEN: { on: { Type: { updateMemory: ({ event }) => ({ text: event.text }) } } } },
}));

export const cart = actorRef(CartMachine, "cart");
export const search = actorRef(SearchMachine, "search");

// Prose: TBD

// Example: choose a scope and a store in the setup
export const shopApp = app({ id: "shop", machines: { cart: CartMachine, search: SearchMachine } });

export const shopSetup = runtimeSetup({
  app: shopApp,
  services: layerMemory(),
  scope: "shop",
  persistence: { captureMs: 0 },
});

const browserSetup = runtimeSetup({
  app: shopApp,
  services: layerIndexedDb(),
  scope: "shop",
  persistence: { captureMs: 0 },
});

// Prose: TBD

// Example: the same app over the browser's IndexedDB, reloaded
export const browserReloads = Story.app(browserSetup, {
  id: "shop/browser-reloads",
  fixtures: [],
  runRules: [],
})
  .ensure(cart)
  .send(cart, Cart.E.Add({ sku: "tea" }))
  .reload()
  .checkpoint("after");

// Example: check the saved cart came back
const browserReloaded = await browserReloads.run();

assert.deepEqual(browserReloaded.checkpoints.after.read(cart)?.memory.skus, ["tea"]);

// Prose: TBD

// Example: reload and see what came back
export const reloads = Story.app(shopSetup, { id: "shop/reloads", fixtures: [], runRules: [] })
  .ensure(cart)
  .ensure(search)
  .send(cart, Cart.E.Add({ sku: "tea" }))
  .send(search, Search.E.Type({ text: "sh" }))
  .checkpoint("before")
  .reload()
  .checkpoint("after");

// Example: check the saved machine came back and the other did not
const reloaded = await reloads.run();

assert.deepEqual(reloaded.checkpoints.before.read(cart)?.memory.skus, ["tea"]);

assert.deepEqual(reloaded.checkpoints.after.read(cart)?.memory.skus, ["tea"]);

assert.equal(reloaded.checkpoints.before.read(search)?.memory.text, "sh");

assert.equal(reloaded.checkpoints.after.read(search)?.memory.text, "");

// Prose: TBD

// Example: close the Runtime and forget what it saved
export const forgets = Story.app(shopSetup, { id: "shop/forgets", fixtures: [], runRules: [] })
  .ensure(cart)
  .send(cart, Cart.E.Add({ sku: "tea" }))
  .reload()
  .checkpoint("saved")
  .disposeRuntime({ forget: true })
  .reload()
  .checkpoint("forgotten");

// Example: check nothing came back
const forgotten = await forgets.run();

assert.deepEqual(forgotten.checkpoints.saved.read(cart)?.memory.skus, ["tea"]);

assert.deepEqual(forgotten.checkpoints.forgotten.read(cart)?.memory.skus, []);

// Prose: TBD

// Example: a custom store over a Map
const scopes = new Map<string, { records: Map<string, string>; claim: number }>();

export const layerMapStore = Layer.effect(
  Store,
  Effect.gen(function* () {
    const { app: appId, scope } = yield* StoreScope;
    const key = `${appId}/${scope}`;
    const held = scopes.get(key) ?? { records: new Map<string, string>(), claim: 0 };
    const mine = { claim: 0, open: true };

    scopes.set(key, held);
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        mine.open = false;
      }),
    );

    const refusal = () => {
      if (!mine.open) return Option.some(new StorageFailure({ reason: "closed" }));

      return mine.claim === held.claim
        ? Option.none()
        : Option.some(new StorageFailure({ reason: "fenced" }));
    };

    return Store.of({
      load: Effect.suspend(() => {
        if (!mine.open) return Effect.fail(new StorageFailure({ reason: "closed" }));

        held.claim += 1;
        mine.claim = held.claim;

        return Effect.succeed(new Map(held.records));
      }),
      write: (batch) =>
        Effect.suspend(() => {
          const refused = refusal();

          if (Option.isSome(refused)) return Effect.fail(refused.value);

          for (const { key: record, value } of batch)
            if (Option.isSome(value)) held.records.set(record, value.value);
            else held.records.delete(record);

          return Effect.void;
        }),
      clear: Effect.suspend(() => {
        const refused = refusal();

        if (Option.isSome(refused)) return Effect.fail(refused.value);

        held.records.clear();
        held.claim += 1;

        return Effect.void;
      }),
    });
  }),
);

// Example: check it against the store contract
const cases: Array<{ readonly name: string; readonly body: () => Promise<void> }> = [];

storeContract("map store", layerMapStore, {
  describe: (_name, body) => body(),
  it: (name, body) => cases.push({ name, body }),
});

for (const { body } of cases) await body();
// [!endregion full]
