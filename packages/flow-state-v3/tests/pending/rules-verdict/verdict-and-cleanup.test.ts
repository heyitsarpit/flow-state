import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Context, Deferred, Effect, Layer, Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import {
  actorRef,
  app,
  definition,
  deny,
  Flow,
  FlowError,
  machine,
  RuntimeDefaults,
  runtimeSetup,
  transaction,
} from "../../../src/index.ts";
import {
  Fake,
  propertyTest,
  PropertyTestFailed,
  Story,
  StoryFailed,
  StoryScriptFault,
  verdictOf,
} from "../../../src/host/testing/index.ts";
import * as testing from "../../../src/host/testing/index.ts";
import { account, bankSetup } from "../../../fixtures/transfers/app.ts";
import { Bank } from "../../../fixtures/transfers/server/bank.ts";
import { BankFake } from "../../../fixtures/transfers/server/layer.ts";
import { samples as transferSamples } from "../../../fixtures/transfers/stories/samples.ts";
import { Stepper } from "../../../fixtures/number-input/machines/stepper.ts";
import { cli } from "../../cli/run.ts";
import { loose } from "../../../src/test/loose.ts";

const faultOf = (run: Promise<unknown>) =>
  run.then(
    () => undefined,
    (fault: unknown) => fault,
  );

