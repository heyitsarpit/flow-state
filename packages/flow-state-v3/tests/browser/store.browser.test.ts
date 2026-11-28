import { commands } from "vite-plus/test/browser";
import {
  Cause,
  Context,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Predicate,
  Schedule,
  Schema,
  Scope,
} from "effect";
import { describe, expect, it } from "vite-plus/test";
import {
  layerIndexedDb,
  Store,
  type StorageFailure,
  StoreScope,
} from "../../src/host/persistence.ts";
import { storeContract } from "../../src/host/testing/index.ts";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../../src/index.ts";

storeContract("layerIndexedDb in a real browser", layerIndexedDb(), { describe, it });

declare module "vitest/internal/browser" {
  // oxlint-disable-next-line lint-bomb/use-consistent-type-definitions -- Vitest's commands are declared by merging into its interface
  interface BrowserCommands {
    readonly bfcacheTrial: (path: string) => Promise<string>;
  }
}

// What the bfcache trial page reports once back: whether it came from the cache, its pagehide
// batch's answer, and how many of the batch's 20 keys the disk holds.
const Trial = Schema.fromJsonString(
  Schema.Struct({ persisted: Schema.Boolean, answer: Schema.String, landed: Schema.Number }),
);

const set = (key: string, text: string) => ({ key, value: Option.some(text) });

// A store of the given app and scope, built in the caller's Scope.
const storeOf = (layer: Layer.Layer<Store, never, StoreScope>, app: string, scope: string) =>
  Layer.build(Layer.provide(layer, Layer.succeed(StoreScope, { app, scope }))).pipe(
    Effect.map((built) => Context.get(built, Store)),
  );

// An IndexedDB request's result, read straight from the page's own IndexedDB.
const requested = <A>(request: IDBRequest<A>) =>
  Effect.callback<A, DOMException | null>((resume) => {
    const onSuccess = () => resume(Effect.succeed(request.result));
    const onError = () => resume(Effect.fail(request.error));

    request.addEventListener("success", onSuccess);
    request.addEventListener("error", onError);

    return Effect.sync(() => {
      request.removeEventListener("success", onSuccess);
      request.removeEventListener("error", onError);
    });
  });

const rawOpen = (name: string) => requested(indexedDB.open(name));

const rawUpgrade = (name: string, version: number) => requested(indexedDB.open(name, version));

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
  // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- a browser test case is the edge that runs its Effect
  Effect.runPromise(Effect.scoped(effect));

