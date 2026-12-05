import { Effect, Layer, Option, Predicate, Schema } from "effect";
import { actorRef, app, definition, Flow, machine } from "flow-state";
import { layerMemory, Store, StoreScope } from "flow-state/persistence";

export const Cart = definition({
  id: "DocsCard/Cart",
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
  id: "DocsCard/Search",
  states: ["OPEN"],
  events: { Type: { text: Schema.String } },
  memory: { text: Flow.initial(Schema.String, "") },
});

export const SearchMachine = machine(Search, ({ S }) => ({
  default: S.OPEN,
  states: {
    OPEN: {
      on: { Type: { updateMemory: ({ event }) => ({ text: event.text }) } },
    },
  },
}));

export const cartRef = actorRef(CartMachine, "cart");
export const searchRef = actorRef(SearchMachine, "search");

export const shopApp = app({
  id: "docs-card-persistence",
  machines: { cart: CartMachine, search: SearchMachine },
});

export const runBoundaryExit = <A, E>(effect: Effect.Effect<A, E>) =>
  // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- React demo lifecycle boundary boots and disposes external Runtime instances
  Effect.runPromiseExit(effect);

export const hasNavigatorLocks = () =>
  Predicate.hasProperty(globalThis, "navigator") &&
  Predicate.isObject(globalThis.navigator.locks) &&
  Predicate.hasProperty(globalThis.navigator.locks, "request");

export type StoreSnapshot = {
  readonly keys: ReadonlyArray<string>;
  readonly rawPreview: string;
};

const extractSavedSkus = (records: ReadonlyMap<string, string>) => {
  for (const [key, raw] of records) {
    if (!key.includes("Cart")) continue;

    const parsed = Option.fromNullishOr(/"skus"\s*:\s*\[([^\]]*)\]/u.exec(raw)?.[1]);

    if (Option.isSome(parsed)) {
      const items = parsed.value
        .split(",")
        .map((part) => part.trim().replaceAll('"', ""))
        .filter((part) => part.length > 0);

      return `[${items.join(", ")}]`;
    }
  }

  return "[]";
};

export const createObservableStoreLayer = (onStoreChange: (snap: StoreSnapshot) => void) => {
  const baseLayer = layerMemory();
  const latest = new Map<string, string>();

  const publish = () => {
    onStoreChange({
      keys: [...latest.keys()],
      rawPreview: extractSavedSkus(latest),
    });
  };

  return Layer.effect(
    Store,
    Effect.gen(function* () {
      const scope = yield* StoreScope;
      const inner = yield* Store;

      void scope;

      return Store.of({
        load: inner.load.pipe(
          Effect.tap((loaded) =>
            Effect.sync(() => {
              latest.clear();

              for (const [k, v] of loaded) latest.set(k, v);

              publish();
            }),
          ),
        ),
        write: (batch) =>
          inner.write(batch).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                for (const item of batch) {
                  Option.match(item.value, {
                    onNone: () => void latest.delete(item.key),
                    onSome: (text) => void latest.set(item.key, text),
                  });
                }

                publish();
              }),
            ),
          ),
        clear: inner.clear.pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              latest.clear();
              publish();
            }),
          ),
        ),
      });
    }),
  ).pipe(Layer.provide(baseLayer));
};
