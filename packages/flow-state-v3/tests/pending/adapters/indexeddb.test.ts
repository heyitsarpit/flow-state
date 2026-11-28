import { Cause, Context, Duration, Effect, Exit, Fiber, Layer, Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { workspace } from "../../../fixtures/session/app.ts";
import { IdentityFake } from "../../../fixtures/session/server/layer.ts";
import * as Persistence from "../../../src/host/persistence.ts";
import { Store, type StorageFailure, StoreScope } from "../../../src/host/persistence.ts";
import { Fake } from "../../../src/host/testing/index.ts";
import { attachInspector } from "../../../src/host/inspect.ts";
import { RuntimeDefaults, runtimeSetup } from "../../../src/index.ts";
import { LIMITS } from "../../limits.ts";
import { pauseMs } from "../../react/dom.ts";

// The platform stores (Host R19, I32-I34, T11). Node has no IndexedDB, so `layerIndexedDb` runs
// over a stand-in of the parts it uses: an `indexedDB` whose open answers when the case says, and
// transactions whose requests answer in a later task, as IndexedDB's do. What the stand-in cannot
// show (Safari's bfcache answers, D1 to D3, a real `blocked`, quota on a real disk) is the
// browser tier's.

type Outcome = "success" | { readonly error: string } | { readonly throws: string };

// Answers a request in a later task, as IndexedDB does.
const later = (answer: () => void) => void Promise.resolve().then(answer);

// One transaction of the stand-in: each request answers by its outcome (success when none is
// given), or throws as it is made; the transaction completes once committed and every request
// answered, unless held; a failed request does not abort it, as on Safari's bfcache page.
const standInTransaction = (outcomes: ReadonlyArray<Outcome>, held: { value: boolean }) => {
  const heard = new Map<string, () => void>();
  const state = { made: 0, open: 0, committed: false, answered: false, aborts: 0 };

  const finish = () => {
    if (state.committed && state.open === 0 && !state.answered && !held.value) {
      state.answered = true;
      heard.get("complete")?.();
    }
  };

  const request = <A>(result: A) => {
    const own: Array<{ readonly type: string; readonly listener: () => void }> = [];
    const outcome = outcomes[state.made] ?? "success";

    state.made += 1;

    if (outcome !== "success" && "throws" in outcome)
      throw new DOMException("thrown", outcome.throws);

    state.open += 1;

    const failed = outcome !== "success";

    later(() => {
      state.open -= 1;

      for (const heardBy of own)
        if (heardBy.type === (failed ? "error" : "success")) heardBy.listener();
      finish();
    });

    return {
      addEventListener: (type: string, listener: () => void) => void own.push({ type, listener }),
      error: failed && "error" in outcome ? new DOMException("refused", outcome.error) : null,
      result,
    };
  };

  const transaction = {
    addEventListener: (type: string, listener: () => void) => void heard.set(type, listener),
    error: null,
    objectStore: () => ({
      put: () => request<IDBValidKey>("k"),
      add: () => request<IDBValidKey>("k"),
      delete: () => request(undefined),
      get: () => request<unknown>(undefined),
      getAll: () => request<ReadonlyArray<string>>([]),
      getAllKeys: () => request<ReadonlyArray<IDBValidKey>>([]),
    }),
    commit: () => {
      state.committed = true;
      finish();
    },
    abort: () => {
      state.aborts += 1;
      state.answered = true;
      heard.get("abort")?.();
    },
  };

  return { transaction, state, release: finish };
};

type StandIn = ReturnType<typeof standInTransaction>;

// An `indexedDB` stand-in whose database hands out the transactions `next` makes; once closed,
// its `transaction()` throws InvalidStateError, as a closed connection's does. `answer` answers
// the open.
const standInIndexedDb = (next: () => StandIn) => {
  const made: Array<StandIn> = [];

  const db = {
    closes: 0,
    onversionchange: Option.none<() => void>(),
    close: () => void (db.closes += 1),
    transaction: () => {
      if (db.closes > 0) throw new DOMException("closing", "InvalidStateError");

      const t = next();

      made.push(t);

      return t.transaction;
    },
  };

  const request = {
    result: db,
    error: null,
    onsuccess: () => undefined,
    onerror: () => undefined,
    onupgradeneeded: () => undefined,
  };

  Object.defineProperty(globalThis, "indexedDB", {
    configurable: true,
    value: { open: () => request },
  });
  Object.defineProperty(globalThis, "IDBKeyRange", {
    configurable: true,
    value: { bound: () => ({}) },
  });

  return { db, made, answer: () => request.onsuccess() };
};

// The stand-ins' globals, removed once a case ran: Node has neither.
const withoutGlobals = async (body: () => Promise<void>) => {
  try {
    await body();
  } finally {
    Reflect.deleteProperty(globalThis, "IDBKeyRange");
    Reflect.deleteProperty(globalThis, "indexedDB");
  }
};

const writes = [
  { key: "a", value: Option.some("1") },
  { key: "b", value: Option.some("2") },
];

const reasonOf = (exit: Exit.Exit<void, StorageFailure>) =>
  Exit.isFailure(exit)
    ? Option.map(Cause.findErrorOption(exit.cause), (e) => e.reason)
    : Option.none();

// A built `layerIndexedDb` of one app and scope, claimed by its load, given to `use`.
const claimed = <A>(use: (store: Store["Service"]) => Effect.Effect<A, StorageFailure>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const built = yield* Layer.build(
        Layer.provide(
          Persistence.layerIndexedDb({ database: "stand-in" }),
          Layer.succeed(StoreScope, { app: "app", scope: "scope" }),
        ),
      );

      const store = Context.get(built, Store);

      yield* store.load;

      return yield* use(store);
    }),
  );

