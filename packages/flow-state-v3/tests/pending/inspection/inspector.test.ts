import { Effect, Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { attachInspector, type InspectorRecord } from "../../../src/host/inspect.ts";
import { FlowError, RuntimeDefaults } from "../../../src/index.ts";
import {
  CardEntry,
  cardShopSetup,
  checkoutCard,
  enteredCard,
} from "../../../fixtures/shop/pending/inspection.ts";

// Inspector sinks (Inspection R8, R9, I6, I7; the SinkLife table). Each record a sink gets has
// the Runtime-wide sequence; a buffer keeps the newest `capacity` of them.

const booted = async () => {
  const runtime = cardShopSetup.construct();
  await Effect.runPromise(runtime.ready());

  return runtime;
};

const sequencesOf = (records: ReadonlyArray<InspectorRecord>) =>
  records.flatMap((record) => ("sequence" in record ? [record.sequence] : []));

const tagsOf = (records: ReadonlyArray<InspectorRecord>) => records.map((record) => record._tag);

const codeOf = (run: () => unknown) => {
  try {
    run();

    return "attached";
  } catch (error) {
    return error instanceof FlowError ? error.code : `not a FlowError: ${String(error)}`;
  }
};

const rejectionOf = async (pending: Promise<void>) => {
  try {
    await pending;

    return "resolved";
  } catch (error) {
    return error instanceof FlowError ? error.code : `not a FlowError: ${String(error)}`;
  }
};

// Five turns on the card: each accepted turn adds at least one record.
const fiveTurns = (runtime: Awaited<ReturnType<typeof booted>>) => {
  const card = runtime.ensureActor(checkoutCard);

  for (let i = 0; i < 5; i += 1) card.send(i % 2 === 0 ? enteredCard : CardEntry.E.Cleared());
};

describe("a bounded buffer keeps the newest records (Inspection R8, I7)", () => {
  it("Inspection R8: capacity 2 keeps the last two records, in sequence order, and the gap shows in the sequences", async () => {
    const runtime = await booted();
    const buffer = attachInspector(runtime, { capacity: 2 });
    fiveTurns(runtime);
    await buffer.drain();

    const sequences = sequencesOf(buffer.snapshot().records);

    expect(sequences.length).toBe(2);
    expect(sequences[1]).toBe((sequences[0] ?? 0) + 1);
    expect(sequences[0]).toBeGreaterThan(2);
    await buffer.dispose();
    await Effect.runPromise(runtime.dispose());
  });

  it("Inspection R8: clear empties the window and the next record keeps counting from the sequence", async () => {
    const runtime = await booted();
    const buffer = attachInspector(runtime, { capacity: 8 });
    fiveTurns(runtime);
    await buffer.drain();
    const last = sequencesOf(buffer.snapshot().records).at(-1) ?? 0;
    buffer.clear();

    expect(buffer.snapshot().records).toEqual([]);

    runtime.ensureActor(checkoutCard).send(enteredCard);
    await buffer.drain();

    expect(sequencesOf(buffer.snapshot().records)[0]).toBe(last + 1);
    await buffer.dispose();
    await Effect.runPromise(runtime.dispose());
  });

  it("Inspection R8: capacity 0 keeps nothing and drain still resolves", async () => {
    const runtime = await booted();
    const buffer = attachInspector(runtime, { capacity: 0 });
    fiveTurns(runtime);
    await buffer.drain();

    expect(buffer.snapshot().records).toEqual([]);
    await buffer.dispose();
    await Effect.runPromise(runtime.dispose());
  });

  it("Inspection R8: the default capacity is RuntimeDefaults.inspectorCapacity, a whole number above 0", async () => {
    const runtime = await booted();
    const buffer = attachInspector(runtime, {});
    fiveTurns(runtime);
    await buffer.drain();

    const defaults = Schema.decodeUnknownSync(
      Schema.Struct({ inspectorCapacity: Schema.Int.check(Schema.isGreaterThan(0)) }),
    )(RuntimeDefaults);

    expect(defaults.inspectorCapacity).toBeGreaterThan(0);
    expect(buffer.snapshot().records.length).toBeGreaterThan(0);
    await buffer.dispose();
    await Effect.runPromise(runtime.dispose());
  });

  it("Inspection R8: records are delivered on a later task, never inside the turn", async () => {
    const runtime = await booted();
    const buffer = attachInspector(runtime, { capacity: 8 });
    runtime.ensureActor(checkoutCard).send(enteredCard);

    expect(buffer.snapshot().records).toEqual([]);

    await buffer.drain();

    expect(buffer.snapshot().records.length).toBeGreaterThan(0);
    await buffer.dispose();
    await Effect.runPromise(runtime.dispose());
  });

  it("Inspection R8: a callback runs after the turn is published, never inside it", async () => {
    const runtime = await booted();
    const card = runtime.ensureActor(checkoutCard);
    let calls = 0;
    attachInspector(runtime, () => void (calls += 1));
    card.send(enteredCard);

    expect([Option.map(card.getSnapshot(), (s) => s.state), calls]).toEqual([
      Option.some("ENTERED"),
      0,
    ]);

    await Effect.runPromise(Effect.yieldNow);

    expect(calls).toBeGreaterThan(0);
    await Effect.runPromise(runtime.dispose());
  });

  it("SinkLife: dispose is idempotent, a disposed buffer keeps its last window and gets no more records", async () => {
    const runtime = await booted();
    const buffer = attachInspector(runtime, { capacity: 8 });
    fiveTurns(runtime);
    await buffer.dispose();
    const window = buffer.snapshot().records;
    await buffer.dispose();
    runtime.ensureActor(checkoutCard).send(enteredCard);
    await Effect.runPromise(Effect.yieldNow);

    expect(buffer.snapshot().records).toEqual(window);
    expect(window.length).toBeGreaterThan(0);
    await Effect.runPromise(runtime.dispose());
  });
});

describe("sink refusals and late attachment (Inspection R9)", () => {
  for (const capacity of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])
    it(`Inspection R9: capacity ${String(capacity)} throws InvalidInspectorCapacity before attaching`, async () => {
      const runtime = await booted();

      expect(codeOf(() => attachInspector(runtime, { capacity }))).toBe("InvalidInspectorCapacity");
      await Effect.runPromise(runtime.dispose());
    });

  it("Inspection R9: one callback attaches once; again, to this or another Runtime, throws InspectorAlreadyAttached", async () => {
    const a = await booted();
    const b = await booted();
    const callback = () => undefined;
    attachInspector(a, callback);

    expect(codeOf(() => attachInspector(a, callback))).toBe("InspectorAlreadyAttached");
    expect(codeOf(() => attachInspector(b, callback))).toBe("InspectorAlreadyAttached");
    await Effect.runPromise(a.dispose());
    await Effect.runPromise(b.dispose());
  });

  it("Inspection R9: attaching to a disposed Runtime throws RuntimeDisposed", async () => {
    const runtime = await booted();
    await Effect.runPromise(runtime.dispose());

    expect(codeOf(() => attachInspector(runtime, { capacity: 4 }))).toBe("RuntimeDisposed");
  });

  it("Inspection R9: a buffer attached before ready sees every record from sequence 1, with no Missed record", async () => {
    const runtime = cardShopSetup.construct();
    const buffer = attachInspector(runtime, { capacity: 64 });
    await Effect.runPromise(runtime.ready());
    await buffer.drain();
    const records = buffer.snapshot().records;

    expect(sequencesOf(records)[0]).toBe(1);
    expect(tagsOf(records)).not.toContain("Missed");
    await buffer.dispose();
    await Effect.runPromise(runtime.dispose());
  });

  it("Inspection R9: a late buffer starts with Missed naming the last sequence it missed, then a Snapshot record", async () => {
    const runtime = await booted();
    fiveTurns(runtime);
    await Effect.runPromise(Effect.yieldNow);
    const buffer = attachInspector(runtime, { capacity: 64 });
    await buffer.drain();
    const records = buffer.snapshot().records;
    const first = records[0];

    expect(tagsOf(records).slice(0, 2)).toEqual(["Missed", "Snapshot"]);
    expect(first !== undefined && "through" in first ? first.through : 0).toBeGreaterThan(0);
    await buffer.dispose();
    await Effect.runPromise(runtime.dispose());
  });

  it("Inspection R9: a throwing callback detaches alone; its drain and dispose reject InspectorSinkFailed; the buffer gets one SinkFailed record", async () => {
    const runtime = await booted();
    let calls = 0;

    const failing = attachInspector(runtime, () => {
      calls += 1;

      if (calls === 3) throw new Error("dashboard crashed");
    });

    const buffer = attachInspector(runtime, { capacity: 64 });
    fiveTurns(runtime);
    await buffer.drain();
    const failedRecords = tagsOf(buffer.snapshot().records).filter((tag) => tag === "SinkFailed");

    expect(calls).toBe(3);
    expect(failedRecords.length).toBe(1);
    expect(await rejectionOf(Promise.resolve().then(() => failing.dispose()))).toBe(
      "InspectorSinkFailed",
    );
    await buffer.dispose();
    await Effect.runPromise(runtime.dispose());
  });
});