describe("Host R8, R9, I13, I15, I23: verdictOf, StoryFailed and StoryScriptFault", () => {
  it("resolves run() only when passed and rejects StoryFailed { verdict, run } with partial trace on break", async () => {
    const { BrokenStepperMachine } =
      await import("../../../fixtures/number-input/pending/stepper-rules.ts");

    const story = Story.machine(BrokenStepperMachine, {
      id: "verdict/broken-run",
      props: { value: 5, min: 0, max: 20, step: 1 },
      runRules: [],
    })
      .send(Stepper.E.Typed({ text: "99" }))
      .checkpoint("after-type");

    const fault = await faultOf(story.run());
    const failed = fault instanceof StoryFailed ? fault : undefined;

    expect(failed).toBeDefined();
    expect(failed?.verdict.broken[0]?.rule).toBe(
      BrokenStepperMachine.rules.TypedStaysIdle["~rule"],
    );
    expect(failed?.verdict.broken[0]?.step).toBe(1);
    expect(failed?.run.trace.events.length).toBeGreaterThan(0);
  });

  it("folds Turns and Settle limits into StoryFailed with verdict.unfinished and deletes StoryTurnLimit (Host R9, Stories R6)", async () => {
    expect("StoryTurnLimit" in testing).toBe(false);

    const ping = transaction({
      id: "PendingPing/ping",
      input: { id: Schema.String },
      key: ["id"],
      concurrency: "reject",
      services: [],
      commit: () => Effect.succeed({}),
    });

    const Looper = definition({
      id: "PendingPing/Looper",
      states: ["A"],
      events: { Go: {} },
      internalEvents: { Pong: Flow.uncertain({}) },
      memory: { n: Flow.initial(Schema.Number, 0) },
      operations: ({ E }) => ({
        ping: ping.outcomes({ success: E.Pong, failure: {}, unknown: E.Pong }),
      }),
    });

    const LooperMachine = machine(Looper, ({ S, O }) => ({
      default: S.A,
      on: {
        Go: { actions: [O.ping.commit(() => ({ id: "1" }))] },
        Pong: [
          {
            guard: [({ memory }) => memory.n < 10_050 || deny("Stop")],
            updateMemory: ({ memory }) => ({ n: memory.n + 1 }),
            actions: [O.ping.commit(() => ({ id: "1" }))],
          },
          {},
        ],
      },
    }));

    const spin = transaction({
      id: "PendingSpin/spin",
      input: { id: Schema.String },
      key: ["id"],
      concurrency: "reject",
      services: [],
      commit: () => Effect.forever(Effect.yieldNow),
    });

    const Spinner = definition({
      id: "PendingSpin/Spinner",
      states: ["A"],
      events: { Go: {} },
      internalEvents: { Done: Flow.uncertain({}) },
      memory: {},
      operations: ({ E }) => ({
        spin: spin.outcomes({ success: E.Done, failure: {}, unknown: E.Done }),
      }),
    });

    const SpinnerMachine = machine(Spinner, ({ S, O }) => ({
      default: S.A,
      on: { Go: { actions: [O.spin.commit(() => ({ id: "1" }))] }, Done: {} },
    }));

    const loopRef = actorRef(LooperMachine, "l1");
    const spinRef = actorRef(SpinnerMachine, "s1");

    const turnsFault = await faultOf(
      Story.app(
        runtimeSetup({ app: app({ id: "loop-verdict", machines: { ref: LooperMachine } }) }),
        { id: "verdict/turn-limit", fixtures: [], runRules: [] },
      )
        .ensure(loopRef)
        .send(loopRef, Looper.E.Go({}))
        .run(),
    );

    const turnsFailed = turnsFault instanceof StoryFailed ? turnsFault : undefined;
    expect(turnsFailed).toBeDefined();
    expect(Option.getOrUndefined(turnsFailed?.verdict.unfinished ?? Option.none())).toBe("Turns");
    expect(turnsFailed?.run.evidence.filter((e) => e._tag === "Turn").length).toBe(10_000);
    expect(turnsFailed?.run.trace.events.length).toBeGreaterThan(0);

    const settleFault = await faultOf(
      Story.app(
        runtimeSetup({ app: app({ id: "spin-verdict", machines: { ref: SpinnerMachine } }) }),
        { id: "verdict/settle-limit", fixtures: [], runRules: [] },
      )
        .ensure(spinRef)
        .send(spinRef, Spinner.E.Go({}))
        .run(),
    );

    const settleFailed = settleFault instanceof StoryFailed ? settleFault : undefined;
    expect(settleFailed).toBeDefined();
    expect(Option.getOrUndefined(settleFailed?.verdict.unfinished ?? Option.none())).toBe("Settle");
  });

  it("rejects script faults with StoryScriptFault before any verdict (Host R8, Stories R4)", async () => {
    const emptyHold = Story.app(bankSetup, {
      id: "verdict/script-fault",
      fixtures: [BankFake],
      runRules: [],
    })
      .ensure(account)
      .world(Bank.transfer.release());

    const fault = await faultOf(emptyHold.run());
    const scriptFault = fault instanceof StoryScriptFault ? fault : undefined;

    expect(scriptFault).toBeDefined();
    expect(scriptFault?.problem).toContain("nothing held");
  });

  it("verdictOf is pure over the finished run and keeps failing when a break is added (Host I13, I15)", async () => {
    const { RuledStepperMachine } =
      await import("../../../fixtures/number-input/pending/stepper-rules.ts");

    const okRun = await Story.machine(RuledStepperMachine, {
      id: "verdict/pure-ok",
      props: { value: 5, min: 0, max: 20, step: 1 },
      runRules: [],
    })
      .send(Stepper.E.Typed({ text: "6" }))
      .run();

    const cleanVerdict = verdictOf(okRun, [], { expectBroken: [], off: [] });
    expect(cleanVerdict.broken).toEqual([]);

    const extraRule = {
      rule: "ExtraBreak" as const,
      broken: () => [
        {
          rule: "ExtraBreak" as const,
          step: 0,
          tab: { name: "main", open: 1 },
          at: "extra",
          evidence: [],
          summary: "extra break",
        },
      ],
    };

    const withBreak = verdictOf(okRun, [extraRule], { expectBroken: [], off: [] });
    expect(withBreak.broken.map((b) => b.rule)).toContain("ExtraBreak");
  });
});

