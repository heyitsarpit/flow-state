/* oxlint-disable lint-bomb/no-runtime-typeof, lint-bomb/no-nested-conditional-expression, lint-bomb/prefer-inferred-return-types, lint-bomb/require-safety-comment-for-type-assertion, typescript/no-unsafe-type-assertion, flow-state/no-json-stringify, lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts, flow-state/no-timers, lint-bomb/no-module-level-mutable-state -- a stand-in for the page's IndexedDB in the DOM's own shapes: its keys compare by type, its fields are null until set, its answers come in microtasks, and the page has one global factory */
import { Context, Effect, Layer, Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { layerIndexedDb, Store, StoreScope } from "../../src/host/persistence.ts";
import { epochCases } from "./epoch-cases.ts";

// The IndexedDB adapter's epoch in Node, over a stand-in for the page's IndexedDB that keeps
// IndexedDB's own rules: requests run in order, a transaction's writes apply only when it
// completes and none when it aborts, and a closed connection throws InvalidStateError
// (Host R16 with the fence, Persistence O1, O7, Restore R10). The browser runner checks the same cases
// on real IndexedDB through `storeContract`.

type Key = string | number | ReadonlyArray<Key>;

// IndexedDB's key order: numbers before strings before arrays, arrays item by item.
const rank = (k: Key) => (typeof k === "number" ? 0 : typeof k === "string" ? 1 : 2);

const compare = (a: Key, b: Key): number => {
  if (rank(a) !== rank(b)) return rank(a) - rank(b);

  if (Array.isArray(a) && Array.isArray(b)) {
    for (let n = 0; n < Math.min(a.length, b.length); n++) {
      const c = compare(a[n] as Key, b[n] as Key);

      if (c !== 0) return c;
    }

    return a.length - b.length;
  }

  return a < b ? -1 : a > b ? 1 : 0;
};

type Range = { readonly lower: Key; readonly upper: Key; readonly includes: (k: Key) => boolean };

const bound = (lower: Key, upper: Key): Range => ({
  lower,
  upper,
  includes: (k) => compare(lower, k) <= 0 && compare(k, upper) <= 0,
});

const textOf = (k: Key) => JSON.stringify(k);

// Every transaction the adapter opened: its mode, its options and what it did.
type Opened = {
  readonly mode: string;
  readonly durability: string | undefined;
  readonly ops: Array<string>;
  outcome: "open" | "complete" | "abort";
};

const makeIndexedDb = () => {
  const records = new Map<string, { readonly key: Key; readonly value: unknown }>();
  const opened: Array<Opened> = [];
  // Transactions on the one store run one after another, in creation order: each starts once the
  // one created before it has finished, and reads the records as that one left them.
  let turn: Promise<void> = Promise.resolve();

  const database = () => {
    let closed = false;

    return {
      close: () => void (closed = true),
      onversionchange: null,
      createObjectStore: () => ({}),
      // IndexedDB's own rules: each request runs in order in a later task whether or not the
      // transaction was committed; a request's error aborts the transaction (no listener here
      // prevents it); after commit() no request may be made; once no request is left and the
      // last success has been heard, the transaction completes.
      transaction: (_name: string, mode: string, options?: { readonly durability?: string }) => {
        if (closed) throw new DOMException("closed", "InvalidStateError");
        const seen: Opened = { mode, durability: options?.durability, ops: [], outcome: "open" };
        opened.push(seen);
        const before = turn;
        const finished = Promise.withResolvers<void>();
        turn = finished.promise;
        let staged = new Map(records);
        let started = false;
        const queue: Array<() => void> = [];
        const heard = new Map<string, Array<() => void>>();
        let committing = false;
        let scheduled = false;

        const finish = (outcome: "complete" | "abort") => {
          if (seen.outcome !== "open") return;
          seen.outcome = outcome;

          if (outcome === "complete") {
            records.clear();

            for (const [k, v] of staged) records.set(k, v);
          }

          finished.resolve();

          for (const l of heard.get(outcome) ?? []) l();
        };

        const drain = () => {
          scheduled = false;

          if (!started) {
            started = true;
            staged = new Map(records);
          }

          while (queue.length > 0 && seen.outcome === "open") queue.shift()?.();

          if (seen.outcome === "open" && queue.length === 0) finish("complete");
        };

        const schedule = () => {
          if (scheduled) return;
          scheduled = true;
          void before.then(() => queueMicrotask(drain));
        };

        const tx = {
          error: null as DOMException | null,
          addEventListener: (type: string, l: () => void) =>
            void heard.set(type, [...(heard.get(type) ?? []), l]),
          abort: () => {
            if (committing || seen.outcome !== "open")
              throw new DOMException("finishing", "InvalidStateError");
            tx.error = new DOMException("aborted", "AbortError");
            finish("abort");
          },
          commit: () => {
            if (committing) throw new DOMException("committing", "InvalidStateError");
            committing = true;
            schedule();
          },
          objectStore: () => {
            const request = <A>(op: string, act: () => A) => {
              if (committing || seen.outcome !== "open")
                throw new DOMException("inactive", "TransactionInactiveError");

              const r = {
                result: undefined as A | undefined,
                error: null as DOMException | null,
                listeners: new Map<string, Array<() => void>>(),
                addEventListener: (type: string, l: () => void) =>
                  void r.listeners.set(type, [...(r.listeners.get(type) ?? []), l]),
              };

              queue.push(() => {
                seen.ops.push(op);

                try {
                  r.result = act();
                } catch (e) {
                  r.error = e as DOMException;

                  for (const l of r.listeners.get("error") ?? []) l();
                  tx.error = r.error;
                  finish("abort");

                  return;
                }

                for (const l of r.listeners.get("success") ?? []) l();
              });
              schedule();

              return r;
            };

            const inRange = (range: Range) =>
              [...staged.values()]
                .filter((r) => range.includes(r.key))
                .toSorted((a, b) => compare(a.key, b.key));

            return {
              put: (value: unknown, key: Key) =>
                request("put", () => {
                  staged.set(textOf(key), { key, value });

                  return key;
                }),
              add: (value: unknown, key: Key) =>
                request("add", () => {
                  if (staged.has(textOf(key))) throw new DOMException("exists", "ConstraintError");
                  staged.set(textOf(key), { key, value });

                  return key;
                }),
              get: (key: Key) => request("get", () => staged.get(textOf(key))?.value),
              delete: (key: Key | Range) =>
                request("delete", () => {
                  for (const [text, r] of staged)
                    if (
                      !Array.isArray(key) && typeof key === "object" && "includes" in key
                        ? key.includes(r.key)
                        : text === textOf(key as Key)
                    )
                      staged.delete(text);
                }),
              getAll: (range: Range) => request("getAll", () => inRange(range).map((r) => r.value)),
              getAllKeys: (range: Range) =>
                request("getAllKeys", () => inRange(range).map((r) => r.key)),
            };
          },
        };

        return tx;
      },
    };
  };

  const factory = {
    open: () => {
      const req = {
        result: database(),
        error: null,
        onupgradeneeded: null as null | (() => void),
        onsuccess: null as null | (() => void),
        onerror: null as null | (() => void),
      };

      queueMicrotask(() => req.onsuccess?.());

      return req;
    },
  };

  return { factory, opened, records };
};

let world = makeIndexedDb();

// A fresh stand-in as the page's IndexedDB: the contract's cases share one, each in its own scope;
// each adapter row below starts its own.
const install = () => {
  world = makeIndexedDb();
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: world.factory });
  Object.defineProperty(globalThis, "IDBKeyRange", { configurable: true, value: { bound } });
};