// The batch's requests in order: the fence's add and delete, then a put per write; the put of
// the second write is the fourth.
const secondPut = (outcome: Outcome) => ["success", "success", "success", outcome] as const;

describe("flow-state/persistence ships both stores (Host R19; Persistence O1)", () => {
  it("Host R19, Persistence O1: layerMemory is exported from flow-state/persistence beside layerIndexedDb", () => {
    expect(Object.keys(Persistence)).toContain("layerMemory");
  });
});

describe("the Transaction table on layerIndexedDb (Host R19, I32, I33)", () => {
  it("Host R19, I33 (Story of the wrong ending): a batch whose transaction completes after a request failed InvalidStateError is refused aborted, never closed", () =>
    withoutGlobals(async () => {
      const writing = { calls: 0 };

      const opened = standInIndexedDb(() =>
        standInTransaction(writing.calls++ === 0 ? [] : secondPut({ error: "InvalidStateError" }), {
          value: false,
        }),
      );

      later(opened.answer);

      const exit = await Effect.runPromise(claimed((store) => Effect.exit(store.write(writes))));

      // Wrong ending: `closed`, which closes the edge for good on a connection that may be open.
      expect(reasonOf(exit)).toEqual(Option.some("aborted"));
    }));

  it("Host R19, I32: a request that throws while the batch is made aborts the transaction before the refusal, so no part of the batch lands", () =>
    withoutGlobals(async () => {
      const writing = { calls: 0 };

      const opened = standInIndexedDb(() =>
        standInTransaction(
          writing.calls++ === 0 ? [] : secondPut({ throws: "TransactionInactiveError" }),
          { value: false },
        ),
      );

      later(opened.answer);

      const exit = await Effect.runPromise(claimed((store) => Effect.exit(store.write(writes))));

      // Refused by the thrown error's name: TransactionInactiveError names no other reason.
      expect(reasonOf(exit)).toEqual(Option.some("failed"));
      expect(opened.made[1]?.state.aborts).toBe(1);
    }));

  it("Host R19: a request failed QuotaExceededError, then the transaction aborts: refused quota", () =>
    withoutGlobals(async () => {
      const writing = { calls: 0 };

      const opened = standInIndexedDb(() =>
        writing.calls++ === 0
          ? standInTransaction([], { value: false })
          : standInTransaction(secondPut({ error: "QuotaExceededError" }), { value: true }),
      );

      later(opened.answer);

      const exit = await Effect.runPromise(
        claimed((store) =>
          Effect.gen(function* () {
            const fiber = yield* Effect.forkChild(Effect.exit(store.write(writes)));

            yield* Effect.sleep("5 millis");
            opened.made[1]?.transaction.abort();

            return yield* Fiber.join(fiber);
          }),
        ),
      );

      expect(reasonOf(exit)).toEqual(Option.some("quota"));
    }));
});

