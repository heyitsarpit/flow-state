import { Context, Effect, Layer, Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Store, StoreScope } from "../../src/host/persistence.ts";
import { Fake } from "../../src/host/testing/index.ts";

// `layerMemory()` is one store per call (Host R19): every build of that Layer value loads what the
// earlier builds landed, and a second call is another, empty store. Reached through
// `Fake.storage.layer`, which is it, until flow-state/persistence exports it.

const scope = Layer.succeed(StoreScope, { app: "memory", scope: "s" });

// Builds the store in its own scope, as a Runtime's services are, and runs `use` on it.
const withBuild = <A, E>(
  layer: Layer.Layer<Store, never, StoreScope>,
  use: (store: Store["Service"]) => Effect.Effect<A, E>,
) =>
  Effect.scoped(
    Effect.flatMap(Layer.build(Layer.provide(layer, scope)), (built) =>
      use(Context.get(built, Store)),
    ),
  );

describe("the memory store keeps one store per call (Host R19; Persistence O1)", () => {
  it("Host R19: a later build of the same layerMemory() loads what an earlier one landed; a second layerMemory() boots empty", async () => {
    const first = Fake.storage.layer();
    const second = Fake.storage.layer();

    const loaded = await Effect.runPromise(
      Effect.gen(function* () {
        yield* withBuild(first, (store) =>
          Effect.andThen(store.load, store.write([{ key: "k", value: Option.some("v") }])),
        );

        return {
          again: yield* withBuild(first, (store) => store.load),
          other: yield* withBuild(second, (store) => store.load),
        };
      }),
    );

    expect([...loaded.again]).toEqual([["k", "v"]]);
    // Wrong ending: a fresh store that boots holding another store's records.
    expect([...loaded.other]).toEqual([]);
  });
});
