// Persistence guide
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
import { Story, storeContract, Tab } from "flow-state/testing";

// [!region cart-def]
export const Cart = definition({
  id: "Guide/PersistCart",
  persist: true, // [!code hl]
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
// [!endregion cart-def]

export const Search = definition({
  id: "Guide/PersistSearch",
  states: ["IDLE"],
  events: { Query: { q: Schema.String } },
  memory: { q: Flow.initial(Schema.String, "") },
});

export const SearchMachine = machine(Search, ({ S }) => ({
  default: S.IDLE,
  states: { IDLE: { on: { Query: { updateMemory: ({ event }) => ({ q: event.q }) } } } },
}));

export const shopApp = app({
  id: "guide/shop",
  machines: { cart: CartMachine, search: SearchMachine },
});

// [!region browser-setup]
export const browserSetup = runtimeSetup({
  app: shopApp,
  scope: "user-42",
  persistence: { captureMs: 0 },
  services: layerIndexedDb(), // [!code hl]
});
// [!endregion browser-setup]

// [!region test-setup]
export const testSetup = runtimeSetup({
  app: shopApp,
  scope: "shop-test",
  persistence: { captureMs: 0 },
  services: layerMemory(), // [!code hl]
});
// [!endregion test-setup]

// [!region sign-out]
export const signOut = Effect.gen(function* () {
  const runtime = testSetup.construct();
  yield* runtime.ready();
  yield* runtime.dispose({ forget: true }); // [!code hl]
});
// [!endregion sign-out]

export const cart = actorRef(CartMachine, "main");
const second = Tab("second");

// [!region multi-tab]
export const multiTabStory = Story.app(testSetup, {
  id: "guide-persistence/tabs",
  fixtures: [],
  runRules: [],
})
  .ensure(cart)
  .send(cart, Cart.E.Add({ sku: "mug" }))
  .openTab(second, (tab) => tab.ensure(cart).checkpoint("second")) // [!code hl]
  .checkpoint("done");
// [!endregion multi-tab]

// [!region custom-store]
const scopes = new Map<string, { readonly records: Map<string, string>; claim: number }>();

export const layerMapStore = Layer.effect(
  Store,
  Effect.gen(function* () {
    const { app: appId, scope } = yield* StoreScope; // [!code hl]
    const slotKey = `${appId}/${scope}`;
    const held = scopes.get(slotKey) ?? { records: new Map<string, string>(), claim: 0 };
    const mine = { claim: 0, open: true };

    scopes.set(slotKey, held);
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

          for (const { key, value } of batch) {
            if (Option.isSome(value)) held.records.set(key, value.value);
            else held.records.delete(key);
          }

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
// [!endregion custom-store]

// [!region verify-store]
const registerStoreContract = (
  describeFn: (name: string, body: () => void) => void,
  itFn: (name: string, body: () => Promise<void>) => void,
) => {
  storeContract("map store", layerMapStore, { describe: describeFn, it: itFn }); // [!code hl]
};
// [!endregion verify-store]

const cases: Array<() => Promise<void>> = [];

registerStoreContract(
  (_name, body) => body(),
  (_name, body) => void cases.push(body),
);

export const provePersistence = Effect.gen(function* () {
  for (const runCase of cases) {
    // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: storeContract cases return Promises
    yield* Effect.tryPromise({
      try: () => runCase(),
      catch: (error) =>
        new StorageFailure({ reason: error instanceof Error ? "failed" : "failed" }),
    });
  }

  assert.ok(cases.length > 0);
});