describe("the Store connection table on layerIndexedDb (Host R19, I32, I34)", () => {
  it("Host R19, I32: with two batches out, the second refused at once by a connection a version change closed is answered only after the first, which lands", () =>
    withoutGlobals(async () => {
      const held = { value: true };
      const writing = { calls: 0 };

      const opened = standInIndexedDb(() =>
        standInTransaction([], writing.calls++ === 1 ? held : { value: false }),
      );

      later(opened.answer);

      const order = await Effect.runPromise(
        claimed((store) =>
          Effect.gen(function* () {
            const answers: Array<string> = [];

            const first = yield* Effect.forkChild(
              Effect.ensuring(
                Effect.exit(store.write(writes)),
                Effect.sync(() => void answers.push("first")),
              ),
            );

            yield* Effect.sleep("5 millis");
            opened.db.close();

            const second = yield* Effect.forkChild(
              Effect.ensuring(
                Effect.exit(store.write(writes)),
                Effect.sync(() => void answers.push("second")),
              ),
            );

            yield* Effect.sleep("5 millis");
            held.value = false;
            opened.made[1]?.release();

            return {
              answers,
              first: yield* Fiber.join(first),
              second: yield* Fiber.join(second),
            };
          }),
        ),
      );

      // Today the second batch's `closed` is answered first, and the edge reads it as the head's.
      expect(order.answers).toEqual(["first", "second"]);
      // The head landed: an adapter that refuses every call `closed` once closed fails here.
      expect(Exit.isSuccess(order.first)).toBe(true);
      expect(opened.made[1]?.state.aborts).toBe(0);
      expect(reasonOf(order.second)).toEqual(Option.some("closed"));
    }));

  it(
    "Host R19, I34: an open that never answers is reported at storageSilent; a disposal then ends, ready fails RuntimeDisposed, and the connection the open gets afterwards is closed at once",
    () =>
      withoutGlobals(async () => {
        const opened = standInIndexedDb(() => standInTransaction([], { value: false }));

        const runtime = runtimeSetup({
          app: workspace,
          scope: "blocked",
          persistence: {},
          services: Layer.merge(
            Layer.provide(IdentityFake, Fake.world),
            Persistence.layerIndexedDb({ database: "blocked" }),
          ),
        }).construct();

        const reports: Array<string> = [];

        attachInspector(
          runtime,
          (e) => void (e._tag === "Reported" ? reports.push(e.code) : undefined),
        );

        const booting = Effect.runFork(runtime.ready());

        // `storageSilent` (10 s) on the real clock, and a little more.
        await pauseMs(Duration.toMillis(RuntimeDefaults.storageSilent) + 200);

        // Today the open runs while the services Layer is built, outside the load task and its
        // silence watch: nothing is reported, and ready and the disposal both wait on the open.
        expect(reports).toContain("StorageSilent");

        const disposing = Effect.runFork(runtime.dispose());

        await pauseMs(50);

        expect(disposing.pollUnsafe()).toBeDefined();

        const ready = booting.pollUnsafe();

        const code =
          ready === undefined || Exit.isSuccess(ready)
            ? Option.none()
            : Option.map(Cause.findErrorOption(ready.cause), (e) => e.code);

        expect(code).toEqual(Option.some("RuntimeDisposed"));

        opened.answer();
        await pauseMs(5);

        expect(opened.db.closes).toBe(1);
      }),
    LIMITS.blockedOpenSilent,
  );
});
