import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Duration, Effect, Formatter, Option, Redacted, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Evidence } from "../../src/host/internals.ts";
import { manifests } from "../../fixtures/index.ts";
import { addressDraft } from "../../fixtures/shop/stories/fragments.ts";
import { threeTabsCheckout } from "../../fixtures/shop/stories/tabs.ts";
import { usual as shopUsual } from "../../fixtures/shop/stories/usual.ts";
import { layerIndexedDb } from "../../src/host/persistence.ts";
import { loose } from "../../src/test/loose.ts";
import {
  actorRef,
  app,
  definition,
  deny,
  Flow,
  FlowError,
  machine,
  runtimeSetup,
  transaction,
} from "../../src/index.ts";
import {
  Fake,
  Story,
  StoryFailed,
  StoryInvalidCommand,
  traceView,
  turnsOf,
} from "../../src/host/testing/index.ts";
import { render, TraceRecord } from "../../src/host/trace.ts";
import { cli, withoutKeyWarning } from "./run.ts";

const UNSAFE_CODES = new Set([0x061c, 0x200e, 0x200f, 0x2028, 0x2029]);

const isUnsafeCode = (code: number) =>
  UNSAFE_CODES.has(code) ||
  code <= 0x1f ||
  (code >= 0x7f && code <= 0x9f) ||
  (code >= 0x202a && code <= 0x202e) ||
  (code >= 0x2066 && code <= 0x2069);

const hasUnsafeChar = (text: string) =>
  Array.from({ length: text.length }, (_, i) => text.charCodeAt(i)).some(isUnsafeCode);

const projectRoot = fileURLToPath(new URL("../..", import.meta.url));
const project = (name: string) => fileURLToPath(new URL(`./projects/${name}`, import.meta.url));
const at = (root: string) => ["--project-root", root];

const Envelope = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.Number,
    command: Schema.String,
    status: Schema.String,
    data: Schema.Unknown,
    diagnostics: Schema.Array(Schema.Unknown),
  }),
);

const parseJsonLine = (text: string) => {
  expect(text.endsWith("\n")).toBe(true);
  expect(text.trimEnd().includes("\n")).toBe(false);

  return Schema.decodeUnknownSync(Envelope)(text.slice(0, -1));
};

