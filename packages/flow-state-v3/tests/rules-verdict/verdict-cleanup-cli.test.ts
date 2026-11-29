import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Context, Deferred, Effect, Layer, Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import {
  actorRef,
  app,
  definition,
  Flow,
  FlowError,
  machine,
  rules,
  RuntimeDefaults,
  runtimeSetup,
  subroutine,
  trait,
  transaction,
} from "../../src/index.ts";
import {
  Fake,
  forkReloads,
  pairSweep,
  propertyTest,
  PropertyTestFailed,
  samplesOf,
  Step,
  Story,
  StoryFailed,
  StoryScriptFault,
} from "../../src/host/testing/index.ts";
import { Evidence } from "../../src/host/internals.ts";
import { account, bankSetup } from "../../fixtures/transfers/app.ts";
import { BankFake } from "../../fixtures/transfers/server/layer.ts";
import {
  ChequeDeposit,
  depositSetup,
  Deposits,
  DepositsFake,
  rentCheque,
} from "../../fixtures/transfers/machines/deposit.ts";
import { samples as transferSamples } from "../../fixtures/transfers/stories/samples.ts";
import { Stepper } from "../../fixtures/number-input/machines/stepper.ts";
import { runRules } from "../../fixtures/rules.ts";
import { cli } from "../cli/run.ts";
import { loose } from "../../src/test/loose.ts";

const faultOf = <A>(run: Promise<A>) =>
  run.then(
    () => undefined,
    (fault: Error) => fault,
  );

const stepperRuleBuild = rules(Stepper, ({ S, E, turn }) => ({
  invariants: {
    HoldDirectionIsUnit: {
      in: S.HOLD_REPEAT,
      check: ({ memory }) => Math.abs(memory.held.direction) === 1,
    },
  },
  turns: {
    TypedStaysIdle: turn({
      on: E.Typed,
      check: ({ after }) => after.state === "IDLE",
    }),
  },
}));

const makeBrokenStepper = () =>
  machine(Stepper, ({ S, emits }) => ({
    default: S.IDLE,
    states: {
      IDLE: {
        on: {
          Typed: {
            target: S.HOLD_DELAY,
            updateMemory: () => ({ held: { direction: 1, size: "step" } }),
            emit: [emits.Change.from(() => ({ by: 1 }))],
          },
          Press: {
            target: S.HOLD_REPEAT,
            updateMemory: () => ({ held: { direction: 1, size: "step" } }),
          },
        },
      },
      HOLD_DELAY: { on: { Release: S.IDLE } },
      HOLD_REPEAT: { on: { Release: S.IDLE } },
      HOLD_STOPPED: {},
      WHEELING: {},
    },
  })).rules(stepperRuleBuild);

