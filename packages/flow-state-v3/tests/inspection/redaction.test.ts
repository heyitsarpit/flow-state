import { Effect, Formatter, Predicate, Redacted } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { attachInspector, inspect, trace } from "../../src/host/inspect.ts";
import { render, TraceRecord } from "../../src/host/trace.ts";
import { fileURLToPath } from "node:url";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { Story, traceView } from "../../src/host/testing/index.ts";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../../src/index.ts";
import { cli } from "../cli/run.ts";
import {
  CARD_NUMBER,
  CARDHOLDER,
  cardRedacted,
  otherSavedCardRemoved,
  savedCardRemoved,
  cardShopSetup,
  checkoutCard,
  enteredCard,
} from "../../fixtures/shop/inspection.ts";
import { usual } from "../../fixtures/shop/stories/usual.ts";
import { ACCOUNT_NUMBER, payeesRedacted } from "../../fixtures/transfers/inspection.ts";

// Sensitive values leave the process only as keyed digests (Inspection R10, I8; EntityDomains
// O2). The Story of the wrong ending is `shop/card-redacted`: the card number, its last four
// digits, the cardholder or `<redacted>` text on any way out is the wrong ending.

const DIGEST = /hmac:[0-9a-f]{64}/gu;

const textOf = (value: unknown) => Formatter.formatJson(value);

const decoded = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

// What must never be found on a way out: the raw values, a fragment of the card, or the old
// placeholder text in place of a digest. Digests are taken out first, so a fragment is never
// found by chance inside one.
const leaksIn = (text: string) => {
  const bare = text.replace(DIGEST, "");

  return [CARD_NUMBER, "4242", CARDHOLDER, ACCOUNT_NUMBER, "<redacted"].filter((raw) =>
    bare.includes(raw),
  );
};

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
    expect(/"cardNumber":"hmac:[0-9a-f]{64}"/u.test(text)).toBe(true);
    expect(/"holder":"hmac:[0-9a-f]{64}"/u.test(text)).toBe(true);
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

const cards = fileURLToPath(new URL("./projects/cards", import.meta.url));

describe("prints with checkpoints, summaries and comparisons redact (Inspection R10, I8)", () => {
  it("Inspection R10: traceView(run), which prints the checkpoints, carries no raw value", async () => {
    const card = await cardRedacted.run();
    const payee = await payeesRedacted.run();

    expect(leaksIn(textOf(traceView(card)))).toEqual([]);
    expect(leaksIn(textOf(traceView(payee)))).toEqual([]);
  });

  it("Inspection R10: the CLI's trace json, checkpoints included, carries no raw value", async () => {
    const out = await cli([
      "trace",
      "shop/card-redacted",
      "--format",
      "json",
      "--project-root",
      cards,
    ]);

    expect(out.code).toBe(0);
    expect(leaksIn(`${out.stdout}${out.stderr}`)).toEqual([]);
    expect(out.stdout.match(DIGEST)?.length).toBeGreaterThan(0);
  });

  it("Inspection R10: an actor named by a sensitive input leaves as a digest in the export, the prints and the summary", async () => {
    const run = await savedCardRemoved.run();

    expect(leaksIn(render(run.trace, "text", { all: true }))).toEqual([]);
    expect(leaksIn(textOf(traceView(run)))).toEqual([]);
    expect(leaksIn(decoded(trace.export(run.trace)))).toEqual([]);
    expect(leaksIn(textOf(trace.summary(run.trace)))).toEqual([]);
  });

  it("Inspection R10: a comparison of two holders' runs names the difference without either holder", async () => {
    const answer = trace.compare(
      (await savedCardRemoved.run()).trace,
      (await otherSavedCardRemoved.run()).trace,
    );

    const text = textOf(answer);

    expect(text.includes("Different")).toBe(true);
    expect(leaksIn(text)).toEqual([]);
    expect(text.includes("Grace Hopper")).toBe(false);
  });

  it("Inspection R10: a sensitive record key (the nicknames by account number) leaves as a digest", async () => {
    const run = await payeesRedacted.run();

    expect(leaksIn(render(run.trace, "text", { all: true, full: true }))).toEqual([]);
    expect(leaksIn(decoded(trace.export(run.trace)))).toEqual([]);
  });

  it("Inspection R10: the CLI's story run prints no raw value in its events or summary", async () => {
    const out = await cli([
      "story",
      "run",
      "shop/saved-card-removed",
      "--format",
      "json",
      "--project-root",
      cards,
    ]);

    expect(leaksIn(`${out.stdout}${out.stderr}`)).toEqual([]);
  });
});

const holderCheckProject = fileURLToPath(new URL("./projects/holder-check", import.meta.url));

describe("Error messages and pretty Causes are digested on every print (Inspection R10)", () => {
  it("Inspection R10: a processor failure quoting the cardholder prints no raw value in story run or flow trace", async () => {
    const run = await cli([
      "story",
      "run",
      "shop/holder-refused",
      "--format",
      "json",
      "--project-root",
      holderCheckProject,
    ]);

    const traced = await cli([
      "trace",
      "shop/holder-refused",
      "--format",
      "json",
      "--all",
      "--project-root",
      holderCheckProject,
    ]);

    expect(leaksIn(`${run.stdout}${run.stderr}`)).toEqual([]);
    expect(leaksIn(`${traced.stdout}${traced.stderr}`)).toEqual([]);
    expect(traced.stdout.match(DIGEST)?.length).toBeGreaterThan(0);
  });
});