describe("trace capture & partial rejection context", () => {
  it("stamps step and virtual clock now on TraceEvent across steps, timers and batches", async () => {
    const Ticker = definition({
      id: "Test/Ticker",
      states: ["IDLE", "DONE"],
      events: { Arm: {} },
      internalEvents: { Fire: {} },
      memory: { firedAt: Flow.initial(Schema.Number, 0) },
      schedules: { delay: {} },
    });

    const TickerMachine = machine(Ticker, ({ S, E }) => ({
      default: S.IDLE,
      states: {
        IDLE: {
          schedules: {
            delay: { schedule: () => 250, send: E.Fire, armOn: [E.Arm] },
          },
        },
      },
      on: {
        Arm: {},
        Fire: {
          target: S.DONE,
          updateMemory: () => ({ firedAt: 250 }),
        },
      },
    }));

    const tickerApp = app({ id: "ticker", machines: { ticker: TickerMachine } });
    const ref = actorRef(TickerMachine, "t1");

    const ran = await Story.app(runtimeSetup({ app: tickerApp }), {
      id: "test/ticker",
      fixtures: [],
      runRules: [],
    })
      .ensure(ref)
      .send(ref, Ticker.E.Arm({}))
      .advance(Duration.millis(500))
      .checkpoint("after")
      .run();

    const stepNums = new Set(ran.trace.events.map((e) => e.step));
    const fireTurns = turnsOf(ran, Ticker.E.Fire);

    const turned = ran.trace.events.find(
      (e) =>
        TraceRecord.$is("Runtime")(e.record) &&
        Evidence.$is("Turn")(e.record.evidence) &&
        e.now === 250,
    );

    expect(fireTurns).toHaveLength(1);
    expect([...stepNums]).toEqual([0, 1, 2, 3]);
    expect(turned?.step).toBe(2);
    expect(turned?.now).toBe(250);
    expect(traceView(ran).checkpoints[0]?.now).toBe(500);
  });

  it("captures Write.removes and Write.reason on storage refusal", async () => {
    const Store = definition({
      id: "Test/Store",
      persist: true,
      states: ["IDLE"],
      events: { Ping: {} },
      memory: { count: Flow.initial(Schema.Number, 0) },
    });

    const StoreMachine = machine(Store, ({ S }) => ({
      default: S.IDLE,
      on: {
        Ping: { updateMemory: ({ memory }) => ({ count: memory.count + 1 }) },
      },
    }));

    const storeApp = app({ id: "store", machines: { store: StoreMachine } });
    const ref = actorRef(StoreMachine, "s1");

    const ran = await Story.app(
      runtimeSetup({
        app: storeApp,
        scope: "store",
        persistence: { captureMs: 5000 },
        services: layerIndexedDb(),
      }),
      {
        id: "test/refused-write",
        fixtures: [],
        runRules: [],
      },
    )
      .ensure(ref)
      .send(ref, Store.E.Ping({}))
      .world(Fake.storage.refuse({ reason: "quota" }))
      .hide()
      .run();

    const refused = ran.trace.events.find(
      (e) => TraceRecord.$is("Write")(e.record) && e.record.status === "refused",
    );

    expect(TraceRecord.$is("Write")(refused?.record)).toBe(true);

    if (refused !== undefined && TraceRecord.$is("Write")(refused.record)) {
      expect(Option.getOrElse(refused.record.reason, () => "")).toBe("quota");
      expect(Array.isArray(refused.record.removes)).toBe(true);
    }

    const view = traceView(ran);
    const writeEvent = view.events.find((e) => e.kind === "write");

    expect(writeEvent).toMatchObject({ kind: "write", status: "refused", reason: "quota" });
  });

  it("carries step, now and partial trace on StoryFailed, the named Story errors and FlowError rejections", async () => {
    const ping = transaction({
      id: "Test/ping",
      input: { id: Schema.String },
      key: ["id"],
      concurrency: "reject",
      services: [],
      commit: () => Effect.succeed({}),
    });

    const Looper = definition({
      id: "Test/Looper",
      states: ["A"],
      events: { Go: {} },
      internalEvents: { Pong: Flow.uncertain({}) },
      memory: { count: Flow.initial(Schema.Number, 0) },
      operations: ({ E }) => ({
        ping: ping.outcomes({ success: E.Pong, failure: {}, unknown: E.Pong }),
      }),
    });

    const LooperMachine = machine(Looper, ({ S, O }) => ({
      default: S.A,
      on: {
        Go: { actions: [O.ping.commit(() => ({ id: "loop" }))] },
        Pong: [
          {
            guard: [({ memory }) => memory.count < 10_050 || deny("Done")],
            updateMemory: ({ memory }) => ({ count: memory.count + 1 }),
            actions: [O.ping.commit(() => ({ id: "loop" }))],
          },
          {},
        ],
      },
    }));

    const MissingInput = definition({
      id: "Test/MissingInput",
      states: ["IDLE"],
      events: { Go: {} },
      memory: { id: Flow.input(Schema.String) },
    });

    const MissingInputMachine = machine(MissingInput, ({ S }) => ({
      default: S.IDLE,
      on: { Go: { target: S.IDLE } },
    }));

    const loopApp = app({ id: "loop", machines: { looper: LooperMachine } });
    const looperRef = actorRef(LooperMachine, "l1");

    let turnLimitFault: unknown;

    try {
      await Story.app(runtimeSetup({ app: loopApp }), {
        id: "test/turn-limit",
        fixtures: [],
        runRules: [],
      })
        .ensure(looperRef)
        .advance(Duration.millis(200))
        .send(looperRef, Looper.E.Go({}))
        .run();
    } catch (fault) {
      turnLimitFault = fault;
    }

    expect(turnLimitFault instanceof StoryFailed).toBe(true);

    if (turnLimitFault instanceof StoryFailed) {
      expect(Option.getOrUndefined(turnLimitFault.verdict.unfinished)).toBe("Turns");
      expect(turnLimitFault.run.end.now).toBe(200);
      expect(turnLimitFault.run.trace.storyId).toBe("test/turn-limit");
      expect(turnLimitFault.run.trace.events.length).toBeGreaterThan(0);
    }

    let scriptFaultErr: unknown;

    try {
      await Story.app(runtimeSetup({ app: loopApp }), {
        id: "test/script-fault",
        fixtures: [],
        runRules: [],
      })
        .ensure(looperRef)
        .advance(Duration.millis(150))
        .world(Fake.storage.release())
        .run();
    } catch (fault) {
      scriptFaultErr = fault;
    }

    // A release with nothing held is a named Story error (Stories R25), placed as a script fault is.
    expect(scriptFaultErr instanceof StoryInvalidCommand).toBe(true);

    if (scriptFaultErr instanceof StoryInvalidCommand) {
      expect(Option.getOrElse(scriptFaultErr.step, () => -1)).toBe(2);
      expect(Option.getOrElse(scriptFaultErr.now, () => -1)).toBe(150);
      expect(Option.isSome(scriptFaultErr.trace)).toBe(true);
    }

    const inputApp = app({ id: "input", machines: { m: MissingInputMachine } });
    let flowFault: unknown;

    try {
      await Story.app(runtimeSetup({ app: inputApp }), {
        id: "test/flow-err",
        fixtures: [],
        runRules: [],
      })
        .create(MissingInputMachine, loose({}))
        .run();
    } catch (fault) {
      flowFault = fault;
    }

    expect(flowFault instanceof FlowError).toBe(true);
  });
});

