import { Cause, Context, Effect, Exit, Layer, Option, Scope } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Store, StoreScope, type StoreWrite } from "../../../src/host/persistence.ts";

// The cases the Store port gains with its epoch (Persistence O7 with the fence; Host R7, I12;
// Restore R10): a load claims the scope, a later claim fences every earlier build, `clear`
// empties the scope in one batch and fences its own build, and a closed build stays closed. The
// build moves them into `storeContract`, which the browser runner already runs on real IndexedDB.

const set = (key: string, text: string): StoreWrite => ({ key, value: Option.some(text) });

// A build of the layer for one app and scope, in the caller's Scope.
const storeIn = (layer: Layer.Layer<Store, unknown, StoreScope>, app: string, scope: string) =>
  Layer.build(Layer.provide(layer, Layer.succeed(StoreScope, { app, scope }))).pipe(
    Effect.map((built) => Context.get(built, Store)),
  );

// The reason a refused call names, or "landed" when it succeeded.
const answerOf = <A>(exit: Exit.Exit<A, { readonly reason: string }>) =>
  Exit.match(exit, {
    onSuccess: () => "landed",
    onFailure: (cause) =>
      Option.match(Cause.findErrorOption(cause), {
        onNone: () => "defect",
        onSome: (e) => e.reason,
      }),
  });

const run = <A, E>(body: Effect.Effect<A, E, Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(body));

/**
 * The epoch's cases over one store layer: each case names its rule.
 */
export const epochCases = (name: string, layer: () => Layer.Layer<Store, unknown, StoreScope>) =>
  describe(`the Store's epoch: ${name}`, () => {
    it("Persistence O7: a later build's load fences the earlier build: its write is refused fenced and lands nothing", () =>
      run(
        Effect.gen(function* () {
          const given = layer();
          const first = yield* storeIn(given, "epoch", "fence");
          yield* first.load;
          yield* first.write([set("k", "first")]);
          const second = yield* storeIn(given, "epoch", "fence");
          yield* second.load;

          expect(answerOf(yield* Effect.exit(first.write([set("k", "stale")])))).toBe("fenced");
          expect([...(yield* second.load)]).toEqual([["k", "first"]]);
        }),
      ));

    it("Persistence O7: a batch the earlier build issued before the later build's load lands, and that load reads it", () =>
      run(
        Effect.gen(function* () {
          const given = layer();
          const first = yield* storeIn(given, "epoch", "before");
          yield* first.load;
          yield* first.write([set("k", "before")]);
          const second = yield* storeIn(given, "epoch", "before");

          expect([...(yield* second.load)]).toEqual([["k", "before"]]);
        }),
      ));

    it("Restore R10: clear removes every record of its scope and no other scope's", () =>
      run(
        Effect.gen(function* () {
          const given = layer();
          const mine = yield* storeIn(given, "epoch", "mine");
          const other = yield* storeIn(given, "epoch", "other");
          yield* mine.load;
          yield* other.load;
          yield* mine.write([set("a", "1"), set("b", "2")]);
          yield* other.write([set("a", "kept")]);
          yield* mine.clear;
          const fresh = yield* storeIn(given, "epoch", "mine");

          expect([...(yield* fresh.load)]).toEqual([]);
          expect([...(yield* other.load)]).toEqual([["a", "kept"]]);
        }),
      ));

    it("Restore R10: once a build cleared, its own later write is refused fenced, so the forget stays empty", () =>
      run(
        Effect.gen(function* () {
          const given = layer();
          const store = yield* storeIn(given, "epoch", "cleared");
          yield* store.load;
          yield* store.write([set("a", "1")]);
          yield* store.clear;

          expect(answerOf(yield* Effect.exit(store.write([set("a", "late")])))).toBe("fenced");
          expect([...(yield* (yield* storeIn(given, "epoch", "cleared")).load)]).toEqual([]);
        }),
      ));

    it("Host I12: a fenced build's clear is refused fenced and deletes nothing of the owner's records", () =>
      run(
        Effect.gen(function* () {
          const given = layer();
          const first = yield* storeIn(given, "epoch", "fenced-clear");
          yield* first.load;
          const second = yield* storeIn(given, "epoch", "fenced-clear");
          yield* second.load;
          yield* second.write([set("k", "owner")]);

          expect(answerOf(yield* Effect.exit(first.clear))).toBe("fenced");
          expect([...(yield* second.load)]).toEqual([["k", "owner"]]);
        }),
      ));

    it("Restore R10: clear on an empty scope succeeds", () =>
      run(
        Effect.gen(function* () {
          const store = yield* storeIn(layer(), "epoch", "empty-clear");
          yield* store.load;

          expect(answerOf(yield* Effect.exit(store.clear))).toBe("landed");
        }),
      ));

    for (const call of ["load", "write", "clear"] as const)
      it(`Persistence O1: a build whose scope closed refuses ${call} with closed, as a closed connection does`, () =>
        run(
          Effect.gen(function* () {
            const scope = yield* Scope.make();
            const store = yield* storeIn(layer(), "epoch", `closed-${call}`).pipe(
              Scope.provide(scope),
            );
            yield* store.load;
            yield* Scope.close(scope, Exit.void);

            const used = {
              load: store.load,
              write: store.write([set("a", "1")]),
              clear: store.clear,
            }[call];

            expect(answerOf(yield* Effect.exit(used))).toBe("closed");
          }),
        ));
  });