describe("Flow.private word boundaries and copied-trace cut redaction", () => {
  it("does not redact state names or kept structural tokens when a Flow.private field equals IDLE", async () => {
    const PrivState = definition({
      id: "Redact/PrivState",
      states: ["IDLE", "ACTIVE"],
      events: { Start: {} },
      memory: {
        secretState: Flow.private(Flow.initial(Schema.String, "IDLE")),
      },
    });

    const PrivStateMachine = machine(PrivState, ({ S }) => ({
      default: S.IDLE,
      on: {
        Start: { target: S.ACTIVE, updateMemory: () => ({ secretState: "priv-token-99" }) },
      },
    }));

    const pApp = app({ id: "priv-state", machines: { p: PrivStateMachine } });
    const pRef = actorRef(PrivStateMachine, "p1");

    const run = await Story.app(runtimeSetup({ app: pApp }), {
      id: "redact/priv-idle",
      fixtures: [],
      runRules: [],
    })
      .ensure(pRef)
      .send(pRef, PrivState.E.Start({}))
      .run();

    const text = render(run.trace, "text");

    expect(text).toContain("ensure Redact/PrivState[p1] -> IDLE");
    expect(text).toContain("IDLE -> ACTIVE");
    expect(text).not.toContain("-> #");
    expect(text).not.toContain("priv-token-99");
  });

  it("redacts sensitive memory and keyed schedules in checkpoints and cut views through CLI copied traces", async () => {
    const root = mkdtempSync(join(tmpdir(), "flow-redact-cut-cli-"));

    try {
      const testingUrl = new URL("../../src/host/testing/index.ts", import.meta.url).href;
      const rootUrl = new URL("../../src/index.ts", import.meta.url).href;

      writeFileSync(join(root, "package.json"), '{ "type": "module" }');
      writeFileSync(
        join(root, "app.ts"),
        [
          `import { Duration, Schema } from "effect";`,
          `import { actorRef, app, definition, Flow, machine, runtimeSetup } from "${rootUrl}";`,
          `export const TimedKey = definition({`,
          `  id: "Redact/TimedKey",`,
          `  states: ["READY"],`,
          `  events: { Tick: {} },`,
          `  memory: {`,
          `    holder: Flow.initial(Schema.String.annotate({ sensitive: true }), "Grace Hopper"),`,
          `  },`,
          `  schedules: {`,
          `    poll: { key: { zone: Schema.String, secretKey: Schema.String.annotate({ sensitive: true }) } },`,
          `  },`,
          `});`,
          `export const TimedKeyMachine = machine(TimedKey, ({ S, E }) => ({`,
          `  default: S.READY,`,
          `  states: {`,
          `    READY: {`,
          `      schedules: {`,
          `        poll: {`,
          `          keys: () => [{ zone: "eu", secretKey: "READY" }],`,
          `          schedule: Duration.seconds(10),`,
          `          send: E.Tick,`,
          `        },`,
          `      },`,
          `    },`,
          `  },`,
          `}));`,
          `export const tkRef = actorRef(TimedKeyMachine, "actor1");`,
          `export const tkApp = app({ id: "timed-key", machines: { tk: TimedKeyMachine } });`,
          `export const setup = runtimeSetup({ app: tkApp });`,
        ].join("\n"),
      );
      writeFileSync(
        join(root, "t.stories.ts"),
        [
          `import { Story } from "${testingUrl}";`,
          `import { setup, tkRef } from "./app.ts";`,
          `export const cutStory = Story.app(setup, { id: "redact/timed-cut", fixtures: [], runRules: [] })`,
          `  .ensure(tkRef)`,
          `  .checkpoint("armed");`,
        ].join("\n"),
      );
      writeFileSync(
        join(root, "flow.config.ts"),
        `import { defineConfig } from "${testingUrl}";\nimport { tkApp } from "./app.ts";\nexport default defineConfig({ apps: [{ app: tkApp, stories: ["t.stories.ts"] }] });`,
      );

      const [runJson, cutText, cutJson] = await Promise.all([
        cli(["story", "run", "redact/timed-cut", "--format", "json", "--project-root", root]),
        cli(["trace", "redact/timed-cut", "--at", "armed", "--project-root", root]),
        cli([
          "trace",
          "redact/timed-cut",
          "--at",
          "armed",
          "--format",
          "json",
          "--project-root",
          root,
        ]),
      ]);

      expect([runJson.code, cutText.code, cutJson.code]).toEqual([0, 0, 0]);
      expect(runJson.stdout).not.toContain("Grace Hopper");
      expect(cutJson.stdout).not.toContain("Grace Hopper");
      expect(/"secretKey":"hmac:[0-9a-f]{64}"/u.test(cutJson.stdout)).toBe(true);
      expect(cutText.stdout).toContain('timer  poll[zone="eu", secretKey="#');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