describe("shared sanitizer, Flow.private, Redacted and UNSAFE escaping", () => {
  it("strips Flow.private fields by default across traceView, text and json, and keeps them with includePrivate", async () => {
    const Secret = definition({
      id: "Test/Secret",
      states: ["IDLE", "READY"],
      events: {
        Set: {
          pub: Schema.String,
          token: Schema.Redacted(Schema.String),
        },
      },
      memory: {
        pub: Flow.initial(Schema.String, ""),
        priv: Flow.private(Flow.initial(Schema.String, "initial-priv")),
        tok: Flow.initial(Schema.Redacted(Schema.String), Redacted.make("init-redacted")),
      },
    });

    const SecretMachine = machine(Secret, ({ S }) => ({
      default: S.IDLE,
      on: {
        Set: {
          target: S.READY,
          updateMemory: ({ event }) => ({
            pub: event.pub,
            priv: "top-secret-pw",
            tok: event.token,
          }),
        },
      },
    }));

    const secretApp = app({ id: "secret", machines: { secret: SecretMachine } });
    const ref = actorRef(SecretMachine, "s1");

    const ran = await Story.app(runtimeSetup({ app: secretApp }), {
      id: "test/secret",
      fixtures: [],
      runRules: [],
    })
      .ensure(ref)
      .send(
        ref,
        Secret.E.Set({
          pub: "hello\u202e\u0085world",
          token: Redacted.make("bearer-xyz"),
        }),
      )
      .checkpoint("done")
      .run();

    const hiddenView = traceView(ran, { full: true });
    const privateView = traceView(ran, { full: true, includePrivate: true });
    const renderedText = render(ran.trace, "text", { full: true });
    const renderedJson = render(ran.trace, "json", { full: true });

    const publishedHidden = hiddenView.events.find(
      (e): e is Extract<(typeof hiddenView)["events"][number], { readonly kind: "published" }> =>
        e.kind === "published" && e.why === "Turn",
    );

    const publishedShown = privateView.events.find(
      (e): e is Extract<(typeof privateView)["events"][number], { readonly kind: "published" }> =>
        e.kind === "published" && e.why === "Turn",
    );

    const digest = /^hmac:[0-9a-f]{64}$/u;

    expect(publishedHidden?.diff["pub"]).toEqual({ from: "", to: "hello\\u202e\\u0085world" });
    expect(Object.keys(publishedHidden?.diff ?? {}).toSorted()).toEqual(["pub", "tok"]);
    expect(publishedHidden?.memory["pub"]).toBe("hello\\u202e\\u0085world");
    expect(digest.test(Formatter.formatJson(publishedHidden?.memory["tok"]).slice(1, -1))).toBe(
      true,
    );
    expect("priv" in (publishedHidden?.memory ?? {})).toBe(false);
    expect("priv" in (hiddenView.checkpoints[0]?.actors["Test/Secret/s1"]?.memory ?? {})).toBe(
      false,
    );

    expect(publishedShown?.memory["priv"]).toBe("top-secret-pw");
    expect(privateView.checkpoints[0]?.actors["Test/Secret/s1"]?.memory["priv"]).toBe(
      "top-secret-pw",
    );
    expect(renderedText).not.toContain("initial-priv");
    expect(renderedText).not.toContain("top-secret-pw");
    expect(renderedText).not.toContain("bearer-xyz");
    expect(renderedJson).not.toContain("initial-priv");
    expect(renderedJson).not.toContain("top-secret-pw");
    expect(renderedJson).not.toContain("bearer-xyz");
    expect(hasUnsafeChar(renderedText.replaceAll("\n", ""))).toBe(false);
    expect(hasUnsafeChar(renderedJson.replaceAll("\n", ""))).toBe(false);
  });

  it("strips closure suffixes on Issue.slot, preserves Turn.steps/Part details and prints multi-tab prefixes", async () => {
    const Guarded = definition({
      id: "Test/Guarded",
      states: ["A"],
      events: { Fail: {}, Ping: {} },
      emits: { Fired: { ok: Schema.Boolean } },
    });

    const GuardedMachine = machine(Guarded, ({ S, emits }) => ({
      default: S.A,
      on: {
        Fail: {
          target: S.A,
          guard: [
            () => {
              // oxlint-disable-next-line lint-bomb/no-throw-in-core -- intentional user callback defect to record GuardDefect Issue.slot
              throw new Error("boom");
            },
          ],
        },
        Ping: {
          target: S.A,
          emit: [emits.Fired.from(() => ({ ok: true }))],
        },
      },
    }));

    const gApp = app({ id: "guarded", machines: { g: GuardedMachine } });
    const gRef = actorRef(GuardedMachine, "g1");

    const guardedRun = await Story.app(runtimeSetup({ app: gApp }), {
      id: "test/guard-slot",
      fixtures: [],
      runRules: [],
    })
      .ensure(gRef)
      .send(gRef, Guarded.E.Fail({}))
      .send(gRef, Guarded.E.Ping({}))
      .run();

    const gView = traceView(guardedRun);

    const issueEv = gView.events.find(
      (e): e is Extract<typeof e, { readonly kind: "issue" }> => e.kind === "issue",
    );

    const pingTurn = gView.events.find(
      (e): e is Extract<typeof e, { readonly kind: "turn" }> => e.kind === "turn" && e.step === 2,
    );

    expect(issueEv?.slot).toBe("on.Fail[0]");
    expect(render(guardedRun.trace, "text")).toContain("issue GuardDefect at on.Fail[0]");
    expect(pingTurn?.parts[0]?.emits).toEqual(["Fired"]);

    const fragRun = await addressDraft.run();
    const fragView = traceView(fragRun);
    const fragTurns = fragView.events.filter((e) => e.kind === "turn");

    expect(fragTurns.some((t) => t.parts.some((p) => p.why === "source"))).toBe(true);
    expect(
      fragTurns.some((t) => t.parts.some((p) => p.address === "form" && p.why === "raise:0")),
    ).toBe(true);
    expect(fragTurns.some((t) => t.parts.some((p) => p.why === "abandoned:form"))).toBe(true);
    expect(fragTurns.some((t) => t.steps.some((s) => s.kind === "start"))).toBe(true);
    expect(
      fragTurns.some((t) => t.steps.some((s) => s.kind === "end" && s.reason === "Left")),
    ).toBe(true);

    const tabRun = await threeTabsCheckout.run();
    const tabText = render(tabRun.trace, "text");

    expect(tabText).toContain("· 4 tabs (main:1, second:1, third:1, second:2)");
    expect(tabText).toContain("[second:1]");
    expect(tabText).toContain("[second:2]");
  });

  it("truncates long diffs and arrays in text mode and applies default line limit", async () => {
    const Big = definition({
      id: "Test/Big",
      states: ["A"],
      events: { Step: {} },
      memory: {
        longText: Flow.initial(Schema.String, ""),
        items: Flow.initial(Schema.Array(Schema.Number), []),
      },
    });

    const BigMachine = machine(Big, ({ S }) => ({
      default: S.A,
      on: {
        Step: {
          target: S.A,
          updateMemory: ({ memory }) => ({
            longText: "a".repeat(120),
            items: [...memory.items, memory.items.length + 1],
          }),
        },
      },
    }));

    const bigApp = app({ id: "big", machines: { big: BigMachine } });
    const ref = actorRef(BigMachine, "b1");

    let chain = Story.app(runtimeSetup({ app: bigApp }), {
      id: "test/big",
      fixtures: [],
      runRules: [],
    }).ensure(ref);

    for (let i = 0; i < 65; i += 1) chain = chain.send(ref, Big.E.Step({}));

    const ran = await chain.run();
    const limited = render(ran.trace, "text");
    const unlimited = render(ran.trace, "text", { limit: 0 });
    const view = traceView(ran);

    expect(limited).toContain("…");
    expect(limited).toContain("…+3");
    expect(limited).toContain("more lines hidden by --limit 200");
    expect(limited).toContain("next: pass --step, --actor, --issues, or --limit 0");
    expect(unlimited).not.toContain("more lines hidden");

    const pub = view.events.find(
      (e): e is Extract<typeof e, { readonly kind: "published" }> =>
        e.kind === "published" && e.why === "Turn",
    );

    expect(pub?.diff["longText"]?.to).toBe("a".repeat(120));
  });
});