describe("Host R11, I14, I21: expectBroken matching and RuleThrew isolation", () => {
  it("matches narrowed expectBroken, fails on wrong step or extra unmatched break, and passes bare token across multiple breaks", async () => {
    const { BrokenStepperMachine } =
      await import("../../../fixtures/number-input/pending/stepper-rules.ts");

    // Narrowed by step and where predicate passes cleanly.
    const matched = await Story.machine(BrokenStepperMachine, {
      id: "verdict/expect-match",
      props: { value: 5, min: 0, max: 20, step: 1 },
      runRules: [],
    })
      .rules({
        expectBroken: [
          {
            rule: BrokenStepperMachine.rules.TypedStaysIdle,
            step: 1,
            where: (b) => b.rule === BrokenStepperMachine.rules.TypedStaysIdle["~rule"],
          },
        ],
      })
      .send(Stepper.E.Typed({ text: "99" }))
      .run();

    expect(matched.end).toBeDefined();

    // Bare rule token matches multiple breaks of that rule (Host R11).
    const multiBare = await Story.machine(BrokenStepperMachine, {
      id: "verdict/expect-bare-multi",
      props: { value: 5, min: 0, max: 20, step: 1 },
      runRules: [],
    })
      .rules({ expectBroken: [BrokenStepperMachine.rules.TypedStaysIdle] })
      .send(Stepper.E.Typed({ text: "99" }))
      .send(Stepper.E.Release())
      .send(Stepper.E.Typed({ text: "88" }))
      .run();

    expect(multiBare.end).toBeDefined();

    // Wrong step fails both unmatched broken (at step 1) and neverBroke.
    const wrongFault = await faultOf(
      Story.machine(BrokenStepperMachine, {
        id: "verdict/expect-wrong-step",
        props: { value: 5, min: 0, max: 20, step: 1 },
        runRules: [],
      })
        .rules({
          expectBroken: [{ rule: BrokenStepperMachine.rules.TypedStaysIdle, step: 2 }],
        })
        .send(Stepper.E.Typed({ text: "99" }))
        .run(),
    );

    const wrongFailed = wrongFault instanceof StoryFailed ? wrongFault : undefined;
    expect(wrongFailed).toBeDefined();
    expect(wrongFailed?.verdict.neverBroke).toContain(
      BrokenStepperMachine.rules.TypedStaysIdle["~rule"],
    );
    expect(wrongFailed?.verdict.broken.some((b) => b.step === 1)).toBe(true);

    // Two breaks when narrowed to step 1 fail on the extra break at step 3.
    const extraFault = await faultOf(
      Story.machine(BrokenStepperMachine, {
        id: "verdict/expect-extra-break",
        props: { value: 5, min: 0, max: 20, step: 1 },
        runRules: [],
      })
        .rules({
          expectBroken: [{ rule: BrokenStepperMachine.rules.TypedStaysIdle, step: 1 }],
        })
        .send(Stepper.E.Typed({ text: "99" }))
        .send(Stepper.E.Release())
        .send(Stepper.E.Typed({ text: "88" }))
        .run(),
    );

    const extraFailed = extraFault instanceof StoryFailed ? extraFault : undefined;
    expect(extraFailed).toBeDefined();
    expect(extraFailed?.verdict.neverBroke).toEqual([]);
    expect(extraFailed?.verdict.broken.some((b) => b.step === 3)).toBe(true);
  });

  it("isolates throwing rules as RuleThrew without satisfying expectBroken for the throwing rule (Host I21)", async () => {
    const ThrowerMachine = machine(Stepper, ({ S }) => ({
      default: S.IDLE,
    })).rules(() => ({
      invariants: {
        Boom: () => {
          throw new Error("rule exploded");
        },
        Healthy: () => true,
      },
    }));

    const fault = await faultOf(
      Story.machine(ThrowerMachine, {
        id: "verdict/rule-threw",
        runRules: [],
      })
        .rules({ expectBroken: [ThrowerMachine.rules.Boom] })
        .run(),
    );

    const failed = fault instanceof StoryFailed ? fault : undefined;
    expect(failed).toBeDefined();
    expect(
      failed?.verdict.broken.some((b) => b.rule === "RuleThrew" && b.summary.includes("Boom")),
    ).toBe(true);
    expect(failed?.verdict.neverBroke).toContain(ThrowerMachine.rules.Boom["~rule"]);
  });
});