describe("the IndexedDB adapter in a real browser (Persistence O1; WriteAhead R12; Safari D1, D3)", () => {
  it("Persistence O1: a batch lands in the page's real IndexedDB, under the app's database and the scope", () =>
    run(
      Effect.gen(function* () {
        const store = yield* storeOf(layerIndexedDb(), "real-records", "s");
        yield* store.load;
        yield* store.write([set("k", "v")]);
        const db = yield* rawOpen("flow-state/real-records");

        const text = yield* requested<unknown>(
          db
            .transaction("records", "readonly")
            .objectStore("records")
            .get(["real-records", "s", "k"]),
        );

        db.close();

        expect(text).toBe("v");
      }),
    ));

  it("WriteAhead R12: one failing request in a 100-key batch lands nothing and the batch is refused", () =>
    run(
      Effect.gen(function* () {
        const store = yield* storeOf(layerIndexedDb(), "torn", "s");
        yield* store.load;
        yield* store.write([set("r50", "old")]);
        // oxlint-disable-next-line typescript/unbound-method -- the original put, called back with its own this
        const put = IDBObjectStore.prototype.put;

        // The 51st put becomes an add of a key that exists, which fails with ConstraintError.
        // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the DOM's own put signature, whose key is optional
        IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
          return Array.isArray(key) && key[2] === "r50"
            ? this.add(value, key)
            : put.call(this, value, key);
        };

        const exit = yield* Effect.exit(
          store.write(Array.from({ length: 100 }, (_, n) => set(`r${String(n)}`, "new"))),
        ).pipe(Effect.ensuring(Effect.sync(() => (IDBObjectStore.prototype.put = put))));

        expect(Exit.isFailure(exit)).toBe(true);
        expect([...(yield* store.load)]).toEqual([["r50", "old"]]);
      }),
    ));

  it("Persistence O1: a write on a connection a version change closed is refused, not a defect", () =>
    run(
      Effect.gen(function* () {
        const store = yield* storeOf(layerIndexedDb({ database: "upgraded" }), "upgraded", "s");
        yield* store.load;
        yield* store.write([set("a", "1")]);
        const newer = yield* rawUpgrade("upgraded", 2);
        newer.close();
        const exit = yield* Effect.exit(store.write([set("b", "2")]));

        expect(
          Exit.isFailure(exit) &&
            Option.exists(
              Cause.findErrorOption(exit.cause),
              (e: StorageFailure) => e.reason === "closed",
            ),
        ).toBe(true);
      }),
    ));

  it("Persistence O1: two databases never see each other's records, and the default name comes from the app id", () =>
    run(
      Effect.gen(function* () {
        const a = yield* storeOf(layerIndexedDb({ database: "isolated-a" }), "isolated", "s");
        const b = yield* storeOf(layerIndexedDb({ database: "isolated-b" }), "isolated", "s");
        yield* a.load;
        yield* a.write([set("k", "a")]);
        yield* (yield* storeOf(layerIndexedDb(), "named-by-app", "s")).load;

        // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: the page lists its databases only by a Promise.
        const names = yield* Effect.tryPromise({
          try: () => indexedDB.databases(),
          catch: (cause) => `the page could not list its databases: ${String(cause)}`,
        });

        expect([...(yield* b.load)]).toEqual([]);
        expect(names.map((d) => d.name)).toContain("flow-state/named-by-app");
      }),
    ));

  it("Persistence O1: once the Layer's scope closes its connection is released, so deleting the database is not blocked", () =>
    run(
      Effect.gen(function* () {
        const scope = yield* Scope.make();

        const store = yield* storeOf(
          layerIndexedDb({ database: "released" }),
          "released",
          "s",
        ).pipe(Scope.provide(scope));

        yield* store.load;
        yield* store.write([set("k", "v")]);
        yield* Scope.close(scope, Exit.void);

        const outcome = yield* Effect.callback<string>((resume) => {
          const deleting = indexedDB.deleteDatabase("released");
          const onSuccess = () => resume(Effect.succeed("deleted"));
          const onBlocked = () => resume(Effect.succeed("blocked"));

          deleting.addEventListener("success", onSuccess);
          deleting.addEventListener("blocked", onBlocked);

          return Effect.sync(() => {
            deleting.removeEventListener("success", onSuccess);
            deleting.removeEventListener("blocked", onBlocked);
          });
        });

        expect(outcome).toBe("deleted");
      }),
    ));

  it("Safari D1, Host R19, I33 (Story of the wrong ending): a batch whose request failed while its transaction still completed is refused aborted and lands nothing", () =>
    run(
      Effect.gen(function* () {
        // oxlint-disable-next-line typescript/unbound-method -- the original, called back with its own this
        const put = IDBObjectStore.prototype.put;

        // The second write of "b" is made an add, which fails ConstraintError on the key "b" holds;
        // its error's default is prevented, so the transaction may complete with a failed request,
        // the shape of Safari's bfcache page (D1), which this page cannot enter. A browser that
        // aborts a committing transaction on any failed request answers by that request's name.
        const heard = { aborted: false };

        IDBObjectStore.prototype.put = function (...args: Parameters<IDBObjectStore["put"]>) {
          // FLOW_STATE_ALLOW_UNKNOWN: the DOM types a stored value as any.
          const value: unknown = args[0];
          const key = args[1];

          if (!Array.isArray(key) || key[2] !== "b" || value !== "2") return put.apply(this, args);

          const request = this.add(value, key);

          request.addEventListener("error", (event) => event.preventDefault());
          this.transaction.addEventListener("abort", () => void (heard.aborted = true));

          return request;
        };

        const store = yield* storeOf(layerIndexedDb({ database: "d1" }), "d1", "s");

        yield* store.load;
        yield* store.write([set("b", "1")]);

        const exit = yield* Effect.exit(store.write([set("b", "2")])).pipe(
          Effect.ensuring(Effect.sync(() => void (IDBObjectStore.prototype.put = put))),
        );

        // The adapter hears the transaction's end first; this case's own listener, next.
        yield* Effect.sleep("0 millis");

        // Wrong ending, once the transaction completed: `fenced` or `closed`, either of which
        // closes the edge for good.
        expect(
          Exit.isFailure(exit)
            ? Option.map(Cause.findErrorOption(exit.cause), (e: StorageFailure) => e.reason)
            : Option.none(),
        ).toEqual(Option.some(heard.aborted ? "fenced" : "aborted"));

        const later = yield* storeOf(layerIndexedDb({ database: "d1" }), "d1", "s");

        expect((yield* later.load).get("b")).toBe("1");
      }),
    ));

  it("Safari D1, Host R19, I33 (Story of the wrong ending; real bfcache): a batch issued in pagehide as the page enters the back-forward cache is answered truthfully once it returns: landed only with every key on disk, else refused aborted", async () => {
    const trial = Schema.decodeUnknownSync(Trial)(
      await commands.bfcacheTrial("/packages/flow-state-v3/tests/browser/bfcache-trial.html"),
    );

    // Safari keeps the page, with its connection, in the cache (prototypes/safari RESULTS, item 4).
    if (!navigator.userAgent.includes("Chrome")) expect(trial.persisted).toBe(true);

    // Wrong ending: `landed` with nothing on disk (D1 today, on `oncomplete` alone), or `closed`,
    // which closes the edge for good.
    if (trial.persisted) {
      expect(trial.answer === "landed" ? trial.landed === 20 : trial.landed === 0).toBe(true);
      expect(["landed", "aborted", "none"]).toContain(trial.answer);
    } else {
      // Reloaded, not restored (Chrome may not cache the page): the dead page heard no answer, and
      // the batch landed whole or not at all.
      expect([0, 20]).toContain(trial.landed);
      expect(trial.answer).not.toBe("closed");
    }
  });

  it("Host R19, I34: an open another connection blocks leaves the build at once, and the load it waits in is interrupted when its scope closes", async () => {
    const holder = await Effect.runPromise(rawOpen("blocked-real"));
    const deleting = indexedDB.deleteDatabase("blocked-real");

    const opening = Effect.runFork(
      Effect.scoped(
        Effect.gen(function* () {
          const store = yield* storeOf(
            layerIndexedDb({ database: "blocked-real" }),
            "blocked-real",
            "s",
          );

          const load = yield* Effect.forkChild(store.load);

          yield* Effect.sleep("50 millis");
          yield* Fiber.interrupt(load);
        }),
      ),
    );

    try {
      await Effect.runPromise(Effect.sleep("1 second"));

      // Wrong ending: an open made while the Layer is built, which nothing can interrupt.
      expect(Option.exists(Option.fromUndefinedOr(opening.pollUnsafe()), Exit.isSuccess)).toBe(
        true,
      );
    } finally {
      holder.close();
      await new Promise<void>((done) => deleting.addEventListener("success", () => done()));
      // The build's load, once the deletion lets the open through, ends before the next case.
      await Effect.runPromise(Fiber.await(opening));
    }
  });

  it("Host R19: two apps given one database never see each other's records", () =>
    run(
      Effect.gen(function* () {
        const a = yield* storeOf(layerIndexedDb({ database: "one-db" }), "app-a", "s");
        const b = yield* storeOf(layerIndexedDb({ database: "one-db" }), "app-b", "s");

        yield* a.load;
        yield* b.load;
        yield* a.write([set("k", "a")]);
        yield* b.write([set("k", "b")]);

        const laterA = yield* storeOf(layerIndexedDb({ database: "one-db" }), "app-a", "s");
        const laterB = yield* storeOf(layerIndexedDb({ database: "one-db" }), "app-b", "s");

        expect([...(yield* laterA.load)]).toEqual([["k", "a"]]);
        expect([...(yield* laterB.load)]).toEqual([["k", "b"]]);
      }),
    ));

  it("Host R19, I32: a version change asked while a batch is out leaves that batch its own answer, whole or nothing, and refuses the next closed", () =>
    run(
      Effect.gen(function* () {
        const store = yield* storeOf(layerIndexedDb({ database: "mid-batch" }), "mid", "s");

        yield* store.load;

        const batch = Array.from({ length: 50 }, (_, n) => set(`k${String(n)}`, "v"));
        const out = yield* Effect.forkChild(Effect.exit(store.write(batch)));
        const newer = yield* rawUpgrade("mid-batch", 2);

        newer.close();

        const first = yield* Fiber.join(out);
        const next = yield* Effect.exit(store.write([set("late", "v")]));
        const db = yield* rawOpen("mid-batch");

        const keys = yield* requested(
          db
            .transaction("records", "readonly")
            .objectStore("records")
            .getAllKeys(IDBKeyRange.bound(["mid", "s"], ["mid", "s", []])),
        );

        db.close();

        // A string key sorts before the claim's array keys: count the records alone.
        const records = keys.filter((k) => Array.isArray(k) && Predicate.isString(k[2]));

        expect(records.length).toBe(Exit.isSuccess(first) ? 50 : 0);
        expect(
          Exit.isFailure(next)
            ? Option.map(Cause.findErrorOption(next.cause), (e: StorageFailure) => e.reason)
            : Option.none(),
        ).toEqual(Option.some("closed"));
      }),
    ));

  it("Host R19: a deletion asked while a build is open closes it at once, so the deletion is not blocked and the build's next write is refused closed", () =>
    run(
      Effect.gen(function* () {
        const store = yield* storeOf(layerIndexedDb({ database: "deleted-open" }), "del", "s");

        yield* store.load;
        yield* store.write([set("k", "v")]);

        const outcome = yield* Effect.callback<string>((resume) => {
          const deleting = indexedDB.deleteDatabase("deleted-open");
          const onSuccess = () => resume(Effect.succeed("deleted"));
          const onBlocked = () => resume(Effect.succeed("blocked"));

          deleting.addEventListener("success", onSuccess);
          deleting.addEventListener("blocked", onBlocked);

          return Effect.sync(() => {
            deleting.removeEventListener("success", onSuccess);
            deleting.removeEventListener("blocked", onBlocked);
          });
        });

        const next = yield* Effect.exit(store.write([set("k", "w")]));

        expect(outcome).toBe("deleted");
        expect(
          Exit.isFailure(next)
            ? Option.map(Cause.findErrorOption(next.cause), (e: StorageFailure) => e.reason)
            : Option.none(),
        ).toEqual(Option.some("closed"));
      }),
    ));

  it("Safari D3: every transaction the adapter starts, the load's included, calls commit()", () =>
    run(
      Effect.gen(function* () {
        const counts = { begun: 0, committed: 0 };
        // oxlint-disable-next-line typescript/unbound-method -- the original, called back with its own this
        const transaction = IDBDatabase.prototype.transaction;
        // oxlint-disable-next-line typescript/unbound-method -- the original, called back with its own this
        const commit = IDBTransaction.prototype.commit;

        IDBDatabase.prototype.transaction = function (
          ...args: Parameters<IDBDatabase["transaction"]>
        ) {
          counts.begun += 1;

          return transaction.apply(this, args);
        };

        IDBTransaction.prototype.commit = function () {
          counts.committed += 1;
          commit.call(this);
        };

        yield* Effect.gen(function* () {
          const store = yield* storeOf(layerIndexedDb(), "committed", "s");
          yield* store.load;
          yield* store.write([set("k", "v")]);
        }).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              IDBDatabase.prototype.transaction = transaction;
              IDBTransaction.prototype.commit = commit;
            }),
          ),
        );

        expect(counts).toEqual({ begun: 2, committed: 2 });
      }),
    ));
});

