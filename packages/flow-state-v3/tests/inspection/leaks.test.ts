import { Effect, Formatter, Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { attachInspector, trace } from "../../src/host/inspect.ts";
import { render } from "../../src/host/trace.ts";
import {
  propertyTest,
  PropertyTestFailed,
  samplesOf,
  Story,
  StoryFailed,
  traceView,
} from "../../src/host/testing/index.ts";
import { runRules } from "../../fixtures/rules.ts";
import {
  BACKUP,
  GLUED_HOLDER,
  GluedCheck,
  gluedCheck,
  gluedCheckSetup,
  gluedRefused,
  holderReadBack,
  HINT,
  hintChanged,
  holderRuleThrew,
  KeptCard,
  LABELLED,
  MAIN,
  MEMBER,
  NEXT_HINT,
  NICKNAMED,
  PIN,
  SEEN,
  Wallet,
  wallet,
  walletFilled,
  walletShopSetup,
} from "../../fixtures/shop/wallet.ts";

// Every sensitive value leaves the process as its keyed digest, whatever its type or container
// (Inspection R10). A digest is removed before looking, so a raw value is never found by chance
// inside one.

const DIGEST = /hmac:[0-9a-f]{64}/gu;

const textOf = (value: unknown) => Formatter.formatJson(value);

const decoded = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

const RAW = [String(MEMBER), String(PIN), BACKUP, LABELLED, SEEN, MAIN, NICKNAMED];

// The raw values found in a print once its digests are taken out.
const rawIn = (text: string, raws: ReadonlyArray<string>) => {
  const bare = text.replace(DIGEST, "");

  return raws.filter((raw) => bare.includes(raw));
};

describe("a sensitive value of any type or container leaves as a digest (Inspection R10)", () => {
  it("Inspection R10: a sensitive number, Option, Map key, Set item, class field and record key leave the export as digests", async () => {
    const run = await walletFilled.run();

    expect(rawIn(decoded(trace.export(run.trace)), RAW)).toEqual([]);
  });

  it("Inspection R10: the text print, traceView and summary carry none of the wallet's values", async () => {
    const run = await walletFilled.run();

    expect(rawIn(render(run.trace, "text", { all: true, full: true }), RAW)).toEqual([]);
    expect(rawIn(textOf(traceView(run)), RAW)).toEqual([]);
    expect(rawIn(textOf(trace.summary(run.trace)), RAW)).toEqual([]);
  });

  it("Inspection R10: a buffer's records and its cut carry none of the wallet's values", async () => {
    const runtime = walletShopSetup.construct();
    await Effect.runPromise(runtime.ready());
    const buffer = attachInspector(runtime, { capacity: 64 });
    runtime.ensureActor(wallet).send(
      Wallet.E.Filled({
        pin: PIN,
        backup: Option.some(BACKUP),
        labels: new Map([[LABELLED, "work"]]),
        seen: new Set([SEEN]),
        main: new KeptCard({ number: MAIN, brand: "visa" }),
        nicknames: { [NICKNAMED]: "old card" },
      }),
    );

    await buffer.drain();
    const records = textOf(buffer.snapshot().records);
    await buffer.dispose();
    const late = attachInspector(runtime, { capacity: 4 });
    await late.drain();

    expect(rawIn(records, RAW)).toEqual([]);
    expect(rawIn(textOf(late.snapshot().records), RAW)).toEqual([]);
    await late.dispose();
    await Effect.runPromise(runtime.dispose());
  });

  it("Inspection R10: the class field's digest sits where the card number was", async () => {
    const run = await walletFilled.run();
    const text = decoded(trace.export(run.trace));

    expect(text.includes(`"brand":"visa"`)).toBe(true);
    expect(/"number":"hmac:[0-9a-f]{64}"/u.test(text)).toBe(true);
  });
});

describe("props leave as digests (Inspection R10)", () => {
  it("Inspection R10: a sensitive prop, given at creation and changed, never leaves raw", async () => {
    const run = await hintChanged.run();

    expect(rawIn(decoded(trace.export(run.trace)), [HINT, NEXT_HINT])).toEqual([]);
    expect(rawIn(render(run.trace, "text", { all: true, full: true }), [HINT, NEXT_HINT])).toEqual(
      [],
    );
    expect(rawIn(textOf(traceView(run)), [HINT, NEXT_HINT])).toEqual([]);
  });
});

describe("free text: a secret glued to letters, and a Story failure's message (Inspection R10)", () => {
  it("Inspection R10: a note gluing the holder to letters prints no raw holder", async () => {
    const run = await gluedRefused.run();

    expect(rawIn(render(run.trace, "text", { all: true, full: true }), [GLUED_HOLDER])).toEqual([]);
    expect(rawIn(decoded(trace.export(run.trace)), [GLUED_HOLDER])).toEqual([]);
    expect(rawIn(textOf(traceView(run)), [GLUED_HOLDER])).toEqual([]);
  });

  it("Inspection R10: StoryFailed.message from story.run() carries the holder only as a digest", async () => {
    const failed = await holderRuleThrew.run().then(
      () => undefined,
      (error: StoryFailed) => error,
    );

    expect(failed?.message.includes("rule read holder")).toBe(true);
    expect(rawIn(failed?.message ?? GLUED_HOLDER, [GLUED_HOLDER])).toEqual([]);
  });
});

const gluedSamples = samplesOf({
  id: "glued-samples",
  story: Story.app(gluedCheckSetup, { id: "glued-samples/samples", fixtures: [], runRules }),
  names: { setup: "gluedCheckSetup", fixtures: [] },
  actors: { gluedCheck },
  servers: {},
  failures: [],
  landedFailures: [],
  values: {},
  controls: [],
  steps: (story) => story.send(gluedCheck, GluedCheck.E.Verify({ holder: GLUED_HOLDER })),
});

describe("a thrown Story error prints no raw field (Inspection R10)", () => {
  it("Inspection R10: StoryFailed as a test runner prints it (toJSON, its verdict) carries the holder only as a digest", async () => {
    const failed = await holderRuleThrew.run().then(
      () => undefined,
      (error: StoryFailed) => error,
    );

    expect(failed === undefined).toBe(false);
    expect(rawIn(textOf(failed), [GLUED_HOLDER])).toEqual([]);
  });

  it("Inspection R10: PropertyTestFailed's message and printed result carry the holder only as a digest", async () => {
    const failed = await propertyTest(gluedSamples, {
      profile: "usual",
      properties: [holderReadBack],
      seeds: [1],
    }).then(
      () => undefined,
      (error: unknown) => (error instanceof PropertyTestFailed ? error : undefined),
    );

    expect(failed === undefined).toBe(false);
    expect(failed?.message.includes("rule read holder hmac:")).toBe(true);
    expect(rawIn(failed?.message ?? GLUED_HOLDER, [GLUED_HOLDER])).toEqual([]);
    expect(rawIn(textOf(failed), [GLUED_HOLDER])).toEqual([]);
  });
});