describe("Testing O3, O8 & Host I25, Diagnostics O1: UnusedWireRule, CleanupLeft, storyCompiled and FlowError.evidence", () => {
  it("reports UnusedWireRule in the verdict for unused wire or storage controls (Wrong ending: unused hold never silent)", async () => {
    const { unusedWireStory } =
      await import("../../../fixtures/transfers/pending/deposit-rules.ts");

    const wireFault = await faultOf(unusedWireStory.run());
    const wireFailed = wireFault instanceof StoryFailed ? wireFault : undefined;
    expect(wireFailed).toBeDefined();
    expect(wireFault instanceof StoryScriptFault).toBe(false);
    expect(wireFailed?.verdict.broken.map((b) => b.rule)).toContain("UnusedWireRule");

    const storageFault = await faultOf(
      Story.app(bankSetup, {
        id: "verdict/unused-storage-hold",
        fixtures: [BankFake],
        runRules: [],
      })
        .ensure(account)
        .world(Fake.storage.hold())
        .run(),
    );

    const storageFailed = storageFault instanceof StoryFailed ? storageFault : undefined;
    expect(storageFailed).toBeDefined();
    expect(storageFailed?.verdict.broken.map((b) => b.rule)).toContain("UnusedWireRule");
  });

  it("reports leaked cleanup tasks/resources as CleanupLeft with cause and evidence (Testing O8, Wrong ending)", async () => {
    class LeakSvc extends Context.Service<LeakSvc, { readonly ping: () => Effect.Effect<void> }>()(
      "PendingLeakSvc",
    ) {}

    const leakOp = transaction({
      id: "Leak/op",
      input: { id: Schema.String },
      key: ["id"],
      concurrency: "reject",
      services: [LeakSvc],
      commit: () => Effect.flatMap(LeakSvc.asEffect(), (svc) => svc.ping()),
    });

    const LeakDef = definition({
      id: "Leak/Actor",
      states: ["READY"],
      events: { Start: {} },
      internalEvents: { Done: Flow.uncertain({}) },
      memory: {},
      operations: ({ E }) => ({
        op: leakOp.outcomes({ success: E.Done, failure: {}, unknown: E.Done }),
      }),
    });

    const LeakMachine = machine(LeakDef, ({ S, O }) => ({
      default: S.READY,
      on: { Start: { actions: [O.op.commit(() => ({ id: "1" }))] }, Done: {} },
    }));

    const ref = actorRef(LeakMachine, "l1");
    const setup = runtimeSetup({ app: app({ id: "leak", machines: { m: LeakMachine } }) });

    const hungFixture = Layer.effect(
      LeakSvc,
      Effect.succeed({
        ping: () => Effect.uninterruptible(Deferred.await(Deferred.makeUnsafe<void>())),
      }),
    );

    const fault = await faultOf(
      Story.app(setup, {
        id: "verdict/cleanup-leak",
        fixtures: [hungFixture],
        runRules: [],
      })
        .ensure(ref)
        .send(ref, LeakDef.E.Start({}))
        .disposeRuntime()
        .advance(RuntimeDefaults.disposalBound)
        .run(),
    );

    const failed = fault instanceof StoryFailed ? fault : undefined;
    const cleanup = failed?.verdict.broken.find((b) => b.rule === "CleanupLeft");

    expect(failed).toBeDefined();
    expect(cleanup).toBeDefined();
    expect(cleanup?.evidence.length).toBeGreaterThan(0);
    expect(cleanup?.summary).toMatch(/left|cleanup|task|dispos|aborted/iu);
  });

  it("storyCompiled refuses RulesDiffer when two machines of one id carry different rules, and proves terminals at Story start (Host I25)", async () => {
    const { stepperRules } =
      await import("../../../fixtures/number-input/pending/stepper-rules.ts");
    const { TerminalLeftDepositMachine } =
      await import("../../../fixtures/transfers/pending/deposit-rules.ts");

    const PlainStepper = machine(Stepper, ({ S }) => ({ default: S.IDLE }));
    const AltStepper = machine(Stepper, ({ S }) => ({ default: S.IDLE })).rules(stepperRules);
    const mixedApp = app({
      id: "mixed-rules",
      machines: { a: PlainStepper, b: AltStepper },
    });
    const setup = runtimeSetup({ app: mixedApp });

    const differFault = await faultOf(
      Story.app(setup, {
        id: "verdict/rules-differ",
        fixtures: [],
        runRules: [],
      }).run(),
    );

    const differErr = differFault instanceof FlowError ? differFault : undefined;
    expect(differErr).toBeDefined();
    expect(
      differErr?.diagnostics.some(
        (d) => d.code === "InvalidConfiguration" && d.details.reason === "RulesDiffer",
      ),
    ).toBe(true);

    const terminalFault = await faultOf(
      Story.machine(TerminalLeftDepositMachine, {
        id: "verdict/terminal-left-start",
        input: { depositId: "dep-1" },
        runRules: [],
      })
        .rules({ off: "all" })
        .run(),
    );

    const terminalFailed = terminalFault instanceof StoryFailed ? terminalFault : undefined;
    expect(terminalFailed).toBeDefined();
    expect(terminalFailed?.verdict.broken.some((b) => b.rule === "TerminalLeft")).toBe(true);
  });

  it("populates FlowError.evidence when a Story run rejects at runtime boundary (Diagnostics O1)", async () => {
    const Missing = definition({
      id: "Pending/MissingInput",
      states: ["IDLE"],
      events: {},
      memory: { id: Flow.input(Schema.String) },
    });
    const MissingMachine = machine(Missing, ({ S }) => ({ default: S.IDLE }));
    const setup = runtimeSetup({
      app: app({ id: "missing-ev", machines: { m: MissingMachine } }),
    });

    const fault = await faultOf(
      Story.app(setup, { id: "verdict/flow-err-ev", fixtures: [], runRules: [] })
        .create(MissingMachine, loose({}))
        .run(),
    );

    const flowErr = fault instanceof FlowError ? fault : undefined;
    expect(flowErr).toBeDefined();
    expect(Option.isSome(flowErr?.evidence ?? Option.none())).toBe(true);
  });
});

