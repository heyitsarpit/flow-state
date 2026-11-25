import { Cause, Context, Effect, Exit, Layer, Option, Schema, Scope } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { CATALOG } from "../../../src/core/catalog.ts";
import { heldUntilReleased } from "../../../src/host/close.ts";
import { Store, StorageFailure } from "../../../src/host/persistence.ts";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../../../src/index.ts";

// The forget is one atomic `clear`, with no load first (Restore R10; Restore R10), and the store's
// new refusal `fenced` reaches the forget's report (Persistence O7).

const Memo = definition({
  id: "Pending/Memo",
  persist: true,
  states: ["OPEN"],
  events: { Write: { text: Schema.String } },
  memory: { text: Flow.initial(Schema.String, "") },
});

const MemoMachine = machine(Memo, ({ S }) => ({
  default: S.OPEN,
  on: { Write: { updateMemory: ({ event }) => ({ text: event.text }) } },
}));

const memos = app({ id: "pending-forget", machines: { memo: MemoMachine } });

// A store over one Map that counts each call by its kind, and answers `clear` as told.
const countingStore = (clearAnswer: Effect.Effect<void, StorageFailure>) => {
  const records = new Map<string, string>();
  const calls: Array<string> = [];

  const layer = Layer.succeed(
    Store,
    Store.of({
      load: Effect.sync(() => {
        calls.push("load");

        return new Map(records);
      }),
      write: (batch) =>
        Effect.sync(() => {
          calls.push("write");

          for (const w of batch)
            Option.match(w.value, {
              onNone: () => records.delete(w.key),
              onSome: (text) => records.set(w.key, text),
            });
        }),
      clear: Effect.andThen(
        Effect.sync(() => calls.push("clear")),
        Effect.andThen(
          clearAnswer,
          Effect.sync(() => records.clear()),
        ),
      ),
    }),
  );

  return { layer, calls, records };
};

const forgetOver = (given: ReturnType<typeof countingStore>) =>
  Effect.gen(function* () {
    const runtime = runtimeSetup({
      app: memos,
      scope: "s",
      persistence: { captureMs: 0 },
      services: given.layer,
    }).construct();

    yield* runtime.ready();
    runtime.ensureActor(actorRef(MemoMachine, "m1")).send(Memo.E.Write({ text: "milk" }));
    yield* Effect.sleep("20 millis");
    const before = given.calls.length;
    const disposed = yield* Effect.exit(runtime.dispose({ forget: true }));

    return { disposed, during: given.calls.slice(before) };
  });

describe("the forget is one clear (Restore R10; Restore R10)", () => {
  it("Restore R10: dispose({ forget: true }) calls the store's clear once, last, and loads nothing (the disposal's own save may come first)", async () => {
    const given = countingStore(Effect.void);
    const { disposed, during } = await Effect.runPromise(forgetOver(given));

    expect(Exit.isSuccess(disposed)).toBe(true);
    expect(during.filter((c) => c !== "write")).toEqual(["clear"]);
    expect(during.at(-1)).toBe("clear");
    expect([...given.records]).toEqual([]);
  });

  it("Persistence O7: a forget whose clear is refused fenced rejects dispose with StorageFailure fenced", async () => {
    const given = countingStore(Effect.fail(new StorageFailure({ reason: "fenced" })));
    const { disposed } = await Effect.runPromise(forgetOver(given));

    const reasons = Exit.match(disposed, {
      onSuccess: () => [],
      onFailure: (cause) =>
        Option.match(Cause.findErrorOption(cause), {
          onNone: () => [],
          onSome: (e: { readonly diagnostics: ReadonlyArray<{ readonly details: unknown }> }) =>
            e.diagnostics.map((d) => d.details),
        }),
    });

    expect(reasons).toContainEqual({ reason: "fenced" });
  });

  it("Persistence O1: once the services release, the held Store refuses clear with closed without reaching the store", async () => {
    const given = countingStore(Effect.void);

    const exit = await Effect.runPromise(
      Effect.gen(function* () {
        const services = yield* Scope.make();
        const inner = yield* Layer.buildWithScope(given.layer, services);
        const held = yield* heldUntilReleased(Context.get(inner, Store), services);
        yield* Scope.close(services, Exit.void);

        return yield* Effect.exit(held.clear);
      }),
    );

    expect(
      Exit.isFailure(exit) &&
        Option.exists(
          Cause.findErrorOption(exit.cause),
          (e: StorageFailure) => e.reason === "closed",
        ),
    ).toBe(true);
    expect(given.calls).toEqual([]);
  });

  it("Persistence O7: fenced is one of the StorageFailure reasons a store answers", () => {
    expect(CATALOG.StorageFailure.reasons).toContain("fenced");
  });
});