const Memo = definition({
  id: "Browser/Memo",
  persist: true,
  states: ["OPEN"],
  events: { Write: { text: Schema.String } },
  memory: { text: Flow.initial(Schema.String, "") },
});

const MemoMachine = machine(Memo, ({ S }) => ({
  default: S.OPEN,
  on: { Write: { updateMemory: ({ event }) => ({ text: event.text }) } },
}));

const memos = app({ id: "browser-forget", machines: { memo: MemoMachine } });

describe("a Runtime's disposal on real IndexedDB (Restore R10; Actors R22)", () => {
  it("Restore R10: dispose({ forget: true }) deletes the scope's records from the page's IndexedDB before the Store closes", () =>
    run(
      Effect.gen(function* () {
        const runtime = runtimeSetup({
          app: memos,
          scope: "s",
          persistence: { captureMs: 0 },
          services: layerIndexedDb({ database: "forget" }),
        }).construct();

        yield* runtime.ready();
        runtime.ensureActor(actorRef(MemoMachine, "m1")).send(Memo.E.Write({ text: "milk" }));

        yield* Effect.gen(function* () {
          const db = yield* rawOpen("forget");

          const keys = yield* requested<Array<IDBValidKey>>(
            db
              .transaction("records", "readonly")
              .objectStore("records")
              .getAllKeys(
                IDBKeyRange.bound(["browser-forget", "s", ""], ["browser-forget", "s", "\uffff"]),
              ),
          );

          db.close();

          return keys.length > 0 ? Effect.void : Effect.fail("not landed");
        }).pipe(
          Effect.flatten,
          Effect.retry({ schedule: Schedule.spaced("20 millis"), times: 100 }),
        );

        const check = yield* storeOf(layerIndexedDb({ database: "forget" }), "browser-forget", "s");
        const disposed = yield* Effect.exit(runtime.dispose({ forget: true }));

        expect(Exit.isSuccess(disposed)).toBe(true);
        expect([...(yield* check.load).keys()]).toEqual([]);
      }),
    ));
});