describe("Testing O3, O8 & Host I25, Diagnostics O1: UnusedWireRule, CleanupLeft, storyCompiled and FlowError.evidence", () => {
  it("reports UnusedWireRule in the verdict for unused wire or storage controls (Wrong ending: unused hold never silent)", async () => {
    const unusedWireStory = Story.app(depositSetup, {
      id: "verdict/unused-wire-hold",
      fixtures: [DepositsFake],
      runRules,
    })
      .ensure(rentCheque)
      .world(Deposits.part.hold());

    const wireFault = await faultOf(unusedWireStory.run());
    const wireFailed = wireFault instanceof StoryFailed ? wireFault : undefined;
    expect(wireFailed).toBeDefined();
    expect(wireFault instanceof StoryScriptFault).toBe(false);
    expect(wireFailed?.verdict.broken.map((b) => b.rule)).toContain("UnusedWireRule");

    const storageFault = await faultOf(
      Story.app(bankSetup, {
        id: "verdict/unused-storage-hold",
        fixtures: [BankFake],
        runRules,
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
      "VerdictLeakSvc",
    ) {}

    const leakOp = transaction({
      id: "Leak/op",
      input: { id: Schema.String },
      key: ["id"],
      concurrency: "reject",
      services: [LeakSvc],
      commit: () => LeakSvc.use((svc) => svc.ping()),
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

    const setup = runtimeSetup({
      app: app({ id: "leak", machines: { m: LeakMachine } }),
      services: Layer.succeed(LeakSvc, { ping: () => Effect.void }),
    });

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
        runRules,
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
    expect(/left|cleanup|task|dispos|aborted/iu.test(cleanup?.summary ?? "")).toBe(true);

    // Failing cleanup finalizer names its failure cause in CleanupLeft.
    const failingCleanupFixture = Layer.effect(
      LeakSvc,
      Effect.succeed({
        ping: () =>
          Effect.onExit(Deferred.await(Deferred.makeUnsafe<void>()), () =>
            Effect.die(new Error("cleanup-cause-boom")),
          ),
      }),
    );

    const causeFault = await faultOf(
      Story.app(setup, {
        id: "verdict/cleanup-cause",
        fixtures: [failingCleanupFixture],
        runRules,
      })
        .ensure(ref)
        .send(ref, LeakDef.E.Start({}))
        .disposeRuntime()
        .advance(RuntimeDefaults.disposalBound)
        .run(),
    );

    const causeFailed = causeFault instanceof StoryFailed ? causeFault : undefined;
    const cleanupCause = causeFailed?.verdict.broken.find((b) => b.rule === "CleanupLeft");
    expect(cleanupCause).toBeDefined();
    expect(cleanupCause?.evidence.length).toBeGreaterThan(0);
    expect(/cleanup-cause-boom|died|failed|cause/iu.test(cleanupCause?.summary ?? "")).toBe(true);
  });

  it("storyCompiled refuses RulesDiffer across bare/ruled, two differing builds, Story.machine fragments, forkReloads, pairSweep and proves terminals at start (Host I25)", async () => {
    const PlainFrag = trait({ id: "VerdictApp/Shared", hostEvents: {}, memory: {} }, () => ({}));

    const RuledFragA = trait(
      { id: "VerdictApp/Shared", hostEvents: {}, memory: {} },
      () => ({}),
    ).rules(() => ({ invariants: { RuleA: () => true } }));

    const RuledFragB = trait(
      { id: "VerdictApp/Shared", hostEvents: {}, memory: {} },
      () => ({}),
    ).rules(() => ({ invariants: { RuleB: () => true } }));

    const HostBareDef = definition({
      id: "VerdictApp/HostBare",
      states: ["A"],
      events: {},
      traits: { slot: PlainFrag },
    });

    const HostRuledADef = definition({
      id: "VerdictApp/HostRuledA",
      states: ["A"],
      events: {},
      traits: { slot: RuledFragA },
    });

    const HostRuledBDef = definition({
      id: "VerdictApp/HostRuledB",
      states: ["A"],
      events: {},
      traits: { slot: RuledFragB },
    });

    const HostBare = machine(HostBareDef, ({ S }) => ({ default: S.A }));
    const HostRuledA = machine(HostRuledADef, ({ S }) => ({ default: S.A }));
    const HostRuledB = machine(HostRuledBDef, ({ S }) => ({ default: S.A }));

    const bareVsRuledErr = await faultOf(
      Story.app(
        runtimeSetup({
          app: app({ id: "mixed-bare-ruled", machines: { a: HostBare, b: HostRuledA } }),
        }),
        { id: "verdict/rules-differ-bare", fixtures: [], runRules },
      ).run(),
    );

    expect(
      bareVsRuledErr instanceof FlowError &&
        bareVsRuledErr.diagnostics.some(
          (d) => d.code === "InvalidConfiguration" && d.details.reason === "RulesDiffer",
        ),
    ).toBe(true);

    // Two distinct rule builds of the same definition id.
    const twoBuildsErr = await faultOf(
      Story.app(
        runtimeSetup({
          app: app({ id: "mixed-two-builds", machines: { a: HostRuledA, b: HostRuledB } }),
        }),
        { id: "verdict/rules-differ-two-builds", fixtures: [], runRules },
      ).run(),
    );

    expect(
      twoBuildsErr instanceof FlowError &&
        twoBuildsErr.diagnostics.some(
          (d) => d.code === "InvalidConfiguration" && d.details.reason === "RulesDiffer",
        ),
    ).toBe(true);

    // B4: two distinct machines placing reused parents with identical parent IDs still check RulesDiffer inside nested slots.
    const ChildPlain = trait({ id: "NestedDiff/Child", hostEvents: {}, memory: {} }, () => ({}));

    const ChildRuled = trait(
      { id: "NestedDiff/Child", hostEvents: {}, memory: {} },
      () => ({}),
    ).rules(() => ({ invariants: { Ok: () => true } }));

    const MidPlain = subroutine(
      {
        id: "NestedDiff/Mid",
        states: ["A"],
        default: "A",
        hostEvents: {},
        traits: { child: ChildPlain },
      },
      () => ({ states: { A: {} } }),
    );

    const MidRuledChild = subroutine(
      {
        id: "NestedDiff/Mid",
        states: ["A"],
        default: "A",
        hostEvents: {},
        traits: { child: ChildRuled },
      },
      () => ({ states: { A: {} } }),
    );

    const WrapPlain = machine(
      definition({ id: "NestedDiff/WrapA", states: [{ MID: MidPlain }], events: {} }),
      ({ S }) => ({ default: S.MID }),
    );

    const WrapRuled = machine(
      definition({ id: "NestedDiff/WrapB", states: [{ MID: MidRuledChild }], events: {} }),
      ({ S }) => ({ default: S.MID }),
    );

    const nestedDiffErr = await faultOf(
      Story.app(
        runtimeSetup({
          app: app({ id: "nested-reused-diff", machines: { a: WrapPlain, b: WrapRuled } }),
        }),
        { id: "verdict/rules-differ-nested-reused", fixtures: [], runRules },
      ).run(),
    );

    expect(
      nestedDiffErr instanceof FlowError &&
        nestedDiffErr.diagnostics.some(
          (d) => d.code === "InvalidConfiguration" && d.details.reason === "RulesDiffer",
        ),
    ).toBe(true);

    // Story.machine with two fragments of one id carrying different rules, plus forkReloads & pairSweep routes.
    const FragA = trait({ id: "VerdictFrag/Shared", hostEvents: {}, memory: {} }, () => ({})).rules(
      () => ({ invariants: { RuleA: () => true } }),
    );

    const FragB = trait({ id: "VerdictFrag/Shared", hostEvents: {}, memory: {} }, () => ({})).rules(
      () => ({ invariants: { RuleB: () => true } }),
    );

    const HostDiff = definition({
      id: "VerdictFrag/HostDiff",
      states: ["A"],
      events: { Step: {} },
      traits: { first: FragA, second: FragB },
    });

    const HostDiffMachine = machine(HostDiff, ({ S }) => ({ default: S.A }));

    const diffStory = Story.machine(HostDiffMachine, {
      id: "verdict/frag-differ-machine",
      runRules,
    }).send(HostDiff.E.Step({}));

    const machineErr = await faultOf(diffStory.run());
    expect(
      machineErr instanceof FlowError &&
        machineErr.diagnostics.some(
          (d) => d.code === "InvalidConfiguration" && d.details.reason === "RulesDiffer",
        ),
    ).toBe(true);

    const reloadDifferErr = await faultOf(
      Effect.runPromise(
        forkReloads(diffStory, (pos, fork) =>
          fork(Step.reload({ reattach: true, inflight: "abort" }), diffStory.steps.slice(pos)),
        ),
      ),
    );

    expect(reloadDifferErr instanceof FlowError).toBe(true);

    const SweepDefA = definition({
      id: "VerdictDiff/HostA",
      states: ["IDLE"],
      events: { Go: {} },
      traits: { shared: FragA },
    });

    const SweepDefB = definition({
      id: "VerdictDiff/HostB",
      states: ["IDLE"],
      events: { Go: {} },
      traits: { shared: FragB },
    });

    const SweepA = machine(SweepDefA, ({ S }) => ({ default: S.IDLE }));
    const SweepB = machine(SweepDefB, ({ S }) => ({ default: S.IDLE }));

    const diffSweepSetup = runtimeSetup({
      app: app({ id: "diff-sweep", machines: { a: SweepA, b: SweepB } }),
    });

    const refA = actorRef(SweepA, "da");

    const differSamples = samplesOf({
      id: "verdict/diff-sweep",
      story: Story.app(diffSweepSetup, { id: "verdict/diff-sweep", fixtures: [], runRules }).ensure(
        refA,
      ),
      names: { setup: "diffSweepSetup", fixtures: [] },
      actors: { refA },
      servers: {},
      failures: [],
      landedFailures: [],
      controls: [],
      values: {},
      steps: (s) => s.send(refA, SweepDefA.E.Go({})),
    });

    const sweepErr = await faultOf(
      Promise.resolve().then(() =>
        pairSweep(differSamples, {
          properties: [],
          seeds: [1],
          stopAt: ["Acknowledging"],
        }),
      ),
    );

    expect(sweepErr instanceof FlowError).toBe(true);

    // Planted TerminalLeft proved at Story start even with off: "all".
    const TerminalLeftDepositMachine = machine(ChequeDeposit, ({ S }) => ({
      default: S.READY,
      on: { Abort: S.READY },
      states: { READY: { on: { Deposited: S.DONE } }, SENDING: {}, DONE: {} },
    })).rules(({ S }) => ({
      terminals: [S.DONE],
    }));

    const terminalFault = await faultOf(
      Story.machine(TerminalLeftDepositMachine, {
        id: "verdict/terminal-left-start",
        input: { depositId: "dep-1" },
        fixtures: [DepositsFake],
        runRules,
      })
        .rules({ off: "all" })
        .run(),
    );

    const terminalFailed = terminalFault instanceof StoryFailed ? terminalFault : undefined;
    expect(terminalFailed).toBeDefined();
    expect(terminalFailed?.verdict.broken.some((b) => b.rule === "TerminalLeft")).toBe(true);
  });

  it("populates FlowError.evidence with prior run evidence when rejecting mid-run at runtime boundary (Diagnostics O1)", async () => {
    const Ok = definition({
      id: "Verdict/PriorOk",
      states: ["IDLE"],
      events: { Ping: {} },
      memory: { count: Flow.initial(Schema.Number, 0) },
    });

    const OkMachine = machine(Ok, ({ S }) => ({
      default: S.IDLE,
      on: { Ping: { updateMemory: ({ memory }) => ({ count: memory.count + 1 }) } },
    }));

    const Missing = definition({
      id: "Verdict/MissingInput",
      states: ["IDLE"],
      events: {},
      memory: { id: Flow.input(Schema.String) },
    });

    const MissingMachine = machine(Missing, ({ S }) => ({ default: S.IDLE }));
    const okRef = actorRef(OkMachine, "ok-1");

    const setup = runtimeSetup({
      app: app({ id: "missing-ev", machines: { ok: OkMachine, m: MissingMachine } }),
    });

    const fault = await faultOf(
      Story.app(setup, { id: "verdict/flow-err-ev", fixtures: [], runRules })
        .ensure(okRef)
        .send(okRef, Ok.E.Ping({}))
        .create(MissingMachine, loose({}))
        .run(),
    );

    const flowErr = fault instanceof FlowError ? fault : undefined;
    expect(flowErr).toBeDefined();
    expect(Option.isSome(flowErr?.evidence ?? Option.none())).toBe(true);
    const recorded = Option.getOrElse(flowErr?.evidence ?? Option.none(), () => []);
    expect(recorded.some(Evidence.$is("Turn"))).toBe(true);
    expect(recorded.some(Evidence.$is("Published"))).toBe(true);
  });
});

describe("Testing O6, Host R14, I16, I17: propertyTest runs every seed, replays printed failure, and rejects Inconclusive", () => {
  it("continues across all failing seeds, replays shrunk printed Story to break the same primary rule (Host I17), and rejects Inconclusive", async () => {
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
    expect(calls).toBeGreaterThanOrEqual(2);
    expect(propFailed?.result.failures.map((f) => f.seed)).toEqual([1, 7]);

    // Host I17: printed failing Story re-run with no generator breaks the same primary rule.
    const ReplayDef = definition({
      id: "VerdictReplay/Item",
      states: ["IDLE", "BAD"],
      events: { Tip: {} },
    });

    const ReplayMachine = machine(ReplayDef, ({ S }) => ({
      default: S.IDLE,
      states: { IDLE: { on: { Tip: S.BAD } }, BAD: {} },
    })).rules(({ E, turn }) => ({
      turns: {
        TipStaysIdle: turn({ on: E.Tip, check: ({ after }) => after.state === "IDLE" }),
      },
    }));

    const brokenSetup = runtimeSetup({
      app: app({ id: "broken-replay", machines: { replay: ReplayMachine } }),
    });

    const replayRef = actorRef(ReplayMachine, "r1");

    const badSamples = samplesOf({
      id: "verdict/broken-replay",
      story: Story.app(brokenSetup, {
        id: "verdict/broken-replay",
        fixtures: [],
        runRules,
      }).ensure(replayRef),
      names: { setup: "brokenSetup", fixtures: [] },
      actors: { replayRef },
      servers: {},
      failures: [],
      landedFailures: [],
      controls: [],
      values: {},
      steps: (s) => s.send(replayRef, ReplayDef.E.Tip({})),
    });

    const replayFault = await faultOf(
      propertyTest(badSamples, { profile: "usual", properties: [], seeds: [1] }),
    );

    const replayFailed = replayFault instanceof PropertyTestFailed ? replayFault : undefined;
    expect(replayFailed).toBeDefined();
    const printedStory = replayFailed?.result.failures[0]?.story ?? "";
    expect(printedStory.length).toBeGreaterThan(0);

    const scope = { Story, Fake, brokenSetup, replayRef, ReplayDef, runRules };
    void makeBrokenStepper;

    // RETURN_TYPE: evaluated code has no type of its own; the text is a printed Story.
    const pasted = (text: string): Story<string> =>
      // oxlint-disable-next-line typescript/no-implied-eval, no-new-func, typescript/no-unsafe-call, typescript/no-unsafe-return -- Host I17: replays printed Story text as code
      new Function(...Object.keys(scope), `return ${text}`)(...Object.values(scope));

    const directFault = await faultOf(pasted(printedStory).run());
    const directFailed = directFault instanceof StoryFailed ? directFault : undefined;
    expect(directFailed?.verdict.broken[0]?.rule).toBe(replayFailed?.result.failures[0]?.rule);

    // Plan Testing.O6: pending work past the horizon yields Inconclusive PropertyTestFailed.
    const hangOp = transaction({
      id: "VerdictHang/hang",
      input: { id: Schema.String },
      key: ["id"],
      concurrency: "reject",
      services: [],
      commit: () => Effect.never,
    });

    const HangDef = definition({
      id: "VerdictHang/Actor",
      states: ["IDLE"],
      events: { Start: {} },
      internalEvents: { Done: Flow.uncertain({}) },
      operations: ({ E }) => ({
        hang: hangOp.outcomes({ success: E.Done, failure: {}, unknown: E.Done }),
      }),
    });

    const HangMachine = machine(HangDef, ({ S, O }) => ({
      default: S.IDLE,
      on: { Start: { actions: [O.hang.commit(() => ({ id: "1" }))] }, Done: {} },
    }));

    const hangRef = actorRef(HangMachine, "h1");

    const hangSetup = runtimeSetup({
      app: app({ id: "hang-prop", machines: { h: HangMachine } }),
    });

    const hangSamples = samplesOf({
      id: "verdict/inconclusive",
      story: Story.app(hangSetup, { id: "verdict/inconclusive", fixtures: [], runRules }).ensure(
        hangRef,
      ),
      names: { setup: "hangSetup", fixtures: [] },
      actors: { hangRef },
      servers: {},
      failures: [],
      landedFailures: [],
      controls: [],
      values: {},
      steps: (s) => s.send(hangRef, HangDef.E.Start({})),
    });

    const incFault = await faultOf(
      propertyTest(hangSamples, { profile: "usual", properties: [], seeds: [3] }),
    );

    const incFailed = incFault instanceof PropertyTestFailed ? incFault : undefined;
    expect(incFailed).toBeDefined();
    expect(Array.isArray(incFailed?.result.evidence)).toBe(true);
    expect(incFailed?.result.failures[0]?.rule).toBe("inconclusive");
  });
});

describe("Host R13: CLI flow story run exit table, JSON status, and flow trace verdict printing", () => {
  it("exits 0 on passed, 1 on broken rules / neverBroke / unfinished, 2 on script fault or rejected run, prints JSON statuses, and trace prints verdict", async () => {
    const root = mkdtempSync(join(tmpdir(), "flow-verdict-cli-"));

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
          `export const BadItem = definition({ id: "VerdictCli/BadItem", states: ["OPEN", "CLOSED"], events: { Break: {} }, memory: {} });`,
          `export const BadItemMachine = machine(BadItem, ({ S }) => ({ default: S.OPEN, states: { OPEN: { on: { Break: S.CLOSED } }, CLOSED: {} } })).rules(() => ({ invariants: { AlwaysOpen: ({ state }) => state === "OPEN" } }));`,
          `const ping = transaction({ id: "VerdictCli/ping", input: { id: Schema.String }, key: ["id"], concurrency: "reject", services: [], commit: () => Effect.succeed({}) });`,
          `export const Looper = definition({ id: "VerdictCli/Looper", states: ["A"], events: { Go: {} }, internalEvents: { Pong: Flow.uncertain({}) }, memory: { n: Flow.initial(Schema.Number, 0) }, operations: ({ E }) => ({ ping: ping.outcomes({ success: E.Pong, failure: {}, unknown: E.Pong }) }) });`,
          `export const LooperMachine = machine(Looper, ({ S, O }) => ({ default: S.A, on: { Go: { actions: [O.ping.commit(() => ({ id: "1" }))] }, Pong: [{ guard: [({ memory }) => memory.n < 10_050 || deny("Stop")], updateMemory: ({ memory }) => ({ n: memory.n + 1 }), actions: [O.ping.commit(() => ({ id: "1" }))] }, { actions: [O.ping.cancel] }] } }));`,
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
        join(root, "pass-suite.stories.ts"),
        [
          `import { Story } from "${testingUrl}";`,
          `import { loose } from "${looseUrl}";`,
          `import { runRules } from "${rulesUrl}";`,
          `import { Item, ItemMachine, itemRef, Looper, loopRef, MissingMachine, setup } from "./app.ts";`,
          `export const passStory = Story.app(setup, { id: "cli/pass", fixtures: [], runRules }).ensure(itemRef).send(itemRef, Item.E.Close({}));`,
          `export const failNeverBrokeStory = Story.app(setup, { id: "cli/fail-never-broke", fixtures: [], runRules }).rules({ expectBroken: [ItemMachine.rules.NeverReopened] }).ensure(itemRef);`,
          `export const unfinishedStory = Story.app(setup, { id: "cli/unfinished", fixtures: [], runRules }).ensure(loopRef).send(loopRef, Looper.E.Go({}));`,
          `export const faultStory = Story.app(setup, { id: "cli/fault", fixtures: [], runRules }).ensure(itemRef).disposeRuntime().send(itemRef, Item.E.Close({}));`,
          `export const rejectedStory = Story.app(setup, { id: "cli/rejected", fixtures: [], runRules }).create(MissingMachine, loose({}));`,
        ].join("\n"),
      );
      writeFileSync(
        join(root, "bad-suite.stories.ts"),
        [
          `import { Story } from "${testingUrl}";`,
          `import { runRules } from "${rulesUrl}";`,
          `import { BadItem, badRef, badSetup } from "./app.ts";`,
          `export const failRuleStory = Story.app(badSetup, { id: "cli/fail-rule", fixtures: [], runRules }).ensure(badRef).send(badRef, BadItem.E.Break({}));`,
        ].join("\n"),
      );
      writeFileSync(
        join(root, "flow.config.ts"),
        [
          `import { defineConfig } from "${testingUrl}";`,
          `import { badCliApp, cliApp } from "./app.ts";`,
          `export default defineConfig({ apps: [{ app: cliApp, stories: ["pass-suite.stories.ts"] }, { app: badCliApp, stories: ["bad-suite.stories.ts"] }] });`,
        ].join("\n"),
      );

      const [
        passRun,
        failRuleRun,
        failNeverRun,
        unfinishedRun,
        faultRun,
        rejectedRun,
        traceFail,
        tracePassJson,
        passJson,
        failRuleJson,
        unfinishedJson,
        faultJson,
        checkJson,
      ] = await Promise.all([
        cli(["story", "run", "cli/pass", "--project-root", root]),
        cli(["story", "run", "cli/fail-rule", "--project-root", root]),
        cli(["story", "run", "cli/fail-never-broke", "--project-root", root]),
        cli(["story", "run", "cli/unfinished", "--project-root", root]),
        cli(["story", "run", "cli/fault", "--project-root", root]),
        cli(["story", "run", "cli/rejected", "--project-root", root]),
        cli(["trace", "cli/fail-rule", "--project-root", root]),
        cli(["trace", "cli/pass", "--format", "json", "--project-root", root]),
        cli(["story", "run", "cli/pass", "--format", "json", "--project-root", root]),
        cli(["story", "run", "cli/fail-rule", "--format", "json", "--project-root", root]),
        cli(["story", "run", "cli/unfinished", "--format", "json", "--project-root", root]),
        cli(["story", "run", "cli/fault", "--format", "json", "--project-root", root]),
        cli(["check", "--format", "json", "--project-root", root]),
      ]);

      expect(passRun.code).toBe(0);
      expect(failRuleRun.code).toBe(1);
      expect(failNeverRun.code).toBe(1);
      expect(unfinishedRun.code).toBe(1);
      expect(faultRun.code).toBe(2);
      expect(rejectedRun.code).toBe(2);
      expect(traceFail.code).toBe(1);
      expect(traceFail.stdout).toContain("AlwaysOpen");
      expect(traceFail.stdout).toContain("Break");

      const decodeTracePass = Schema.decodeUnknownSync(
        Schema.fromJsonString(
          Schema.Struct({
            status: Schema.String,
            data: Schema.Struct({
              events: Schema.Array(Schema.Struct({ kind: Schema.String })),
            }),
          }),
        ),
      );

      const decodeCliStatus = Schema.decodeUnknownSync(
        Schema.fromJsonString(Schema.Struct({ status: Schema.String })),
      );

      const decodeCheckSummary = Schema.decodeUnknownSync(
        Schema.fromJsonString(
          Schema.Struct({
            status: Schema.String,
            data: Schema.Struct({ summary: Schema.Struct({ errors: Schema.Number }) }),
          }),
        ),
      );

      expect(tracePassJson.code).toBe(0);
      expect(decodeTracePass(tracePassJson.stdout).data.events.length).toBeGreaterThan(0);
      expect(passJson.code).toBe(0);
      expect(decodeCliStatus(passJson.stdout).status).toBe("completed");
      expect(failRuleJson.code).toBe(1);
      expect(decodeCliStatus(failRuleJson.stdout).status).toBe("failed");
      expect(unfinishedJson.code).toBe(1);
      expect(decodeCliStatus(unfinishedJson.stdout).status).toBe("incomplete");
      expect(faultJson.code).toBe(2);
      expect(decodeCliStatus(faultJson.stdout.trim() || faultJson.stderr.trim()).status).toBe(
        "failed",
      );
      expect(checkJson.code).toBe(0);
      expect(decodeCheckSummary(checkJson.stdout).data.summary.errors).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