describe("Testing O6, Host R14, I16, I17: propertyTest runs every seed and rejects PropertyTestFailed", () => {
  it("continues to remaining seeds after seed 1 fails and rejects with PropertyTestFailed carrying typed result.evidence", async () => {
    let calls = 0;
    const rule = {
      rule: "FirstSeedAndSecondSeedFail" as const,
      broken: () => {
        calls += 1;

        return [
          {
            rule: "FirstSeedAndSecondSeedFail" as const,
            step: 0,
            tab: { name: "main", open: 1 },
            at: "test",
            evidence: [],
            summary: `failed on call ${String(calls)}`,
          },
        ];
      },
    };

    const fault = await faultOf(
      propertyTest(transferSamples, {
        profile: "usual",
        properties: [rule],
        seeds: [1, 7],
      }),
    );

    const propFailed = fault instanceof PropertyTestFailed ? fault : undefined;
    expect(propFailed).toBeDefined();
    expect(Array.isArray(propFailed?.result.evidence)).toBe(true);
    // Both seed 1 and seed 7 ran (not halted after seed 1 failed).
    expect(calls).toBeGreaterThanOrEqual(2);
    expect(propFailed?.result.failures.map((f) => f.seed)).toEqual([1, 7]);
  });
});

describe("Host R13: CLI flow story run exit table and flow trace verdict printing", () => {
  it("exits 0 on passed, 1 on broken rules / neverBroke / unfinished, 2 on script fault or rejected run, and trace prints verdict", async () => {
    const root = mkdtempSync(join(tmpdir(), "flow-verdict-cli-"));

    try {
      const testingUrl = new URL("../../../src/host/testing/index.ts", import.meta.url).href;
      const rootUrl = new URL("../../../src/index.ts", import.meta.url).href;
      const looseUrl = new URL("../../../src/test/loose.ts", import.meta.url).href;

      writeFileSync(join(root, "package.json"), '{ "type": "module" }');
      writeFileSync(
        join(root, "app.ts"),
        [
          `import { Effect, Schema } from "effect";`,
          `import { actorRef, app, definition, deny, Flow, machine, runtimeSetup, transaction } from "${rootUrl}";`,
          `export const Item = definition({ id: "VerdictCli/Item", states: ["OPEN", "CLOSED"], events: { Close: {}, Break: {} }, memory: {} });`,
          `export const ItemMachine = machine(Item, ({ S }) => ({ default: S.OPEN, states: { OPEN: { on: { Close: S.CLOSED, Break: S.OPEN } }, CLOSED: {} } })).rules(({ S }) => ({ invariants: { NeverReopened: { in: S.OPEN, check: () => true } }, terminals: [S.CLOSED] }));`,
          `export const BadItem = definition({ id: "VerdictCli/BadItem", states: ["OPEN", "CLOSED"], events: { Break: {} }, memory: {} });`,
          `export const BadItemMachine = machine(BadItem, ({ S }) => ({ default: S.OPEN, states: { OPEN: { on: { Break: S.CLOSED } }, CLOSED: {} } })).rules(() => ({ invariants: { AlwaysOpen: ({ state }) => state === "OPEN" } }));`,
          `const ping = transaction({ id: "VerdictCli/ping", input: { id: Schema.String }, key: ["id"], concurrency: "reject", services: [], commit: () => Effect.succeed({}) });`,
          `export const Looper = definition({ id: "VerdictCli/Looper", states: ["A"], events: { Go: {} }, internalEvents: { Pong: Flow.uncertain({}) }, memory: { n: Flow.initial(Schema.Number, 0) }, operations: ({ E }) => ({ ping: ping.outcomes({ success: E.Pong, failure: {}, unknown: E.Pong }) }) });`,
          `export const LooperMachine = machine(Looper, ({ S, O }) => ({ default: S.A, on: { Go: { actions: [O.ping.commit(() => ({ id: "1" }))] }, Pong: [{ guard: [({ memory }) => memory.n < 10_050 || deny("Stop")], updateMemory: ({ memory }) => ({ n: memory.n + 1 }), actions: [O.ping.commit(() => ({ id: "1" }))] }, {}] } }));`,
          `export const Missing = definition({ id: "VerdictCli/Missing", states: ["IDLE"], events: {}, memory: { id: Flow.input(Schema.String) } });`,
          `export const MissingMachine = machine(Missing, ({ S }) => ({ default: S.IDLE }));`,
          `export const itemRef = actorRef(ItemMachine, "one");`,
          `export const badRef = actorRef(BadItemMachine, "bad");`,
          `export const loopRef = actorRef(LooperMachine, "loop");`,
          `export const cliApp = app({ id: "verdict-cli", machines: { item: ItemMachine, loop: LooperMachine, missing: MissingMachine } });`,
          `export const badCliApp = app({ id: "verdict-cli-bad", machines: { bad: BadItemMachine } });`,
          `export const setup = runtimeSetup({ app: cliApp });`,
          `export const badSetup = runtimeSetup({ app: badCliApp });`,
        ].join("\n"),
      );
      writeFileSync(
        join(root, "verdict.stories.ts"),
        [
          `import { Story } from "${testingUrl}";`,
          `import { loose } from "${looseUrl}";`,
          `import { BadItem, badRef, badSetup, Item, ItemMachine, itemRef, Looper, loopRef, MissingMachine, setup } from "./app.ts";`,
          `export const passStory = Story.app(setup, { id: "cli/pass", fixtures: [], runRules: [] }).ensure(itemRef).send(itemRef, Item.E.Close({}));`,
          `export const failRuleStory = Story.app(badSetup, { id: "cli/fail-rule", fixtures: [], runRules: [] }).ensure(badRef).send(badRef, BadItem.E.Break({}));`,
          `export const failNeverBrokeStory = Story.app(setup, { id: "cli/fail-never-broke", fixtures: [], runRules: [] }).rules({ expectBroken: [ItemMachine.rules.NeverReopened] }).ensure(itemRef);`,
          `export const unfinishedStory = Story.app(setup, { id: "cli/unfinished", fixtures: [], runRules: [] }).ensure(loopRef).send(loopRef, Looper.E.Go({}));`,
          `export const faultStory = Story.app(setup, { id: "cli/fault", fixtures: [], runRules: [] }).ensure(itemRef).disposeRuntime().send(itemRef, Item.E.Close({}));`,
          `export const rejectedStory = Story.app(setup, { id: "cli/rejected", fixtures: [], runRules: [] }).create(MissingMachine, loose({}));`,
        ].join("\n"),
      );
      writeFileSync(
        join(root, "flow.config.ts"),
        [
          `import { defineConfig } from "${testingUrl}";`,
          `import { badCliApp, cliApp } from "./app.ts";`,
          `export default defineConfig({ apps: [{ app: cliApp, stories: ["verdict.stories.ts"] }, { app: badCliApp, stories: ["verdict.stories.ts"] }] });`,
        ].join("\n"),
      );

      const [passRun, failRuleRun, failNeverRun, unfinishedRun, faultRun, rejectedRun, traceFail] =
        await Promise.all([
          cli(["story", "run", "cli/pass", "--project-root", root]),
          cli(["story", "run", "cli/fail-rule", "--project-root", root]),
          cli(["story", "run", "cli/fail-never-broke", "--project-root", root]),
          cli(["story", "run", "cli/unfinished", "--project-root", root]),
          cli(["story", "run", "cli/fault", "--project-root", root]),
          cli(["story", "run", "cli/rejected", "--project-root", root]),
          cli(["trace", "cli/fail-rule", "--project-root", root]),
        ]);

      expect(passRun.code).toBe(0);
      expect(failRuleRun.code).toBe(1);
      expect(failNeverRun.code).toBe(1);
      expect(unfinishedRun.code).toBe(1);
      expect(faultRun.code).toBe(2);
      expect(rejectedRun.code).toBe(2);
      expect(traceFail.stdout + traceFail.stderr).toContain("AlwaysOpen");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