install();

epochCases("layerIndexedDb over IndexedDB's rules", () => layerIndexedDb({ database: "epoch" }));

const used = (body: (store: Store["Service"]) => Effect.Effect<unknown, unknown>) => {
  install();

  return Effect.runPromise(
    Effect.scoped(
      Layer.build(
        Layer.provide(
          layerIndexedDb({ database: "epoch" }),
          Layer.succeed(StoreScope, { app: "a", scope: "s" }),
        ),
      ).pipe(Effect.flatMap((built) => body(Context.get(built, Store)))),
    ),
  );
};

describe("the IndexedDB adapter asks strict durability and claims in one transaction (Persistence O1, O7)", () => {
  it("Persistence O1: the load's transaction is readwrite with durability strict", async () => {
    await used((store) => store.load);

    expect(world.opened.map((t) => [t.mode, t.durability])).toEqual([["readwrite", "strict"]]);
  });

  it("Persistence O1: a write's transaction is readwrite with durability strict", async () => {
    await used((store) =>
      Effect.andThen(store.load, store.write([{ key: "k", value: Option.some("v") }])),
    );

    expect(world.opened.slice(1).map((t) => [t.mode, t.durability])).toEqual([
      ["readwrite", "strict"],
    ]);
  });

  it("Persistence O1, Restore R10: clear's transaction is readwrite with durability strict", async () => {
    await used((store) => Effect.andThen(store.load, store.clear));

    expect(world.opened.slice(1).map((t) => [t.mode, t.durability])).toEqual([
      ["readwrite", "strict"],
    ]);
  });

  it("Host R16: the load claims and reads in one transaction: it writes the epoch and reads the scope", async () => {
    await used((store) => store.load);

    expect(world.opened).toHaveLength(1);
    expect(world.opened[0]?.ops).toContain("put");
    expect(world.opened[0]?.ops).toContain("getAll");
  });

  it("Restore R10: clear is one transaction that reads no record of the scope before it deletes them", async () => {
    await used((store) => Effect.andThen(store.load, store.clear));

    const cleared = world.opened.slice(1);

    expect(cleared).toHaveLength(1);
    expect(cleared[0]?.ops).not.toContain("getAll");
    expect(cleared[0]?.ops).toContain("delete");
    expect(cleared[0]?.outcome).toBe("complete");
  });

  it("Host R16: a write checks the fence first, inside its own transaction, reading nothing", async () => {
    await used((store) =>
      Effect.andThen(store.load, store.write([{ key: "k", value: Option.some("v") }])),
    );

    expect(world.opened[1]?.ops[0]).toBe("add");
    expect(world.opened[1]?.ops).not.toContain("get");
  });
});
