// Persistence guide
import { ProofFailed } from "./parts/proof.ts";
import { storeCases, storeRunner } from "./parts/store-runner.ts";

const { describe, it } = storeRunner;

// [!region full]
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

export const cart = actorRef(CartMachine, "main");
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
const browserSetupFor = (userId: string) =>
  runtimeSetup({
    app: shopApp,
    scope: `user-${userId}`, // one scope per signed-in user
    persistence: {},
    services: layerIndexedDb(), // [!code hl]
  });
// [!endregion browser-setup]

export const browserSetup = browserSetupFor("42");

// [!region test-setup]
export const testSetup = runtimeSetup({
  app: shopApp,
  scope: "shop-test",
  persistence: { captureMs: 0 },
  services: layerMemory(), // [!code hl]
});
// [!endregion test-setup]

// [!region sign-out]
const signOut = (runtime: ReturnType<typeof browserSetup.construct>) =>
  Effect.gen(function* () {
    runtime.ensureActor(cart).send(Cart.E.Add({ sku: "mug" })); // the cart holds a mug
    yield* runtime.dispose({ forget: true }); // [!code hl]
  });
// [!endregion sign-out]

// [!region multi-tab]
const second = Tab("second");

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
// import { describe, it } from "vitest";
storeContract("map store", layerMapStore, { describe, it }); // [!code hl]
// [!endregion verify-store]
// [!endregion full]

export const provePersistence = Effect.gen(function* () {
  const runtime = testSetup.construct();

  yield* runtime.ready();
  yield* signOut(runtime);

  for (const runCase of storeCases) {
    // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: storeContract cases return Promises
    yield* Effect.tryPromise({
      try: () => runCase(),
      catch: (error) => new ProofFailed({ message: String(error) }),
    });
  }

  if (storeCases.length === 0)
    return yield* new ProofFailed({ message: "storeContract registered nothing" });
});
