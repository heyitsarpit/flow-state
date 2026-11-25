import { Context, Effect, Layer, Option } from "effect";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { layerIndexedDb } from "../../../src/host/platform/indexeddb.ts";
import { Store, StoreScope } from "../../../src/host/persistence.ts";
import { epochCases } from "./epoch-cases.ts";

// The IndexedDB adapter's epoch in Node, over a stand-in for the page's IndexedDB that keeps
// IndexedDB's own rules: requests run in order, a transaction's writes apply only when it
// completes and none when it aborts, and a closed connection throws InvalidStateError
// (Persistence O7 with the fence, Persistence O1, O7, Restore R10). The browser runner checks the same cases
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

  const database = () => {
    let closed = false;

    return {
      close: () => void (closed = true),
      onversionchange: null,
      createObjectStore: () => ({}),
      transaction: (_name: string, mode: string, options?: { readonly durability?: string }) => {
        if (closed) throw new DOMException("closed", "InvalidStateError");
        const seen: Opened = { mode, durability: options?.durability, ops: [], outcome: "open" };
        opened.push(seen);
        const staged = new Map(records);
        const queue: Array<() => void> = [];
        const heard = new Map<string, Array<() => void>>();
        let aborted = false;

        const tx = {
          error: null as DOMException | null,
          addEventListener: (type: string, l: () => void) =>
            void heard.set(type, [...(heard.get(type) ?? []), l]),
          abort: () => {
            aborted = true;
            tx.error = new DOMException("aborted", "AbortError");
          },
          commit: () => {
            queueMicrotask(() => {
              for (const run of queue) {
                if (aborted) break;
                run();
              }

              seen.outcome = aborted ? "abort" : "complete";

              if (!aborted) {
                records.clear();
                for (const [k, v] of staged) records.set(k, v);
              }

              for (const l of heard.get(aborted ? "abort" : "complete") ?? []) l();
            });
          },
          objectStore: () => {
            const request = <A>(op: string, act: () => A) => {
              const r = {
                result: undefined as A | undefined,
                error: null as DOMException | null,
                listeners: new Map<string, Array<() => void>>(),
                addEventListener: (type: string, l: () => void) =>
                  void r.listeners.set(type, [...(r.listeners.get(type) ?? []), l]),
              };

              queue.push(() => {
                seen.ops.push(op);
                r.result = act();
                for (const l of r.listeners.get("success") ?? []) l();
              });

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

beforeEach(() => {
  world = makeIndexedDb();
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: world.factory });
  Object.defineProperty(globalThis, "IDBKeyRange", { configurable: true, value: { bound } });
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, "indexedDB");
  Reflect.deleteProperty(globalThis, "IDBKeyRange");
});

epochCases("layerIndexedDb over IndexedDB's rules", () => layerIndexedDb({ database: "epoch" }));

const used = (body: (store: Store["Service"]) => Effect.Effect<unknown, unknown>) =>
  Effect.runPromise(
    Effect.scoped(
      Layer.build(
        Layer.provide(
          layerIndexedDb({ database: "epoch" }),
          Layer.succeed(StoreScope, { app: "a", scope: "s" }),
        ),
      ).pipe(Effect.flatMap((built) => body(Context.get(built, Store)))),
    ),
  );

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

  it("Persistence O7: the load claims and reads in one transaction: it writes the epoch and reads the scope", async () => {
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

  it("Persistence O7: a write checks the epoch first, inside its own transaction", async () => {
    await used((store) =>
      Effect.andThen(store.load, store.write([{ key: "k", value: Option.some("v") }])),
    );

    expect(world.opened[1]?.ops[0]).toBe("get");
  });
});
