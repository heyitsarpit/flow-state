import { Cause, Context, Effect, Exit, Layer, Option, Schema, Scope } from "effect";
import { layerIndexedDb, Store, StoreScope } from "../../src/host/persistence.ts";

// The page `bfcacheTrial` (tools/browser/provider.ts) drives through the back-forward cache, as
// prototypes/safari item5b drove its own: armed, it claims a scope of the production
// `layerIndexedDb` and issues a 20-key batch in `pagehide`; back from the cache, it waits for that
// batch's answer, reads the disk with a connection of its own, and writes both to
// `window.__trial` (Safari D1; Host R19, I33). A page that comes back fresh, not from the cache,
// says so.

declare global {
  // oxlint-disable-next-line lint-bomb/use-consistent-type-definitions -- the page's globals are declared by merging into Window
  interface Window {
    __trialReady: boolean;
    __trial: string;
  }
}

const DATABASE = "flow-d1-bfcache";
const KEYS = Array.from({ length: 20 }, (_, n) => `k${String(n)}`);
const ARMED = "flow-d1-armed";

// What the page reports once back, as `store.browser.test.ts` decodes it.
const Trial = Schema.fromJsonString(
  Schema.Struct({ persisted: Schema.Boolean, answer: Schema.String, landed: Schema.Number }),
);

const answer = { value: Option.none<string>() };

// The page is the edge that runs its Effects: a trial page has no host but itself.
const start = <E>(effect: Effect.Effect<void, E>) =>
  // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- the trial page is its own host boundary
  void Effect.runPromise(effect);

// How many of the batch's keys the disk holds, read through a connection of this page's own.
const onDisk = Effect.callback<number>((resume) => {
  const opening = indexedDB.open(DATABASE);

  opening.onerror = () => resume(Effect.succeed(-1));
  opening.onsuccess = () => {
    const db = opening.result;

    const read = db
      .transaction("records", "readonly")
      .objectStore("records")
      .getAllKeys(IDBKeyRange.bound(["d1", "s"], ["d1", "s", []]));

    read.onerror = () => resume(Effect.succeed(-1));
    read.onsuccess = () => {
      db.close();
      resume(
        Effect.succeed(
          read.result.filter((key) => Array.isArray(key) && KEYS.some((k) => k === key[2])).length,
        ),
      );
    };
  };

  return Effect.void;
});

// Waits up to 3 s for the pagehide batch's answer, then reports it with what the disk holds.
const report = (persisted: boolean) =>
  Effect.gen(function* () {
    for (let n = 0; n < 60 && Option.isNone(answer.value); n++) yield* Effect.sleep("50 millis");

    const landed = yield* onDisk;

    window.__trial = Schema.encodeSync(Trial)({
      persisted,
      answer: Option.getOrElse(answer.value, () => "none"),
      landed,
    });
  });

const arm = Effect.gen(function* () {
  // oxlint-disable-next-line lint-bomb/no-unmanaged-effect-scope -- the store lives as long as the page, which dies with it open, as a real page does
  const scope = yield* Scope.make();

  const built = yield* Layer.buildWithScope(
    Layer.provide(
      layerIndexedDb({ database: DATABASE }),
      Layer.succeed(StoreScope, { app: "d1", scope: "s" }),
    ),
    scope,
  );

  const store = Context.get(built, Store);

  yield* store.load;
  yield* store.write([{ key: "base", value: Option.some("0") }]);

  addEventListener("pagehide", () => {
    // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- the trial page is its own host boundary, and pagehide gives it one task
    void Effect.runPromise(
      Effect.exit(store.write(KEYS.map((key) => ({ key, value: Option.some("x".repeat(1000)) })))),
    ).then((exit) => {
      answer.value = Option.some(
        Exit.isSuccess(exit)
          ? "landed"
          : Option.getOrElse(
              Option.map(Cause.findErrorOption(exit.cause), (e) => e.reason),
              () => "died",
            ),
      );
    });
  });

  addEventListener("pageshow", (event) => {
    if (event.persisted) start(report(true));
  });

  sessionStorage.setItem(ARMED, "yes");
  window.__trialReady = true;
});

const mode = new URLSearchParams(location.search).get("trial");

if (mode === "next") window.__trialReady = true;
else if (sessionStorage.getItem(ARMED) === "yes") start(report(false));
else start(arm);