describe("CLI --format json, traceView parity, filters, story run and check", () => {
  it("flow trace --format json matches traceView(run) deeply across filters", async () => {
    const direct = await shopUsual.run();

    const [fullCli, rangeCli, issuesCli, allCli, memoryCli] = await Promise.all([
      cli(["trace", "shop/usual", "--format", "json", ...at(projectRoot)]),
      cli([
        "trace",
        "shop/usual",
        "--step",
        "4..6",
        "--actor",
        "Pay",
        "--format",
        "json",
        ...at(projectRoot),
      ]),
      cli(["trace", "shop/usual", "--issues", "--format", "json", ...at(projectRoot)]),
      cli(["trace", "shop/usual", "--all", "--format", "json", ...at(projectRoot)]),
      cli(["trace", "shop/usual", "--full", "--format", "json", ...at(projectRoot)]),
    ]);

    expect(fullCli.code).toBe(0);
    expect(withoutKeyWarning(fullCli.stderr)).toBe("");
    const env = parseJsonLine(fullCli.stdout);

    expect(env).toMatchObject({
      version: 1,
      command: "trace",
      status: "completed",
      diagnostics: [],
    });
    expect(env.data).toEqual(traceView(direct));

    expect(parseJsonLine(rangeCli.stdout).data).toEqual(
      traceView(direct, { step: { from: 4, to: 6 }, actor: "Pay" }),
    );
    expect(parseJsonLine(issuesCli.stdout).data).toEqual(traceView(direct, { issues: true }));
    expect(parseJsonLine(allCli.stdout).data).toEqual(traceView(direct, { all: true }));
    expect(parseJsonLine(memoryCli.stdout).data).toEqual(traceView(direct, { full: true }));
  });

  it("flow trace hides Task, Report and flush landed Write by default and shows them under --all", async () => {
    const [compact, all] = await Promise.all([
      cli(["trace", "shop/usual", ...at(projectRoot)]),
      cli(["trace", "shop/usual", "--all", "--limit", "0", ...at(projectRoot)]),
    ]);

    expect(compact.code).toBe(0);
    expect(compact.stdout).toContain("story shop/usual · 1 tab (main:1)");
    expect(compact.stdout).toContain("step 0 · @0ms · ensure Checkout/Pay/checkout-1");
    expect(compact.stdout).toContain("ack pay#1 landed");
    expect(compact.stdout).not.toContain("task work#");
    expect(compact.stdout).not.toContain("report work");
    expect(compact.stdout).not.toContain("write flush");

    expect(all.stdout).toContain("task work#");
    expect(all.stdout).toContain("write flush [");
  });

  it("emits JSON error envelopes on stderr with status failed and exit 2 across CLI invocation errors", async () => {
    const [badStory, badAppCheck, badAppList, badStep, missingArg] = await Promise.all([
      cli(["trace", "shop/missing", "--format", "json", ...at(projectRoot)]),
      cli(["check", "--app", "no-such-app", "--format", "json", ...at(projectRoot)]),
      cli(["story", "list", "--app", "no-such-app", "--format", "json", ...at(projectRoot)]),
      cli(["trace", "shop/usual", "--step", "5..2", "--format", "json", ...at(projectRoot)]),
      cli(["story", "run", "--format", "json", ...at(projectRoot)]),
    ]);

    for (const res of [badStory, badAppCheck, badAppList, badStep, missingArg]) {
      expect(res.code).toBe(2);
      expect(res.stdout).toBe("");
      const parsed = parseJsonLine(res.stderr);

      expect(parsed.version).toBe(1);
      expect(parsed.status).toBe("failed");
      expect(parsed.data).toBeNull();
      expect(parsed.diagnostics.length).toBeGreaterThan(0);
      expect(hasUnsafeChar(res.stderr.slice(0, -1))).toBe(false);
    }
  });

  it("surfaces real errors, recent events and next: hint on rejected flow story run in both text and JSON", async () => {
    const root = mkdtempSync(join(tmpdir(), "flow-broken-story-"));

    try {
      const testingUrl = new URL("../../src/host/testing/index.ts", import.meta.url).href;
      const rootUrl = new URL("../../src/index.ts", import.meta.url).href;
      const looseUrl = new URL("../../src/test/loose.ts", import.meta.url).href;

      writeFileSync(join(root, "package.json"), '{ "type": "module" }');
      writeFileSync(
        join(root, "app.ts"),
        [
          `import { actorRef, app, definition, deny, Flow, machine, transaction } from "${rootUrl}";`,
          `import { Effect, Schema } from "effect";`,
          `const ping = transaction({ id: "Broken/ping", input: { id: Schema.String }, key: ["id"], concurrency: "reject", services: [], commit: () => Effect.succeed({}) });`,
          `export const Broken = definition({ id: "Broken/M", states: ["A"], events: { Go: {} }, internalEvents: { Pong: Flow.uncertain({}) }, memory: { n: Flow.initial(Schema.Number, 0) }, operations: ({ E }) => ({ ping: ping.outcomes({ success: E.Pong, failure: {}, unknown: E.Pong }) }) });`,
          `export const BrokenMachine = machine(Broken, ({ S, O }) => ({ default: S.A, on: { Go: { actions: [O.ping.commit(() => ({ id: "x" }))] }, Pong: [{ guard: [({ memory }) => memory.n < 10_050 || deny("Stop")], updateMemory: ({ memory }) => ({ n: memory.n + 1 }), actions: [O.ping.commit(() => ({ id: "x" }))] }, {}] } }));`,
          `export const Missing = definition({ id: "Broken/Missing", states: ["IDLE"], events: {}, memory: { id: Flow.input(Schema.String) } });`,
          `export const MissingMachine = machine(Missing, ({ S }) => ({ default: S.IDLE }));`,
          `export const brokenApp = app({ id: "broken", machines: { b: BrokenMachine, m: MissingMachine } });`,
          `export const bRef = actorRef(BrokenMachine, "one");`,
        ].join("\n"),
      );
      writeFileSync(
        join(root, "broken.stories.ts"),
        [
          `import { Story } from "${testingUrl}";`,
          `import { runtimeSetup } from "${rootUrl}";`,
          `import { loose } from "${looseUrl}";`,
          `import { Broken, brokenApp, bRef, MissingMachine } from "./app.ts";`,
          `export const loopStory = Story.app(runtimeSetup({ app: brokenApp }), { id: "broken/loop", fixtures: [], runRules: [] }).ensure(bRef).send(bRef, Broken.E.Go({}));`,
          `export const missingInputStory = Story.app(runtimeSetup({ app: brokenApp }), { id: "broken/missing-input", fixtures: [], runRules: [] }).ensure(bRef).create(MissingMachine, loose({}));`,
        ].join("\n"),
      );
      writeFileSync(
        join(root, "flow.config.ts"),
        [
          `import { defineConfig } from "${testingUrl}";`,
          `import { brokenApp } from "./app.ts";`,
          `export default defineConfig({ apps: [{ app: brokenApp, stories: ["broken.stories.ts"] }] });`,
        ].join("\n"),
      );

      const [textRun, jsonRun, missingRun, missingJsonRun] = await Promise.all([
        cli(["story", "run", "broken/loop", ...at(root)]),
        cli(["story", "run", "broken/loop", "--format", "json", ...at(root)]),
        cli(["story", "run", "broken/missing-input", ...at(root)]),
        cli(["story", "run", "broken/missing-input", "--format", "json", ...at(root)]),
      ]);

      expect(textRun.code).toBe(1);
      expect(withoutKeyWarning(textRun.stderr)).toBe("");
      expect(textRun.stdout).toContain("broken/loop");
      expect(textRun.stdout).toContain("Turns");
      expect(textRun.stdout).not.toContain("\n    at ");
      expect(textRun.stdout).toContain("story broken/loop · ! INCOMPLETE\n  ! unfinished  Turns\n");
      expect(textRun.stdout).toContain("  ╰─ next: flow trace broken/loop --issues\n");
      expect(
        textRun.stdout.trimEnd().endsWith("! broken/loop incomplete · unfinished: Turns"),
      ).toBe(true);

      expect(jsonRun.code).toBe(1);
      expect(withoutKeyWarning(jsonRun.stderr)).toBe("");
      const envelope = parseJsonLine(jsonRun.stdout);

      expect(envelope).toMatchObject({
        version: 1,
        command: "story run",
        status: "incomplete",
      });
      expect(envelope.data).toMatchObject({
        story: "broken/loop",
        status: "incomplete",
        verdict: {
          unfinished: "Turns",
        },
      });

      expect(missingRun.code).toBe(2);
      expect(missingRun.stdout).toBe("");
      expect(missingRun.stderr).toContain("story broken/missing-input · × FAILED at step 1");
      expect(missingRun.stderr).toContain("  │ recent:");
      expect(missingRun.stderr).toContain("╰─ next: flow trace broken/missing-input --step 0..1");
      expect(missingRun.stderr).toContain("× broken/missing-input aborted · step 1");

      expect(missingJsonRun.code).toBe(2);
      expect(missingJsonRun.stdout).toBe("");
      expect(parseJsonLine(missingJsonRun.stderr).data).toMatchObject({
        story: "broken/missing-input",
        status: "failed",
        failure: {
          step: 1,
        },
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("supports --app filtering and pluralization on flow check and flow story list", async () => {
    const [shopList, shopListJson, checkShop, checkErrorsJson, checkWarnings] = await Promise.all([
      cli(["story", "list", "--app", "bank", ...at(projectRoot)]),
      cli(["story", "list", "--app", "bank", "--format", "json", ...at(projectRoot)]),
      cli(["check", "--app", "cells", ...at(projectRoot)]),
      cli(["check", "--format", "json", ...at(project("errors"))]),
      cli(["check", ...at(project("warnings"))]),
    ]);

    expect(shopList.code).toBe(0);
    const [header = "", ...rest] = shopList.stdout.trim().split("\n");
    const bankLines = rest.filter((l) => /^ {2}(?:│|╰─) /u.test(l));

    expect(header).toBe(`bank · ${bankLines.length} stories`);
    expect(bankLines.length).toBeGreaterThan(0);
    expect(shopList.stdout).toContain(`✓ ${bankLines.length} stories listed · app bank`);

    expect(parseJsonLine(shopListJson.stdout).data).toMatchObject({
      stories: expect.arrayContaining([
        expect.objectContaining({ id: "transfers/usual", app: "bank" }),
      ]),
    });

    expect(checkShop.code).toBe(0);
    expect(checkShop.stdout).toBe("✓ cells checked · 0 errors, 0 warnings\n");

    expect(checkErrorsJson.code).toBe(1);
    expect(checkErrorsJson.stderr).toBe("");
    const errEnv = parseJsonLine(checkErrorsJson.stdout);

    expect(errEnv).toMatchObject({
      version: 1,
      command: "check",
      status: "completed",
      data: {
        summary: { apps: 1, errors: 6, warnings: 0 },
        apps: [expect.objectContaining({ id: "errors", errors: 6, warnings: 0 })],
      },
    });

    expect(checkWarnings.stdout).toContain("! 1 app checked · 0 errors, 10 warnings");
    expect(manifests.some((m) => m.app.id === "cells")).toBe(true);
  });
});

describe("text outputs in one layout (CommandLine O1)", () => {
  const RULE = "─".repeat(92);

  it("CommandLine O1: explain frames a machine's rules on a rail, then its facts in the same layout, and ends on one footer", async () => {
    // Checkout/Pay is held by cells and shop with different definitions, so --app names one.
    const [ruled, bare] = await Promise.all([
      cli(["explain", "Shop/CheckoutFlow", ...at(projectRoot)]),
      cli(["explain", "Checkout/Pay", "--app", "shop", ...at(projectRoot)]),
    ]);

    expect(ruled.stdout).toBe(
      [
        "Shop/CheckoutFlow · 1 invariant, 2 turns, 1 terminal",
        "  │ invariant  ChallengeNoticeClear        in CHALLENGE",
        "  │ turn       AddressEnteredUpdatesLine1  on AddressEntered",
        "  │ turn       BeginRequiresNonEmptyCart   on Begin",
        "  ╰─ terminals  DONE",
        "",
        "internal events and who sends them",
        "  │ CartChanged     <- context count",
        "  │ ShopperChanged  <- context shopper",
        "  ╰─ PaymentChanged  <- context payment",
        "",
        "raises a copy skips",
        "  │ Shown into CHALLENGE      at states.CHALLENGE.on.BankShown[0]",
        "  │ Shown into CHALLENGE      skipped in OPEN, OPEN.WAITING, HELP",
        "  │ Help into CHALLENGE       at states.CHALLENGE.on.BankHelp[0] · skipped in HELP",
        "  ╰─ CloseHelp into CHALLENGE  at states.CHALLENGE.on.BankHelpClosed[0]",
        "     CloseHelp into CHALLENGE  skipped in OPEN, OPEN.BANK, OPEN.WAITING",
        "",
        RULE,
        "✓ explained Shop/CheckoutFlow",
        "",
      ].join("\n"),
    );
    expect(bare.stdout.split("\n").slice(0, 3)).toEqual([
      "Checkout/Pay · 0 rules",
      "  ╰─ no invariants, turn rules, or terminals declared",
      "",
    ]);
    expect(bare.stdout.split("\n").slice(-3)).toEqual([RULE, "✓ explained Checkout/Pay", ""]);
  });

  it("CommandLine O1: story run lists each checkpoint on the rail, the last closing it", async () => {
    const ran = await cli(["story", "run", "shop/usual", ...at(projectRoot)]);

    expect(ran.stdout).toBe(
      [
        "story shop/usual · ✓ ok  (31 steps, 21 turns, 0 denials, 0 issues)",
        "  │ checkpoint paid      #79   @5000ms   Checkout/Pay/checkout-1=PAID",
        "  │ checkpoint declined  #123  @7000ms   Checkout/Pay/checkout-1=CARD",
        "  │ checkpoint retried   #195  @8500ms   Checkout/Pay/checkout-1=PAID",
        "  │ checkpoint left      #263  @8500ms   Checkout/Pay/checkout-1=LEFT",
        "  ╰─ checkpoint end       #279  @12500ms  Checkout/Pay/checkout-1=LEFT",
        "",
        RULE,
        "✓ shop/usual passed · 5 checkpoints",
        "",
      ].join("\n"),
    );
  });

  it("CommandLine O1: trace puts an issue's mark on the rail column, an error × and a warning !", async () => {
    const traced = await cli(["trace", "shop/usual", "--issues", ...at(projectRoot)]);

    expect(traced.stdout).toContain("story shop/usual · 1 tab (main:1) · filter: --issues\n");
    expect(traced.stdout).toContain(
      "\n  !  #40   ended pay  notSent Rejected  -> Checkout/Pay/checkout-1\n",
    );
    expect(traced.stdout).toContain(
      "\n  ×  #113  ended pay#2  failure CardDeclined  -> Checkout/Pay/checkout-1\n",
    );
    expect(/│ +[!×] /u.test(traced.stdout)).toBe(false);
    expect(
      traced.stdout
        .trimEnd()
        .endsWith(`${RULE}\n! shop/usual · 3 matching issue events across 3 steps`),
    ).toBe(true);
  });

  it("CommandLine O1: help lays out usage, subcommands and flags on rails; global flags only at the root", async () => {
    const [root, traced] = await Promise.all([cli(["--help"]), cli(["trace", "--help"])]);

    expect(root.stdout.startsWith("flow · 0.0.0\n  ╰─ flow <subcommand> [flags]\n")).toBe(true);
    expect(root.stdout).toContain("\nsubcommands\n  │ check          Check every app");
    expect(root.stdout).toContain(
      "\n  ╰─ trace         Run a Story once, or read an exported Trace artifact, and print its trace\n",
    );
    expect(root.stdout).toContain(
      "\nglobal flags\n  │ --help, -h               Show help information\n",
    );
    expect(traced.stdout).toContain(
      "flow trace · Run a Story once, or read an exported Trace artifact, and print its trace\n",
    );
    expect(traced.stdout).toContain(
      '  │ --format <text|json>     Output format: text or json (default: "text")\n',
    );
    expect(traced.stdout).not.toContain("global flags");
    expect(root.stdout).toContain("  ╰─ --log-level <level>     Minimum log level (all, trace,");
    expect(
      [...root.stdout.split("\n"), ...traced.stdout.split("\n")].filter((line) => line.length > 92),
    ).toEqual([]);
  });

  it("CommandLine O3: a refused invocation and a refused Story print one framed Diagnostic on stderr", async () => {
    const [typo, missing] = await Promise.all([
      cli(["stroy", "list", ...at(projectRoot)]),
      cli(["story", "run", "shop/nope", ...at(projectRoot)]),
    ]);

    expect([typo.code, typo.stdout]).toEqual([2, ""]);
    expect(
      typo.stderr.startsWith('  × InvalidUsage  Arguments  cli\n  │ unknown subcommand "stroy"'),
    ).toBe(true);
    expect(typo.stderr).toContain("  ╰─ help: Run flow --help for the commands and their flags.\n");
    expect(missing.stderr).toBe(
      [
        "  × InvalidUsage  UnknownStory  story.shop/nope",
        "  │ no Story has the id shop/nope",
        "  ╰─ help: Name a Story flow story list names.",
        "",
      ].join("\n"),
    );
  });

  it("CommandLine O1: colour only where the terminal shows it, and never in JSON", async () => {
    const ESC = "\u001b[";

    const [plain, coloured, data] = await Promise.all([
      cli(["check", ...at(projectRoot)]),
      cli(["check", ...at(projectRoot)], { color: true }),
      cli(["check", "--format", "json", ...at(projectRoot)], { color: true }),
    ]);

    expect([
      plain.stdout.includes(ESC),
      coloured.stdout.includes(ESC),
      data.stdout.includes(ESC),
    ]).toEqual([false, true, false]);

    const [toFile, toTerminal] = await Promise.all([
      cli(["stroy", "list", ...at(projectRoot)], { color: true }),
      cli(["stroy", "list", ...at(projectRoot)], { color: true, stderrTerminal: true }),
    ]);

    // Stdout a terminal and stderr a file: the file holds no colour codes; stderr a terminal does.
    expect([toFile.stderr.includes(ESC), toTerminal.stderr.includes(ESC)]).toEqual([false, true]);
    expect(
      coloured.stdout.replaceAll(new RegExp(`${ESC.replace("[", "\\[")}\\d+m`, "gu"), ""),
    ).toBe(plain.stdout);
  });
});
