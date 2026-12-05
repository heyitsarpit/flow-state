import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { Option, Schema } from "effect";
import { CARD_NUMBER, CARDHOLDER } from "../../fixtures/shop/inspection.ts";
import { documentOf, json } from "./output.ts";
import { cli } from "./run.ts";

const projectRoot = fileURLToPath(new URL("../..", import.meta.url));
const lazyRoot = fileURLToPath(new URL("./projects/lazy-clean", import.meta.url));
const errorsRoot = fileURLToPath(new URL("./projects/errors", import.meta.url));
const cardsRoot = fileURLToPath(new URL("../inspection/projects/cards", import.meta.url));

const cardsKeyedRoot = fileURLToPath(
  new URL("../inspection/projects/cards-keyed", import.meta.url),
);

const at = (root: string) => ["--project-root", root];

describe("CLI redaction split and NoDigestKey placement (Inspection R10, Q4, Q5)", () => {
  it("prints non-sensitive request inputs and actor inputs plain in CLI trace text with no hmac:64 digests", async () => {
    const [pulse, pause] = await Promise.all([
      cli(["trace", "shop/pulse-reload-mid-add", ...at(projectRoot)]),
      cli(["trace", "home/pause-reasons", ...at(projectRoot)]),
    ]);

    expect([pulse.code, pause.code]).toEqual([0, 0]);
    expect(pulse.stdout).not.toContain("hmac:");
    expect(pulse.stdout).toContain('{lineId:"l1", variantId:"v1"}');
    expect(pulse.stdout).toContain('{name:"ada"}');
    expect(pulse.stdout).toContain("Shop/Cart[owner=main]");
    expect(pause.stdout).not.toContain("hmac:");
    expect(pause.stdout).toContain("Home/Room[room=lounge]");
  });

  it("prints Schema-sensitive values as #xxxx digests in CLI trace text while JSON keeps hmac:64", async () => {
    const [text, jsonOut] = await Promise.all([
      cli(["trace", "shop/card-redacted", ...at(cardsRoot)]),
      cli(["trace", "shop/card-redacted", "--format", "json", ...at(cardsRoot)]),
    ]);

    expect([text.code, jsonOut.code]).toEqual([0, 0]);
    expect(text.stdout).not.toContain(CARD_NUMBER);
    expect(text.stdout).not.toContain(CARDHOLDER);
    expect(text.stdout).not.toContain("hmac:");
    expect(/#[0-9a-f]{4}/u.test(text.stdout)).toBe(true);
    expect(/hmac:[0-9a-f]{64}/u.test(jsonOut.stdout)).toBe(true);
  });

  it("prints non-sensitive fake truths plain in CLI trace text while JSON still redacts them", async () => {
    const [text, jsonOut] = await Promise.all([
      cli(["trace", "session/corrupt-record", ...at(projectRoot)]),
      cli(["trace", "session/corrupt-record", "--format", "json", ...at(projectRoot)]),
    ]);

    expect([text.code, jsonOut.code]).toEqual([0, 0]);
    expect(text.stdout).toContain("not valid json");
    expect(text.stdout).not.toContain("hmac:");
    expect(jsonOut.stdout).not.toContain("not valid json");
  });

  it("warns NoDigestKey once in flow check only and never on story run, trace, or graph stderr", async () => {
    const [runOut, traceOut, graphOut, checkUnkeyed, checkKeyed] = await Promise.all([
      cli(["story", "run", "shop/card-redacted", ...at(cardsRoot)]),
      cli(["trace", "shop/card-redacted", ...at(cardsRoot)]),
      cli(["graph", "--app", "shop/cards", ...at(cardsRoot)]),
      cli(["check", ...at(cardsRoot)]),
      cli(["check", ...at(cardsKeyedRoot)]),
    ]);

    expect([runOut.code, traceOut.code, graphOut.code, checkUnkeyed.code, checkKeyed.code]).toEqual(
      [0, 0, 0, 0, 0],
    );
    expect([runOut.stderr, traceOut.stderr, graphOut.stderr].join("")).not.toContain("NoDigestKey");
    expect(checkUnkeyed.stderr).toBe("");
    expect(checkUnkeyed.stdout).toContain("NoDigestKey");
    expect(checkUnkeyed.stdout).toContain("flow.config.ts");
    expect(checkUnkeyed.stdout).toContain("#xxxx");
    expect(checkKeyed.stdout).not.toContain("NoDigestKey");
  });
});

describe("check, story list, describe, run, explain, and help formats", () => {
  it("check prints location first without repeating export on located lines", async () => {
    const checked = await cli(["check", ...at(errorsRoot)]);

    expect(checked.code).toBe(1);
    expect(/ {2}× error +UnknownField +app\.ts:14/u.test(checked.stdout)).toBe(true);
    expect(checked.stdout).not.toContain("export LampMachine");
  });

  it("story list prints total count footer and grouped --coverage by machine", async () => {
    const [all, cov] = await Promise.all([
      cli(["story", "list", ...at(projectRoot)]),
      cli(["story", "list", "--coverage", "--app", "shop", ...at(projectRoot)]),
    ]);

    expect([all.code, cov.code]).toEqual([0, 0]);
    expect(/✓ \d+ stories · \d+ apps$/u.test(all.stdout.trimEnd())).toBe(true);
    expect(cov.stdout).toContain("Checkout/Pay");
    expect(cov.stdout).toContain("Shop/Cart");
    expect(cov.stdout).toContain("not reached");
  }, 60_000);

  it("story describe drops run rules and fixtures layers and prints readable actor refs", async () => {
    const described = await cli([
      "story",
      "describe",
      "shop/pulse-reload-mid-add",
      ...at(projectRoot),
    ]);

    expect(described.code).toBe(0);
    expect(described.stdout).not.toContain("run rules");
    expect(described.stdout).not.toContain("fixtures");
    expect(described.stdout).toContain("Shop/Shopper[main]");
    expect(described.stdout).toContain("Shop/Cart[owner=main]");
    expect(described.stdout).toContain(
      "✓ shop/pulse-reload-mid-add · 10 steps · 1 checkpoint (settled) · 1 fake server",
    );
  });

  it("story run aligns unknown ending counts with JSON and puts verdict in one footer", async () => {
    const [usual, pulse, jsonPulse] = await Promise.all([
      cli(["story", "run", "shop/usual", ...at(projectRoot)]),
      cli(["story", "run", "shop/pulse-reload-mid-add", ...at(projectRoot)]),
      cli(["trace", "shop/pulse-reload-mid-add", "--format", "json", ...at(projectRoot)]),
    ]);

    expect([usual.code, pulse.code, jsonPulse.code]).toEqual([0, 0, 0]);
    expect(pulse.stdout).not.toContain("0 issues");
    expect(usual.stdout).toContain("Checkout/Pay[checkout-1] PAID");
    expect(usual.stdout).not.toContain("#79");
    expect(
      usual.stdout
        .trimEnd()
        .endsWith("✓ passed · 31 steps · 21 turns · 0 denials · 3 issues · 5 checkpoints"),
    ).toBe(true);
    expect(
      pulse.stdout
        .trimEnd()
        .endsWith("✓ passed · 10 steps · 6 turns · 0 denials · 1 unknown ending · 1 checkpoint"),
    ).toBe(true);

    const doc = Option.getOrThrow(documentOf(jsonPulse.stdout));

    const summary = Schema.decodeUnknownSync(
      Schema.Struct({ summary: Schema.Struct({ unknowns: Schema.Number }) }),
    )(doc.data).summary;

    expect(summary.unknowns).toBe(1);
  });

  it("explain drops raises a copy skips by default, names watched context machine/fields, and formats AmbiguousMachine plainly", async () => {
    const [machineOut, stateOut, ambigOut] = await Promise.all([
      cli(["explain", "Shop/CheckoutFlow", ...at(projectRoot)]),
      cli(["explain", "Shop/CheckoutFlow", "BROWSING", "Begin", ...at(projectRoot)]),
      cli(["explain", "Checkout/Pay", ...at(projectRoot)]),
    ]);

    expect([machineOut.code, stateOut.code, ambigOut.code]).toEqual([0, 0, 2]);
    expect(machineOut.stdout).not.toContain("raises a copy skips");
    expect(machineOut.stdout).toContain("  ╰─ terminal  DONE");
    expect(machineOut.stdout).toContain("CartChanged     <- context count (Shop/Cart lines)");
    expect(stateOut.stdout).toContain("-> ADDRESS unless guard check denies EmptyCart or CartBusy");
    expect(ambigOut.stderr).toContain("  × Checkout/Pay is in more than one app:");
    expect(ambigOut.stderr).not.toContain("AmbiguousMachine");
  });

  it("CLI error messages omit the code triple in text mode, explain --step ranges, and expose ConfigLoadFailed NotLoaded cause", async () => {
    const root = mkdtempSync(join(tmpdir(), "flow-not-loaded-"));

    try {
      writeFileSync(join(root, "package.json"), '{ "type": "module" }');
      writeFileSync(
        join(root, "flow.config.ts"),
        'import { missing } from "./does-not-exist-anywhere.ts";\nexport default missing;\n',
      );

      const [badConfig, badConfigJson, typo, badStep, missingStory, nopeCkpt, traceHelp] =
        await Promise.all([
          cli(["check", ...at(root)]),
          cli(["check", "--format", "json", ...at(root)]),
          cli(["stroy", "list", ...at(projectRoot)]),
          cli(["trace", "shop/pulse-reload-mid-add", "--step", "5..2", ...at(projectRoot)]),
          cli(["story", "run", "nope/x", ...at(projectRoot)]),
          cli(["trace", "shop/pulse-reload-mid-add", "--at", "nope", ...at(projectRoot)]),
          cli(["trace", "--help"]),
        ]);

      expect(badConfig.code).toBe(2);
      expect(badConfig.stderr).toContain("flow.config.ts did not load:");
      expect(badConfig.stderr).toContain("does-not-exist-anywhere");
      expect(badConfig.stderr).not.toContain("InvalidUsage");
      expect(badConfig.stderr).not.toContain("ConfigLoadFailed");

      expect(badConfigJson.code).toBe(2);
      expect(badConfigJson.stderr).toContain("ConfigLoadFailed");

      expect(typo.stderr).toContain('  × unknown subcommand "stroy" for flow');
      expect(typo.stderr).not.toContain("InvalidUsage");

      expect(badStep.code).toBe(2);
      expect(badStep.stderr).toContain(
        "  × --step 5..2 is not a range: the first step is larger than the last",
      );

      expect(missingStory.stderr).toContain("  × no Story has the id nope/x");
      expect(missingStory.stderr).not.toContain("UnknownStory");

      expect(nopeCkpt.code).toBe(2);
      expect(nopeCkpt.stderr).toContain(
        '  × the Story has no checkpoint named "nope"; it has: settled',
      );
      expect(nopeCkpt.stderr).not.toContain("UnknownCheckpoint");

      expect(traceHelp.stdout).toContain("--view <text|story>");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("trace default, flags, feature matrix, --view story, --at, and broken rules", () => {
  it("trace default cuts wiring, aligns footer counts with JSON, and keeps readable kept lines", async () => {
    const [pulse, lost, jsonPulse] = await Promise.all([
      cli(["trace", "shop/pulse-reload-mid-add", ...at(projectRoot)]),
      cli(["trace", "shop/lost-confirm", ...at(projectRoot)]),
      cli(["trace", "shop/pulse-reload-mid-add", "--format", "json", ...at(projectRoot)]),
    ]);

    expect([pulse.code, lost.code, jsonPulse.code]).toEqual([0, 0, 0]);
    expect(/^\s+│\s+#\d+/mu.test(pulse.stdout)).toBe(false);
    expect(pulse.stdout).not.toContain("minted ");
    expect(pulse.stdout).not.toContain("ack ");
    expect(pulse.stdout).not.toContain("capture landed");
    expect(pulse.stdout).not.toContain("(Other)");
    expect(pulse.stdout).not.toContain("(Begin)");
    expect(pulse.stdout).not.toContain("(on.Add[0])");
    expect(pulse.stdout).toContain("tells Shop/CartPulse[pulse-main]");
    expect(pulse.stdout).toContain("retries add (same attempt)");
    expect(pulse.stdout).toContain("fresh");
    expect(pulse.stdout).toContain("restored");
    expect(pulse.stdout).toContain("1 unknown ending (step 5, add)");
    expect(pulse.stdout).toContain("more: flow trace shop/pulse-reload-mid-add [--step 5]");
    expect(pulse.stdout).not.toContain("2 issues");

    expect(lost.stdout).toContain("timed out after 60s, ending unknown -> PayUnsure");
    expect(lost.stdout).toContain("timer slow fired (@8000ms)");
    expect(lost.stdout).toContain("settled at step 10");

    const doc = Option.getOrThrow(documentOf(jsonPulse.stdout));

    const summary = Schema.decodeUnknownSync(
      Schema.Struct({ summary: Schema.Struct({ unknowns: Schema.Number }) }),
    )(doc.data).summary;

    expect(summary.unknowns).toBe(1);
  });

  it("omits [tab] on single-tab stories and omits @0ms when clock has not moved", async () => {
    const denied = await cli(["trace", "shop/order-denied-late", ...at(projectRoot)]);

    expect(denied.code).toBe(0);
    expect(denied.stdout).toContain("story shop/order-denied-late · 1 tab");
    expect(denied.stdout).not.toContain("[main:1]");
    expect(denied.stdout).not.toContain("@0ms");
    expect(denied.stdout).toContain(
      "×  Checkout/Pay[checkout-1] in PAYING · Placed denied: LateMayNotLeave",
    );
  });

  it("--actor matches readable actor names and --limit formats the truncated footer cleanly", async () => {
    const [actorOut, limitOut] = await Promise.all([
      cli([
        "trace",
        "shop/pulse-reload-mid-add",
        "--actor",
        "Cart[owner=main]",
        ...at(projectRoot),
      ]),
      cli(["trace", "shop/pulse-reload-mid-add", "--limit", "8", ...at(projectRoot)]),
    ]);

    expect([actorOut.code, limitOut.code]).toEqual([0, 0]);
    expect(actorOut.stdout).toContain("only Cart[owner=main]");
    expect(actorOut.stdout).toContain("ensure Shop/Cart[owner=main] -> OPEN");
    expect(actorOut.stdout).not.toContain("ensure Shop/Shopper[main]");
    expect(limitOut.stdout).toContain("more lines hidden by --limit 8:");
    expect(limitOut.stdout).toContain("showing 8 of ");
  });

  it("prints feature-matrix rows: keyed .each field diffs, keyed paused schedules, hydration merge, NotAdopted, RecordKept, and SecondTabNoPersistence", async () => {
    const [pauseOut, hydrateOut, droppedOut, keptOut, twoTabOut] = await Promise.all([
      cli(["trace", "home/pause-reasons", ...at(projectRoot)]),
      cli(["trace", "session/client-rename-then-hydrate", ...at(projectRoot)]),
      cli(["trace", "session/hydrated-billing", ...at(projectRoot)]),
      cli(["trace", "shop/unread-owed", ...at(projectRoot)]),
      cli(["trace", "shop/second-tab-looks-again", ...at(projectRoot)]),
    ]);

    expect([pauseOut.code, hydrateOut.code, droppedOut.code, keptOut.code, twoTabOut.code]).toEqual(
      [0, 0, 0, 0, 0],
    );
    expect(pauseOut.stdout).toContain("timer poll[t1] paused by Saving (56s left)");
    expect(/probes\[t1\]\.celsius \S+ -> \S+/u.test(pauseOut.stdout)).toBe(true);
    expect(hydrateOut.stdout).toContain(
      'hydrated Workspace/Org[acme] -> OPEN · kept name "Acme Client"',
    );
    expect(droppedOut.stdout).toContain("dropped (NotAdopted; ensure first)");
    expect(keptOut.stdout).toContain("lane quarantined: newer format on disk");
    expect(twoTabOut.stdout).toContain(
      "read-only: another tab owns persistence (SecondTabNoPersistence)",
    );
  });

  it("supports --view story prose and --at cut-only views", async () => {
    const [storyView, cutSettled, cutLate] = await Promise.all([
      cli(["trace", "shop/pulse-reload-mid-add", "--view", "story", ...at(projectRoot)]),
      cli(["trace", "shop/pulse-reload-mid-add", "--at", "settled", ...at(projectRoot)]),
      cli(["trace", "shop/lost-confirm", "--at", "late", ...at(projectRoot)]),
    ]);

    expect([storyView.code, cutSettled.code, cutLate.code]).toEqual([0, 0, 0]);
    expect(storyView.stdout).not.toContain("step 0 ·");
    expect(storyView.stdout).toContain("steps 0 to 2 · main:1");
    expect(storyView.stdout).toContain("1 unknown ending (step 5, add)");

    expect(cutSettled.stdout).not.toContain("step 0");
    expect(cutSettled.stdout).toContain(
      "cut settled · after step 9 · story time 1000ms (the whole run)",
    );
    expect(cutSettled.stdout).toContain("saved on the device");
    expect(cutSettled.stdout).toContain("not saved (starts fresh after a reload)");
    expect(cutSettled.stdout).toContain("1st call: response dropped");
    expect(cutSettled.stdout).toContain("2nd call: answered");

    expect(cutLate.stdout).toContain("cut late · after step 7 · story time 61000ms");
    expect(cutLate.stdout).toContain("lane    pay, held: its ending is unknown (step 6)");
    expect(cutLate.stdout).toContain("timer  check, due @63000ms");
  });

  it("trace --issues shows broken rules with step mark, source file:line, and rule source lines", async () => {
    const root = mkdtempSync(join(tmpdir(), "flow-broken-rule-cli-"));

    try {
      const testingUrl = new URL("../../src/host/testing/index.ts", import.meta.url).href;
      const rootUrl = new URL("../../src/index.ts", import.meta.url).href;
      const rulesUrl = new URL("../../fixtures/rules.ts", import.meta.url).href;

      writeFileSync(join(root, "package.json"), '{ "type": "module" }');
      writeFileSync(
        join(root, "app.ts"),
        [
          `import { actorRef, app, definition, machine, runtimeSetup } from "${rootUrl}";`,
          `export const BadItem = definition({ id: "VerdictCli/BadItem", states: ["OPEN", "CLOSED"], events: { Break: {} }, memory: {} });`,
          `export const BadItemMachine = machine(BadItem, ({ S }) => ({`,
          `  default: S.OPEN,`,
          `  states: { OPEN: { on: { Break: S.CLOSED } }, CLOSED: {} },`,
          `})).rules(() => ({ invariants: { AlwaysOpen: ({ state }) => state === "OPEN" } }));`,
          `export const badRef = actorRef(BadItemMachine, "bad");`,
          `export const badCliApp = app({ id: "verdict-cli-bad", machines: { bad: BadItemMachine } });`,
          `export const badSetup = runtimeSetup({ app: badCliApp });`,
        ].join("\n"),
      );
      writeFileSync(
        join(root, "bad.stories.ts"),
        [
          `import { Story } from "${testingUrl}";`,
          `import { runRules } from "${rulesUrl}";`,
          `import { BadItem, badRef, badSetup } from "./app.ts";`,
          `export const failRuleStory = Story.app(badSetup, { id: "cli/fail-rule", fixtures: [], runRules })`,
          `  .ensure(badRef)`,
          `  .send(badRef, BadItem.E.Break({}));`,
        ].join("\n"),
      );
      writeFileSync(
        join(root, "flow.config.ts"),
        [
          `import { defineConfig } from "${testingUrl}";`,
          `import { badCliApp } from "./app.ts";`,
          `export default defineConfig({ apps: [{ app: badCliApp, stories: ["bad.stories.ts"] }] });`,
        ].join("\n"),
      );

      const [tracedIssues, ranFail] = await Promise.all([
        cli(["trace", "cli/fail-rule", "--issues", ...at(root)]),
        cli(["story", "run", "cli/fail-rule", ...at(root)]),
      ]);

      expect([tracedIssues.code, ranFail.code]).toEqual([1, 1]);
      expect(tracedIssues.stdout).toContain("× rule AlwaysOpen broke here");
      expect(tracedIssues.stdout).not.toContain("no issue");
      expect(tracedIssues.stdout).toContain(
        "× AlwaysOpen, your rule on VerdictCli/BadItem (app.ts:6)",
      );
      expect(tracedIssues.stdout).toContain("│  6 │");
      expect(tracedIssues.stdout).toContain("AlwaysOpen:");
      expect(tracedIssues.stdout).toContain("× failed · 1 broken rule in your program");

      expect(ranFail.stdout).toContain(
        "× broken  AlwaysOpen, your rule on VerdictCli/BadItem (app.ts:6)",
      );
      expect(ranFail.stdout).toContain("│  6 │");
      expect(ranFail.stdout).toContain("× failed · 1 broken rule in your program");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("formats neverBroke, unfinished, script faults, schema refusals, --all plumbing, and --full memory", async () => {
    const root = mkdtempSync(join(tmpdir(), "flow-verdict-views-"));

    try {
      const testingUrl = new URL("../../src/host/testing/index.ts", import.meta.url).href;
      const rootUrl = new URL("../../src/index.ts", import.meta.url).href;
      const rulesUrl = new URL("../../fixtures/rules.ts", import.meta.url).href;
      const looseUrl = new URL("../../src/test/loose.ts", import.meta.url).href;

      writeFileSync(join(root, "package.json"), '{ "type": "module" }');
      writeFileSync(
        join(root, "app.ts"),
        [
          `import { Effect, Schema } from "effect";`,
          `import { actorRef, app, definition, deny, Flow, machine, runtimeSetup, transaction } from "${rootUrl}";`,
          `export const Item = definition({ id: "VerdictCli/Item", states: ["OPEN", "CLOSED"], events: { Close: {}, Break: {} }, memory: {} });`,
          `export const ItemMachine = machine(Item, ({ S }) => ({ default: S.OPEN, states: { OPEN: { on: { Close: S.CLOSED, Break: S.OPEN } }, CLOSED: {} } })).rules(({ S }) => ({ invariants: { NeverReopened: { in: S.OPEN, check: () => true } }, terminals: [S.CLOSED] }));`,
          `const ping = transaction({ id: "VerdictCli/ping", input: { id: Schema.String }, key: ["id"], concurrency: "reject", services: [], commit: () => Effect.succeed({}) });`,
          `export const Looper = definition({ id: "VerdictCli/Looper", states: ["A"], events: { Go: {} }, internalEvents: { Pong: Flow.uncertain({}) }, memory: { n: Flow.initial(Schema.Number, 0) }, operations: ({ E }) => ({ ping: ping.outcomes({ success: E.Pong, failure: {}, unknown: E.Pong }) }) });`,
          `export const LooperMachine = machine(Looper, ({ S, O }) => ({ default: S.A, on: { Go: { actions: [O.ping.commit(() => ({ id: "1" }))] }, Pong: [{ guard: [({ memory }) => memory.n < 10_050 || deny("Stop")], updateMemory: ({ memory }) => ({ n: memory.n + 1 }), actions: [O.ping.commit(() => ({ id: "1" }))] }, { actions: [O.ping.cancel] }] } }));`,
          `export const Missing = definition({ id: "VerdictCli/Missing", states: ["IDLE"], events: {}, memory: { id: Flow.input(Schema.String) } });`,
          `export const MissingMachine = machine(Missing, ({ S }) => ({ default: S.IDLE }));`,
          `export const itemRef = actorRef(ItemMachine, "one");`,
          `export const loopRef = actorRef(LooperMachine, "loop");`,
          `export const cliApp = app({ id: "verdict-cli", machines: { item: ItemMachine, loop: LooperMachine, missing: MissingMachine } });`,
          `export const setup = runtimeSetup({ app: cliApp });`,
        ].join("\n"),
      );
      writeFileSync(
        join(root, "suite.stories.ts"),
        [
          `import { Story } from "${testingUrl}";`,
          `import { loose } from "${looseUrl}";`,
          `import { runRules } from "${rulesUrl}";`,
          `import { Item, ItemMachine, itemRef, Looper, loopRef, MissingMachine, setup } from "./app.ts";`,
          `export const failNeverBrokeStory = Story.app(setup, { id: "cli/fail-never-broke", fixtures: [], runRules }).rules({ expectBroken: [ItemMachine.rules.NeverReopened] }).ensure(itemRef);`,
          `export const unfinishedStory = Story.app(setup, { id: "cli/unfinished", fixtures: [], runRules }).ensure(loopRef).send(loopRef, Looper.E.Go({}));`,
          `export const faultStory = Story.app(setup, { id: "cli/fault", fixtures: [], runRules }).ensure(itemRef).disposeRuntime().send(itemRef, Item.E.Close({}));`,
          `export const rejectedStory = Story.app(setup, { id: "cli/rejected", fixtures: [], runRules }).create(MissingMachine, loose({}));`,
        ].join("\n"),
      );
      writeFileSync(
        join(root, "flow.config.ts"),
        [
          `import { defineConfig } from "${testingUrl}";`,
          `import { cliApp } from "./app.ts";`,
          `export default defineConfig({ apps: [{ app: cliApp, stories: ["suite.stories.ts"] }] });`,
        ].join("\n"),
      );

      const [neverOut, unfinOut, faultOut, rejOut, allOut, fullOut] = await Promise.all([
        cli(["story", "run", "cli/fail-never-broke", ...at(root)]),
        cli(["story", "run", "cli/unfinished", ...at(root)]),
        cli(["story", "run", "cli/fault", ...at(root)]),
        cli(["story", "run", "cli/rejected", ...at(root)]),
        cli(["trace", "shop/pulse-reload-mid-add", "--step", "5", "--all", ...at(projectRoot)]),
        cli(["trace", "shop/pulse-reload-mid-add", "--step", "5", "--full", ...at(projectRoot)]),
      ]);

      expect([neverOut.code, unfinOut.code, faultOut.code, rejOut.code]).toEqual([1, 1, 2, 2]);
      expect(neverOut.stdout).toContain(
        "! neverBroke  NeverReopened, your rule on VerdictCli/Item",
      );
      expect(neverOut.stdout).toContain("× failed · 1 rule expected to break never did");

      expect(unfinOut.stdout).toContain(
        "! unfinished  the turn limit was reached before the run went quiet",
      );
      expect(unfinOut.stdout).toContain(
        "! incomplete · the run never went quiet (the turn limit was reached)",
      );

      expect(faultOut.stderr).toContain("× StoryInvalidCommand RuntimeDisposed");
      expect(faultOut.stderr).toContain("before it:");
      expect(faultOut.stderr).toContain("× aborted at step 2");

      expect(rejOut.stderr).toContain("× SchemaValidation · create VerdictCli/Missing (step 0):");
      expect(rejOut.stderr).toContain("× aborted at step 0");

      expect([allOut.code, fullOut.code]).toEqual([0, 0]);
      expect(allOut.stdout).toContain("minted ");
      expect(allOut.stdout).toContain("write acknowledge ");
      expect(/\n\s+│\s+#\d+\s/u.test(allOut.stdout)).toBe(true);
      expect(/adding\s+""\s+->\s+"l1"/u.test(fullOut.stdout)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("graph text outputs match the accepted mockups", () => {
  it("formats machine graph with unified unless phrase, fragment wording, and no rule indexes", async () => {
    const out = await cli(["graph", "Shop/CheckoutFlow", "--app", "shop", ...at(projectRoot)]);

    expect(out.code).toBe(0);
    expect(out.stdout).not.toContain("place ids are");
    expect(out.stdout).not.toContain("Begin[0]");
    expect(out.stdout).not.toContain("raises form.Typed");
    expect(
      /PaymentChanged +-> DONE unless guard check denies NotPaid; otherwise stay/u.test(out.stdout),
    ).toBe(true);
    expect(/AddressTyped +stay · passes Typed to form/u.test(out.stdout)).toBe(true);
    expect(/Back +-> SHIPPING, at the child it left/u.test(out.stdout)).toBe(true);
  });

  it("formats app graph with lifecycle states, shared owner names, stream rows, and lazy tags", async () => {
    const [shopOut, chatOut, lazyOut] = await Promise.all([
      cli(["graph", "--app", "shop", ...at(projectRoot)]),
      cli(["graph", "--app", "chat", ...at(projectRoot)]),
      cli(["graph", ...at(lazyRoot)]),
    ]);

    expect([shopOut.code, chatOut.code, lazyOut.code]).toEqual([0, 0, 0]);
    expect(shopOut.stdout).toContain("1 state (SHOWN)");
    expect(shopOut.stdout).toContain("8 states (BROWSING … DONE)");
    expect(shopOut.stdout).toContain("2 states (GUEST, SIGNED_IN)");
    expect(shopOut.stdout).not.toContain("4 machines (4 eager, 0 lazy)");
    expect(shopOut.stdout).toContain("shared by pay and checkout");
    expect(chatOut.stdout).toContain("stream");
    expect(lazyOut.stdout).toContain("(lazy)");
  });
});

describe("trace prose, summary parity, ending reasons, filtering, verdict cards, and check warnings", () => {
  const ansiPattern = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "gu");
  const stripAnsi = (s: string) => s.replaceAll(ansiPattern, "");

  it("keeps --view story turns/diffs/checkpoints on color TTY and includes reload turns and unknown endings", async () => {
    const [coloredStory, reloadStory] = await Promise.all([
      cli(["trace", "shop/pulse-reload-mid-add", "--view", "story", ...at(projectRoot)], {
        color: true,
      }),
      cli(["trace", "transfers/lost-then-reload", "--view", "story", ...at(projectRoot)]),
    ]);

    expect([coloredStory.code, reloadStory.code]).toEqual([0, 0]);
    const plain = stripAnsi(coloredStory.stdout);
    expect(plain).toContain("Shop/Shopper[main] SignIn");
    expect(plain).toContain("Shop/Cart[owner=main] Add");
    expect(plain).toContain("At checkpoint settled");

    expect(reloadStory.stdout).toContain("restored, ending unknown");
    expect(reloadStory.stdout).toContain("Unsure");
    expect(reloadStory.stdout).toContain("check your statement");
  });

  it("aligns issue and unknown ending counts across trace, trace --issues, story run, and json", async () => {
    const [
      usualTrace,
      usualIssues,
      usualRun,
      usualTraceJson,
      usualRunJson,
      tabTrace,
      tabRun,
      tabJson,
      pulseRunJson,
    ] = await Promise.all([
      cli(["trace", "shop/usual", ...at(projectRoot)]),
      cli(["trace", "shop/usual", "--issues", ...at(projectRoot)]),
      cli(["story", "run", "shop/usual", ...at(projectRoot)]),
      json(["trace", "shop/usual", ...at(projectRoot)]),
      json(["story", "run", "shop/usual", ...at(projectRoot)]),
      cli(["trace", "shop/second-tab-looks-again", ...at(projectRoot)]),
      cli(["story", "run", "shop/second-tab-looks-again", ...at(projectRoot)]),
      json(["trace", "shop/second-tab-looks-again", ...at(projectRoot)]),
      json(["story", "run", "shop/pulse-reload-mid-add", ...at(projectRoot)]),
    ]);

    expect(usualTrace.stdout).toContain("3 issues");
    expect(usualIssues.stdout).toContain("3 matching issue events");
    expect(usualRun.stdout).toContain("3 issues");
    expect(usualTraceJson.out).toMatchObject(
      Option.some({ data: { summary: { issues: 3, unknowns: 0 } } }),
    );
    expect(usualRunJson.out).toMatchObject(Option.some({ data: { issues: 3, unknowns: 0 } }));

    expect(tabTrace.stdout).toContain("1 issue");
    expect(tabRun.stdout).toContain("1 issue");
    expect(tabJson.out).toMatchObject(
      Option.some({ data: { summary: { issues: 1, unknowns: 0 } } }),
    );

    expect(pulseRunJson.out).toMatchObject(Option.some({ data: { issues: 0, unknowns: 1 } }));
  });

  it("keeps denials in trace --issues footer when unknown endings are also present", async () => {
    const root = mkdtempSync(join(tmpdir(), "flow-denied-unknown-issues-"));

    try {
      const testingUrl = new URL("../../src/host/testing/index.ts", import.meta.url).href;
      const shopAppUrl = new URL("../../fixtures/shop/app.ts", import.meta.url).href;

      const flowMachineUrl = new URL(
        "../../fixtures/shop/machines/checkout-flow.ts",
        import.meta.url,
      ).href;

      const cartMachineUrl = new URL("../../fixtures/shop/machines/cart.ts", import.meta.url).href;
      const cartsServerUrl = new URL("../../fixtures/shop/server/carts.ts", import.meta.url).href;
      const cartLayerUrl = new URL("../../fixtures/shop/server/layer.ts", import.meta.url).href;

      const shopLayerUrl = new URL("../../fixtures/services/shop/server/layer.ts", import.meta.url)
        .href;

      writeFileSync(join(root, "package.json"), '{ "type": "module" }');
      writeFileSync(
        join(root, "du.stories.ts"),
        [
          `import { Story } from "${testingUrl}";`,
          `import { mainCart, mainFlow, mainShopper, storeSetup } from "${shopAppUrl}";`,
          `import { CheckoutFlow } from "${flowMachineUrl}";`,
          `import { Cart } from "${cartMachineUrl}";`,
          `import { Carts } from "${cartsServerUrl}";`,
          `import { CartFake } from "${cartLayerUrl}";`,
          `import { ShopFake } from "${shopLayerUrl}";`,
          `export const duStory = Story.app(storeSetup, { id: "den-unk/both", fixtures: [ShopFake, CartFake], runRules: [] })`,
          `  .ensure(mainShopper)`,
          `  .ensure(mainCart)`,
          `  .ensure(mainFlow)`,
          `  .send(mainFlow, CheckoutFlow.E.Begin())`,
          `  .world(Carts.addLine.hold({ at: "response" }))`,
          `  .send(mainCart, Cart.E.Add({ lineId: "l1", variantId: "v1" }))`,
          `  .reload();`,
        ].join("\n"),
      );
      writeFileSync(
        join(root, "flow.config.ts"),
        `import { defineConfig } from "${testingUrl}";\nimport { store } from "${shopAppUrl}";\nexport default defineConfig({ apps: [{ app: store, stories: ["du.stories.ts"] }] });`,
      );

      const out = await cli(["trace", "den-unk/both", "--issues", ...at(root)]);

      expect(out.code).toBe(0);
      expect(out.stdout).toContain("Begin denied: EmptyCart");
      expect(out.stdout).toContain("restored, ending unknown");
      expect(out.stdout).not.toContain("✓ passed");
      expect(out.stdout).toContain("matching issue events");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("prints actual unknown ending reason instead of timed out on non-timeout restored endings, and filters --actor + --issues cleanly", async () => {
    const [reloadOut, actorIssuesOut] = await Promise.all([
      cli(["trace", "transfers/lost-then-reload", ...at(projectRoot)]),
      cli([
        "trace",
        "shop/pulse-reload-mid-add",
        "--actor",
        "Shop/Shopper[main]",
        "--issues",
        ...at(projectRoot),
      ]),
    ]);

    expect([reloadOut.code, actorIssuesOut.code]).toEqual([0, 0]);
    expect(reloadOut.stdout).toContain("Bank.transfer restored, ending unknown -> Unsure");
    expect(reloadOut.stdout).not.toContain("timed out after 5s");

    expect(actorIssuesOut.stdout).toContain("0 matching events");
    expect(actorIssuesOut.stdout).not.toContain("step 0");
    expect(actorIssuesOut.stdout).not.toContain("step 3");
    expect(actorIssuesOut.stdout).not.toContain("SignIn");
  });

  it("uses #xxxx terminal digests on story fault summaries and enforces NoDigestKey count consistency in flow check", async () => {
    const root = mkdtempSync(join(tmpdir(), "flow-fault-redact-cli-"));

    try {
      const testingUrl = new URL("../../src/host/testing/index.ts", import.meta.url).href;
      const rootUrl = new URL("../../src/index.ts", import.meta.url).href;

      writeFileSync(join(root, "package.json"), '{ "type": "module" }');
      writeFileSync(
        join(root, "app.ts"),
        [
          `import { Schema } from "effect";`,
          `import { actorRef, app, definition, Flow, machine, runtimeSetup } from "${rootUrl}";`,
          `export const Holder = definition({`,
          `  id: "FaultCli/Holder",`,
          `  states: ["IDLE"],`,
          `  events: { Ping: {} },`,
          `  memory: { holder: Flow.input(Schema.String.annotate({ sensitive: true })) },`,
          `});`,
          `export const HolderMachine = machine(Holder, ({ S }) => ({ default: S.IDLE }));`,
          `export const holderRef = actorRef(HolderMachine, { holder: "Grace Hopper" });`,
          `export const faultApp = app({ id: "fault-cli", machines: { h: HolderMachine } });`,
          `export const setup = runtimeSetup({ app: faultApp });`,
        ].join("\n"),
      );
      writeFileSync(
        join(root, "f.stories.ts"),
        [
          `import { Story } from "${testingUrl}";`,
          `import { Holder, holderRef, setup } from "./app.ts";`,
          `export const disposedSensitive = Story.app(setup, { id: "cli/disposed-sensitive", fixtures: [], runRules: [] })`,
          `  .ensure(holderRef)`,
          `  .disposeRuntime()`,
          `  .send(holderRef, Holder.E.Ping({}));`,
        ].join("\n"),
      );
      writeFileSync(
        join(root, "flow.config.ts"),
        `import { defineConfig } from "${testingUrl}";\nimport { faultApp } from "./app.ts";\nexport default defineConfig({ apps: [{ app: faultApp, stories: ["f.stories.ts"] }] });`,
      );

      const [faultOut, checkText, checkJson, checkAppText, checkAppJson] = await Promise.all([
        cli(["story", "run", "cli/disposed-sensitive", ...at(root)]),
        cli(["check", ...at(cardsRoot)]),
        json(["check", ...at(cardsRoot)]),
        cli(["check", "--app", "shop/cards", ...at(cardsRoot)]),
        json(["check", "--app", "shop/cards", ...at(cardsRoot)]),
      ]);

      expect(faultOut.code).toBe(2);
      expect(faultOut.stderr).not.toContain("Grace Hopper");
      expect(faultOut.stderr).not.toContain("hmac:");
      expect(faultOut.stderr).toContain("#");

      expect([checkText.code, checkJson.code, checkAppText.code, checkAppJson.code]).toEqual([
        0, 0, 0, 0,
      ]);
      expect(checkText.stdout).toContain("NoDigestKey");
      expect(checkText.stdout).not.toContain("0 warnings");
      expect(checkText.stdout).toContain("! 1 app checked · 0 errors, 1 warning");
      expect(checkJson.out).toMatchObject(Option.some({ data: { summary: { warnings: 1 } } }));
      expect(checkAppText.stdout).toBe("✓ shop/cards checked · 0 errors, 0 warnings\n");
      expect(checkAppJson.out).toMatchObject(Option.some({ data: { summary: { warnings: 0 } } }));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("locates placed fragment rules and preserves broken rule verdicts under --view story and --limit", async () => {
    const root = mkdtempSync(join(tmpdir(), "flow-frag-verdict-cli-"));

    try {
      const testingUrl = new URL("../../src/host/testing/index.ts", import.meta.url).href;
      const rootUrl = new URL("../../src/index.ts", import.meta.url).href;
      const rulesUrl = new URL("../../fixtures/rules.ts", import.meta.url).href;

      writeFileSync(join(root, "package.json"), '{ "type": "module" }');
      writeFileSync(
        join(root, "frag.ts"),
        [
          `import { Schema } from "effect";`,
          `import { Flow, trait } from "${rootUrl}";`,
          `export const Frag = trait({`,
          `  id: "FragCli/Frag",`,
          `  hostEvents: { Flip: {} },`,
          `  memory: { ok: Flow.initial(Schema.Boolean, true) },`,
          `}, () => ({`,
          `  on: { Flip: { updateMemory: () => ({ ok: false }) } },`,
          `})).rules(() => ({ invariants: { StayGood: ({ memory }) => memory.ok } }));`,
        ].join("\n"),
      );
      writeFileSync(
        join(root, "app.ts"),
        [
          `import { actorRef, app, definition, machine, runtimeSetup } from "${rootUrl}";`,
          `import { Frag } from "./frag.ts";`,
          `export const Host = definition({`,
          `  id: "FragCli/Host",`,
          `  states: ["ON"],`,
          `  events: { BreakFrag: {} },`,
          `  traits: { frag: Frag },`,
          `});`,
          `export const HostMachine = machine(Host, ({ S, E }) => ({`,
          `  default: S.ON,`,
          `  on: { BreakFrag: { raise: [E.frag.Flip] } },`,
          `}));`,
          `export const hostRef = actorRef(HostMachine, "h1");`,
          `export const fragApp = app({ id: "frag-cli", machines: { host: HostMachine } });`,
          `export const setup = runtimeSetup({ app: fragApp });`,
        ].join("\n"),
      );
      writeFileSync(
        join(root, "f.stories.ts"),
        [
          `import { Story } from "${testingUrl}";`,
          `import { runRules } from "${rulesUrl}";`,
          `import { Host, hostRef, setup } from "./app.ts";`,
          `export const fragBreak = Story.app(setup, { id: "frag/break", fixtures: [], runRules })`,
          `  .ensure(hostRef)`,
          `  .checkpoint("before")`,
          `  .send(hostRef, Host.E.BreakFrag({}));`,
        ].join("\n"),
      );
      writeFileSync(
        join(root, "flow.config.ts"),
        `import { defineConfig } from "${testingUrl}";\nimport { fragApp } from "./app.ts";\nexport default defineConfig({ apps: [{ app: fragApp, stories: ["f.stories.ts"] }] });`,
      );

      const [runOut, storyViewOut, limitedOut] = await Promise.all([
        cli(["story", "run", "frag/break", ...at(root)]),
        cli(["trace", "frag/break", "--view", "story", ...at(root)]),
        cli(["trace", "frag/break", "--limit", "1", ...at(root)]),
      ]);

      expect([runOut.code, storyViewOut.code, limitedOut.code]).toEqual([1, 1, 1]);
      expect(runOut.stdout).toContain("frag.ts:9");
      expect(runOut.stdout).toContain("StayGood:");

      expect(storyViewOut.stdout).toContain("1  step 0");
      expect(storyViewOut.stdout).toContain("StayGood");
      expect(storyViewOut.stdout).toContain("1 broken rule in your program");

      expect(limitedOut.stdout).toContain("× rule StayGood broke here");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("counts filtered issues in --view story --step and deduplicates multi-tab reload restored actors", async () => {
    const [stepOneStory, threeTabsStory] = await Promise.all([
      cli(["trace", "shop/usual", "--view", "story", "--step", "1", ...at(projectRoot)]),
      cli(["trace", "shop/three-tabs-checkout", "--view", "story", ...at(projectRoot)]),
    ]);

    expect([stepOneStory.code, threeTabsStory.code]).toEqual([0, 0]);
    expect(stepOneStory.stdout).toContain("0 issues");
    expect(stepOneStory.stdout).not.toContain("3 issues");

    expect(threeTabsStory.stdout).not.toContain(
      "[second:2] Shop/CheckoutFlow[cartId=main] restored",
    );
    const section8 = threeTabsStory.stdout.split("\n\n").find((b) => b.includes("step 9 · reload"));
    expect(section8).toBeDefined();
    expect((section8 ?? "").split("Shop/CheckoutFlow[cartId=main]").length - 1).toBe(1);
  });
});
