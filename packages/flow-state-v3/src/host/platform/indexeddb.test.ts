import { Effect, Exit, Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { answerInOrder, clearAll, type Connection, writeBatch } from "./indexeddb.ts";

// A connection whose every transaction answers when committed: each request in turn by `outcomes`
// (success when unnamed), then the transaction completes, as Safari completes a transaction whose
// requests all failed in the back-forward cache. `commits` counts commit() calls, `begun`
// transactions.
const stubConnection = (outcomes: ReadonlyArray<"success" | "error">) => {
  const counts = { begun: 0, commits: 0 };

  const connection: Connection = {
    transaction: () => {
      counts.begun += 1;
      const heard = new Map<string, () => void>();
      const requests: Array<Map<string, () => void>> = [];

      const request = <A>(result: A) => {
        const own = new Map<string, () => void>();
        requests.push(own);

        return {
          addEventListener: (type: string, l: () => void) => void own.set(type, l),
          error: null,
          result,
        };
      };

      return {
        addEventListener: (type, listener) => void heard.set(type, listener),
        error: null,
        objectStore: () => ({
          put: () => request<IDBValidKey>("k"),
          add: () => request<IDBValidKey>("k"),
          get: () => request<unknown>(undefined),
          delete: () => request(undefined),
          getAll: () => request<ReadonlyArray<string>>(["text"]),
          getAllKeys: () => request<ReadonlyArray<IDBValidKey>>([["app", "scope", "k"]]),
        }),
        commit: () => {
          counts.commits += 1;

          for (const [n, own] of requests.entries()) own.get(outcomes[n] ?? "success")?.();
          heard.get("complete")?.();
        },
        abort: () => heard.get("abort")?.(),
      };
    },
  };

  return { connection, counts };
};

const place = { app: "app", scope: "scope" };

const writes = [
  { key: "a", value: Option.some("1") },
  { key: "b", value: Option.none() },
];

describe("the IndexedDB adapter's answers (WriteAhead R12; Safari D1)", () => {
  it("WriteAhead R12: a batch whose every request succeeded and whose transaction completed lands", async () => {
    const { connection } = stubConnection([]);

    expect(
      Exit.isSuccess(
        await Effect.runPromiseExit(writeBatch(answerInOrder(), connection, place, 1, writes)),
      ),
    ).toBe(true);
  });

  it("WriteAhead R12: a batch with a failed request is refused even when its transaction completes", async () => {
    const { connection } = stubConnection(["success", "error"]);

    const exit = await Effect.runPromiseExit(
      writeBatch(answerInOrder(), connection, place, 1, writes),
    );

    expect(Exit.isFailure(exit)).toBe(true);
  });
});

describe("a batch and a clear commit at once (Safari D3)", () => {
  it("Safari D3: a write and a clear each call commit() as they are made, one per transaction", () => {
    Object.defineProperty(globalThis, "IDBKeyRange", {
      configurable: true,
      value: { bound: () => ({}) },
    });
    const { connection, counts } = stubConnection([]);

    // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- the stub answers inside commit(), so an uncommitted transaction fails at once
    Effect.runSync(writeBatch(answerInOrder(), connection, place, 1, writes));

    // Node has no IDBKeyRange: the clear's range is a stand-in there, removed once it ran.
    // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- the stub answers inside commit(), so an uncommitted transaction fails at once
    Effect.runSync(
      clearAll(answerInOrder(), connection, place, 1).pipe(
        Effect.ensuring(Effect.sync(() => Reflect.deleteProperty(globalThis, "IDBKeyRange"))),
      ),
    );

    expect(counts).toEqual({ begun: 2, commits: 2 });
  });
});
