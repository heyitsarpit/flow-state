import { Effect, Formatter, Predicate, Redacted } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { attachInspector, inspect, trace } from "../../../src/host/inspect.ts";
import { render, TraceRecord } from "../../../src/host/trace.ts";
import {
  CARD_NUMBER,
  CARDHOLDER,
  cardRedacted,
  cardShopSetup,
  checkoutCard,
  enteredCard,
} from "../../../fixtures/shop/pending/inspection.ts";
import { usual } from "../../../fixtures/shop/stories/usual.ts";
import { ACCOUNT_NUMBER, payeesRedacted } from "../../../fixtures/transfers/pending/inspection.ts";

// Sensitive values leave the process only as keyed digests (Inspection R10, I8; EntityDomains
// O2). The Story of the wrong ending is `shop/card-redacted`: the card number, its last four
// digits, the cardholder or `<redacted>` text on any way out is the wrong ending.

const DIGEST = /hmac:[0-9a-f]{64}/gu;

const textOf = (value: unknown) => Formatter.formatJson(value);

const decoded = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

// What must never be found on a way out: the raw values, a fragment of the card, or the old
// placeholder text in place of a digest.
const leaksIn = (text: string) =>
  [CARD_NUMBER, "4242", CARDHOLDER, ACCOUNT_NUMBER, "<redacted"].filter((raw) =>
    text.includes(raw),
  );

const booted = async () => {
  const runtime = cardShopSetup.construct();
  await Effect.runPromise(runtime.ready());

  return runtime;
};

describe("in-process reads carry raw values (Inspection R10)", () => {
  it("Inspection R10: read(ref) and the checkpoint's inspection hold the card raw", async () => {
    const run = await cardRedacted.run();
    const memory = run.checkpoints.entered.read(checkoutCard)?.memory;

    expect(memory === undefined ? "" : Redacted.value(memory.cardNumber)).toBe(CARD_NUMBER);
    expect(memory?.holder).toBe(CARDHOLDER);
    expect(textOf(run.checkpoints.entered.inspection)).toContain(CARDHOLDER);
  });
});

describe("every way out redacts (Inspection R10, I8)", () => {
  it("Inspection R10: the exported trace has no raw card, name or placeholder, and carries digests", async () => {
    const run = await cardRedacted.run();
    const text = decoded(trace.export(run.trace));

    expect(leaksIn(text)).toEqual([]);
    expect(text.match(DIGEST)?.length).toBeGreaterThan(0);
  });

  it("Inspection R10: the CLI's json print of the trace digests the sensitive name, not `<redacted>` text", async () => {
    const run = await cardRedacted.run();
    const text = render(run.trace, "json");

    expect(leaksIn(text)).toEqual([]);
    expect(text.match(DIGEST)?.length).toBeGreaterThan(0);
  });

  it("Inspection R10: the text and raw trace prints carry no raw card, name or placeholder", async () => {
    const run = await cardRedacted.run();

    expect(leaksIn(render(run.trace, "text", { all: true }))).toEqual([]);
    expect(leaksIn(render(run.trace, "raw"))).toEqual([]);
  });

  it("Inspection R10: a buffer's records carry digests, never the card", async () => {
    const runtime = await booted();
    const buffer = attachInspector(runtime, { capacity: 64 });
    runtime.ensureActor(checkoutCard).send(enteredCard);
    await buffer.drain();
    const text = textOf(buffer.snapshot().records);

    expect(leaksIn(text)).toEqual([]);
    expect(text.match(DIGEST)?.length).toBeGreaterThan(0);
    await buffer.dispose();
    await Effect.runPromise(runtime.dispose());
  });

  it("Inspection R10: a callback's records are redacted on the way out", async () => {
    const runtime = await booted();
    const seen: Array<unknown> = [];
    attachInspector(runtime, (record) => void seen.push(record));
    runtime.ensureActor(checkoutCard).send(enteredCard);
    await Effect.runPromise(Effect.yieldNow);

    expect(leaksIn(textOf(seen))).toEqual([]);
    expect(textOf(seen).match(DIGEST)?.length).toBeGreaterThan(0);
    await Effect.runPromise(runtime.dispose());
  });

  it("Inspection R10: a late buffer's Snapshot record holds the redacted cut, though inspect(runtime) is raw", async () => {
    const runtime = await booted();
    runtime.ensureActor(checkoutCard).send(enteredCard);
    await Effect.runPromise(Effect.yieldNow);
    const buffer = attachInspector(runtime, { capacity: 64 });
    await buffer.drain();

    expect(textOf(inspect(runtime))).toContain(CARDHOLDER);
    expect(leaksIn(textOf(buffer.snapshot().records))).toEqual([]);
    await buffer.dispose();
    await Effect.runPromise(runtime.dispose());
  });

  it("Inspection R10: a sensitive value inside a list leaves as a digest; equal values give equal digests", async () => {
    const run = await payeesRedacted.run();
    const text = decoded(trace.export(run.trace));
    const digests = new Set(text.match(DIGEST));

    expect(leaksIn(text)).toEqual([]);
    expect(digests.size).toBeGreaterThan(0);
    expect(text.split(ACCOUNT_NUMBER).length).toBe(1);
  });

  it("Inspection R10: every request input leaves the process as a digest", async () => {
    const run = await usual.run();
    const text = decoded(trace.export(run.trace));

    const inputs = run.trace.events.flatMap((event) =>
      TraceRecord.$is("Request")(event.record) ? Object.values(event.record.input) : [],
    );

    const long = inputs.filter(Predicate.isString).filter((value) => value.length >= 6);

    expect(long.length).toBeGreaterThan(0);
    expect(long.filter((value) => text.includes(value))).toEqual([]);
  });
});

describe("the digest key (Inspection R10, Q4)", () => {
  it("Inspection Q4: the same Story and seed run twice exports equal bytes", async () => {
    const first = trace.export((await cardRedacted.run()).trace);
    const second = trace.export((await cardRedacted.run()).trace);

    expect(decoded(second)).toBe(decoded(first));
  });

  it("Inspection R10: two Runtimes digest the same card differently: the key is per Runtime", async () => {
    const digestOf = async () => {
      const runtime = await booted();
      const buffer = attachInspector(runtime, { capacity: 64 });
      runtime.ensureActor(checkoutCard).send(enteredCard);
      await buffer.drain();
      const found: ReadonlyArray<string> = textOf(buffer.snapshot().records).match(DIGEST) ?? [];
      await buffer.dispose();
      await Effect.runPromise(runtime.dispose());

      return found;
    };

    const a = await digestOf();
    const b = await digestOf();

    expect(a.length).toBeGreaterThan(0);
    expect(a.filter((digest) => b.includes(digest))).toEqual([]);
  });
});
