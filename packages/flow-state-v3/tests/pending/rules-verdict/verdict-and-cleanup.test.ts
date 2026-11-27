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
  rules,
  RuntimeDefaults,
  runtimeSetup,
  trait,
  transaction,
} from "../../../src/index.ts";
import {
  Fake,
  forkReloads,
  pairSweep,
  propertyTest,
  PropertyTestFailed,
  samplesOf,
  Story,
  StoryFailed,
  StoryScriptFault,
  verdictOf,
} from "../../../src/host/testing/index.ts";
import * as testing from "../../../src/host/testing/index.ts";
import { account, bankSetup } from "../../../fixtures/transfers/app.ts";
import { Bank } from "../../../fixtures/transfers/server/bank.ts";
import { BankFake } from "../../../fixtures/transfers/server/layer.ts";
import { ChequeDepositMachine } from "../../../fixtures/transfers/machines/deposit.ts";
import { samples as transferSamples } from "../../../fixtures/transfers/stories/samples.ts";
import { Stepper, StepperMachine } from "../../../fixtures/number-input/machines/stepper.ts";
import { CardForm } from "../../../fixtures/shop/machines/card-form.ts";
import { ShopFake } from "../../../fixtures/services/shop/server/layer.ts";
import { ShopLive } from "../../../fixtures/services/shop/adapters/shop.ts";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { runRules } from "../../../fixtures/rules.ts";
import { cli } from "../../cli/run.ts";
import { loose } from "../../../src/test/loose.ts";

const faultOf = <A>(run: Promise<A>) =>
  run.then(
    () => undefined,
    (fault: Error) => fault,
  );

// Planted faulty Stepper for verdict tests: Typed enters HOLD_DELAY instead of staying IDLE.
const makeBrokenStepper = async () => {
  const { stepperRules } = await import("../../../fixtures/number-input/pending/stepper-rules.ts");

  return machine(Stepper, ({ S, emits }) => ({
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
  })).rules(stepperRules);
};

describe("Host R8, R9, I13, I15, I23: verdictOf, StoryFailed and StoryScriptFault", () => {
  it("resolves run() only when passed and rejects StoryFailed { verdict, run } with partial trace on break", async () => {
    const BrokenStepper = await makeBrokenStepper();

    const story = Story.machine(BrokenStepper, {
      id: "verdict/broken-run",
      props: { value: 5, min: 0, max: 20, step: 1 },
      runRules,
    })
      .send(Stepper.E.Typed({ text: "99" }))
      .checkpoint("after-type");

    const fault = await faultOf(story.run());
    const failed = fault instanceof StoryFailed ? fault : undefined;

    expect(failed).toBeDefined();
    expect(failed?.verdict.broken[0]?.rule).toBe(BrokenStepper.rules.TypedStaysIdle["~rule"]);
    expect(failed?.verdict.broken[0]?.step).toBe(1);
    expect(failed?.run.trace.events.length).toBeGreaterThan(0);
  });

  it("folds Turns and Settle limits into StoryFailed with verdict.unfinished and deletes StoryTurnLimit (Host R9, Stories R6)", async () => {
    expect("StoryTurnLimit" in testing).toBe(false);

    const ping = transaction({
      id: "VerdictPing/ping",
      input: { id: Schema.String },
      key: ["id"],
      concurrency: "reject",
      services: [],
      commit: () => Effect.succeed({}),
    });

    const Looper = definition({
      id: "VerdictPing/Looper",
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
      id: "VerdictSpin/spin",
      input: { id: Schema.String },
      key: ["id"],
      concurrency: "reject",
      services: [],
      commit: () => Effect.forever(Effect.yieldNow),
    });

    const Spinner = definition({
      id: "VerdictSpin/Spinner",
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
        { id: "verdict/turn-limit", fixtures: [], runRules },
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
        { id: "verdict/settle-limit", fixtures: [], runRules },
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
      runRules,
    })
      .ensure(account)
      .world(Bank.transfer.release());

    const fault = await faultOf(emptyHold.run());
    const scriptFault = fault instanceof StoryScriptFault ? fault : undefined;

    expect(scriptFault).toBeDefined();
    expect(scriptFault?.problem).toContain("nothing held");
  });

  it("verdictOf is pure over the finished run and keeps failing when a break is added (Host I13, I15)", async () => {
    const { stepperRules } =
      await import("../../../fixtures/number-input/pending/stepper-rules.ts");
    const RuledStepper = StepperMachine.rules(stepperRules);

    const okRun = await Story.machine(RuledStepper, {
      id: "verdict/pure-ok",
      props: { value: 5, min: 0, max: 20, step: 1 },
      runRules,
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

    // Re-judging a ruled StoryRun (which passed via expectBroken) detects its broken machine rule cleanly.
    const BrokenStepper = await makeBrokenStepper();
    const expectedRun = await Story.machine(BrokenStepper, {
      id: "verdict/pure-ruled-broken",
      props: { value: 5, min: 0, max: 20, step: 1 },
      runRules,
    })
      .rules({ expectBroken: [{ rule: BrokenStepper.rules.TypedStaysIdle, step: 1 }] })
      .send(Stepper.E.Typed({ text: "99" }))
      .run();

    const unswitchedRuledVerdict = verdictOf(expectedRun, [], { expectBroken: [], off: [] });
    expect(unswitchedRuledVerdict.broken.map((b) => b.rule)).toContain(
      BrokenStepper.rules.TypedStaysIdle["~rule"],
    );
  });
});

describe("Host R11, I14, I21: expectBroken matching and RuleThrew isolation", () => {
  it("matches narrowed expectBroken with rule/step/actor/where, fails on wrong step or extra unmatched break, and passes bare token across multiple breaks", async () => {
    const BrokenStepper = await makeBrokenStepper();

    // Narrowed by step and where predicate passes cleanly.
    const matched = await Story.machine(BrokenStepper, {
      id: "verdict/expect-match",
      props: { value: 5, min: 0, max: 20, step: 1 },
      runRules,
    })
      .rules({
        expectBroken: [
          {
            rule: BrokenStepper.rules.TypedStaysIdle,
            step: 1,
            where: (b) => b.rule === BrokenStepper.rules.TypedStaysIdle["~rule"],
          },
        ],
      })
      .send(Stepper.E.Typed({ text: "99" }))
      .run();

    expect(matched.end).toBeDefined();

    // Narrowed by actor + step + where on a placed fragment inside an app Story.
    const BrokenCard = CardForm.rules(({ E, turn }) => ({
      turns: {
        SubmitNeedsPaid: turn({
          on: E.Submit,
          check: ({ after }) => after.memory.outcome === "paid",
        }),
      },
    }));
    const CardHost = definition({
      id: "VerdictCard/Host",
      states: ["IDLE"],
      events: { PayNow: { intentId: Schema.String, paymentMethodId: Schema.String } },
      traits: { card: BrokenCard },
    });
    const CardHostMachine = machine(CardHost, ({ S, E }) => ({
      default: S.IDLE,
      on: {
        PayNow: {
          raise: [
            E.card.Submit.from(({ event }) => ({
              intentId: event.intentId,
              paymentMethodId: event.paymentMethodId,
            })),
          ],
        },
      },
    }));
    const cardRef = actorRef(CardHostMachine, "c1");
    const cardSetup = runtimeSetup({
      app: app({ id: "verdict-card-host", machines: { cardHost: CardHostMachine } }),
      services: Layer.mergeAll(ShopLive("https://shop.example"), layerIndexedDb()),
    });

    const actorMatched = await Story.app(cardSetup, {
      id: "verdict/expect-actor",
      fixtures: [ShopFake],
      runRules,
    })
      .rules({
        expectBroken: [
          {
            rule: BrokenCard.rules.SubmitNeedsPaid,
            step: 1,
            actor: cardRef,
            where: (b) => b.at.includes("VerdictCard/Host/card"),
          },
        ],
      })
      .ensure(cardRef)
      .send(cardRef, CardHost.E.PayNow({ intentId: "pi_2", paymentMethodId: "pm_1" }))
      .run();

    expect(actorMatched.end).toBeDefined();

    // Wrong actor or false where predicate fails both neverBroke and unmatched broken.
    const otherCardRef = actorRef(CardHostMachine, "c2");
    const wrongActorFault = await faultOf(
      Story.app(cardSetup, {
        id: "verdict/expect-wrong-actor",
        fixtures: [ShopFake],
        runRules,
      })
        .rules({
          expectBroken: [{ rule: BrokenCard.rules.SubmitNeedsPaid, actor: otherCardRef }],
        })
        .ensure(cardRef)
        .send(cardRef, CardHost.E.PayNow({ intentId: "pi_3", paymentMethodId: "pm_1" }))
        .run(),
    );
    const wrongActorFailed = wrongActorFault instanceof StoryFailed ? wrongActorFault : undefined;
    expect(wrongActorFailed?.verdict.neverBroke).toContain(
      BrokenCard.rules.SubmitNeedsPaid["~rule"],
    );
    expect(wrongActorFailed?.verdict.broken).toHaveLength(1);

    const wrongWhereFault = await faultOf(
      Story.app(cardSetup, {
        id: "verdict/expect-wrong-where",
        fixtures: [ShopFake],
        runRules,
      })
        .rules({
          expectBroken: [{ rule: BrokenCard.rules.SubmitNeedsPaid, where: () => false }],
        })
        .ensure(cardRef)
        .send(cardRef, CardHost.E.PayNow({ intentId: "pi_4", paymentMethodId: "pm_1" }))
        .run(),
    );
    const wrongWhereFailed = wrongWhereFault instanceof StoryFailed ? wrongWhereFault : undefined;
    expect(wrongWhereFailed?.verdict.neverBroke).toContain(
      BrokenCard.rules.SubmitNeedsPaid["~rule"],
    );
    expect(wrongWhereFailed?.verdict.broken).toHaveLength(1);

    // Bare rule token matches multiple breaks of that rule (Host R11).
    const multiBare = await Story.machine(BrokenStepper, {
      id: "verdict/expect-bare-multi",
      props: { value: 5, min: 0, max: 20, step: 1 },
      runRules,
    })
      .rules({ expectBroken: [BrokenStepper.rules.TypedStaysIdle] })
      .send(Stepper.E.Typed({ text: "99" }))
      .send(Stepper.E.Release())
      .send(Stepper.E.Typed({ text: "88" }))
      .run();

    expect(multiBare.end).toBeDefined();

    // Wrong step fails both unmatched broken (at step 1) and neverBroke.
    const wrongFault = await faultOf(
      Story.machine(BrokenStepper, {
        id: "verdict/expect-wrong-step",
        props: { value: 5, min: 0, max: 20, step: 1 },
        runRules,
      })
        .rules({
          expectBroken: [{ rule: BrokenStepper.rules.TypedStaysIdle, step: 2 }],
        })
        .send(Stepper.E.Typed({ text: "99" }))
        .run(),
    );

    const wrongFailed = wrongFault instanceof StoryFailed ? wrongFault : undefined;
    expect(wrongFailed).toBeDefined();
    expect(wrongFailed?.verdict.neverBroke).toContain(BrokenStepper.rules.TypedStaysIdle["~rule"]);
    expect(wrongFailed?.verdict.broken.some((b) => b.step === 1)).toBe(true);

    // Two breaks when narrowed to step 1 fail on the extra break at step 3.
    const extraFault = await faultOf(
      Story.machine(BrokenStepper, {
        id: "verdict/expect-extra-break",
        props: { value: 5, min: 0, max: 20, step: 1 },
        runRules,
      })
        .rules({
          expectBroken: [{ rule: BrokenStepper.rules.TypedStaysIdle, step: 1 }],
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

  it("isolates throwing invariant, turns and project rules as RuleThrew without satisfying expectBroken (Host I21)", async () => {
    let healthyCalls = 0;
    const ThrowerMachine = machine(Stepper, ({ S }) => ({
      default: S.IDLE,
    })).rules(({ E, turn }) => ({
      invariants: {
        InvBoom: () => {
          throw new Error("invariant exploded");
        },
        Healthy: () => {
          healthyCalls += 1;

          return true;
        },
      },
      turns: {
        TurnBoom: turn({
          on: E.Typed,
          check: () => {
            throw new Error("turn exploded");
          },
        }),
      },
    }));

    const throwingProjectRule = {
      rule: "ProjectBoom" as const,
      broken: () => {
        throw new Error("project rule exploded");
      },
    };

    const fault = await faultOf(
      Story.machine(ThrowerMachine, {
        id: "verdict/rule-threw",
        runRules: [throwingProjectRule],
      })
        .rules({
          expectBroken: [ThrowerMachine.rules.InvBoom, ThrowerMachine.rules.TurnBoom],
        })
        .send(Stepper.E.Typed({ text: "1" }))
        .run(),
    );

    const failed = fault instanceof StoryFailed ? fault : undefined;
    expect(failed).toBeDefined();
    expect(healthyCalls).toBeGreaterThanOrEqual(1);
    const threwSummaries = (failed?.verdict.broken ?? [])
      .filter((b) => b.rule === "RuleThrew")
      .map((b) => b.summary)
      .join("\n");
    expect(threwSummaries).toContain("InvBoom");
    expect(threwSummaries).toContain("TurnBoom");
    expect(threwSummaries).toContain("ProjectBoom");
    expect(failed?.verdict.neverBroke).toContain(ThrowerMachine.rules.InvBoom["~rule"]);
    expect(failed?.verdict.neverBroke).toContain(ThrowerMachine.rules.TurnBoom["~rule"]);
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
    expect(cleanup?.summary).toMatch(/left|cleanup|task|dispos|aborted/iu);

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
    expect(causeFailed).toBeDefined();
    expect(cleanupCause).toBeDefined();
    expect(cleanupCause?.evidence.length).toBeGreaterThan(0);
    expect(cleanupCause?.summary).toMatch(/cleanup-cause-boom|died|failed|cause/iu);
  });

  it("storyCompiled refuses RulesDiffer across bare/ruled, two differing builds, Story.machine fragments, forkReloads, pairSweep and proves terminals at start (Host I25)", async () => {
    const { stepperRules } =
      await import("../../../fixtures/number-input/pending/stepper-rules.ts");
    const PlainStepper = machine(Stepper, ({ S }) => ({ default: S.IDLE }));
    const AltStepperA = machine(Stepper, ({ S }) => ({ default: S.IDLE })).rules(stepperRules);
    const AltStepperB = machine(Stepper, ({ S }) => ({ default: S.IDLE })).rules(() => ({
      invariants: { OtherRule: () => true },
    }));

    const bareVsRuledErr = await faultOf(
      Story.app(
        runtimeSetup({
          app: app({ id: "mixed-bare-ruled", machines: { a: PlainStepper, b: AltStepperA } }),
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
          app: app({ id: "mixed-two-builds", machines: { a: AltStepperA, b: AltStepperB } }),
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
        forkReloads(diffStory, (pos, fork) => fork({ reattach: true }, diffStory.steps.slice(pos))),
      ),
    );
    expect(reloadDifferErr instanceof FlowError).toBe(true);

    const diffSetup = runtimeSetup({
      app: app({ id: "diff-sweep", machines: { a: AltStepperA, b: AltStepperB } }),
    });
    const refA = actorRef(AltStepperA, "da");
    const differSamples = samplesOf({
      id: "verdict/diff-sweep",
      story: Story.app(diffSetup, { id: "verdict/diff-sweep", fixtures: [], runRules }).ensure(
        refA,
      ),
      names: { setup: "diffSetup", fixtures: [] },
      actors: { refA },
      servers: {},
      failures: [],
      landedFailures: [],
      controls: [],
      values: {},
      steps: (s) => s.send(refA, Stepper.E.Typed({ text: "1" })),
    });
    const sweepErr = await faultOf(
      Promise.resolve().then(() =>
        pairSweep(differSamples, { properties: [], seeds: [1], stopAt: ["Acknowledging"] }),
      ),
    );
    expect(sweepErr instanceof FlowError).toBe(true);

    // Planted TerminalLeft proved at Story start even with off: "all".
    const TerminalLeftDepositMachine = ChequeDepositMachine.rules(({ S }) => ({
      terminals: [S.DONE],
    }));
    const terminalFault = await faultOf(
      Story.machine(TerminalLeftDepositMachine, {
        id: "verdict/terminal-left-start",
        input: { depositId: "dep-1" },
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
    expect(recorded.some((e) => e._tag === "Turn")).toBe(true);
    expect(recorded.some((e) => e._tag === "Published")).toBe(true);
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
    const BrokenStepper = await makeBrokenStepper();
    const brokenSetup = runtimeSetup({
      app: app({ id: "broken-replay", machines: { stepper: BrokenStepper } }),
    });
    const stepperRef = actorRef(BrokenStepper, "s1");
    const badSamples = samplesOf({
      id: "verdict/broken-replay",
      story: Story.app(brokenSetup, {
        id: "verdict/broken-replay",
        fixtures: [],
        runRules,
      }).ensure(stepperRef),
      names: { setup: "brokenSetup", fixtures: [] },
      actors: { stepperRef },
      servers: {},
      failures: [],
      landedFailures: [],
      controls: [],
      values: {},
      steps: (s) => s.send(stepperRef, Stepper.E.Typed({ text: "10" })),
    });

    const replayFault = await faultOf(
      propertyTest(badSamples, { profile: "usual", properties: [], seeds: [1] }),
    );
    const replayFailed = replayFault instanceof PropertyTestFailed ? replayFault : undefined;
    expect(replayFailed).toBeDefined();
    const printedStory = replayFailed?.result.failures[0]?.story ?? "";
    expect(printedStory.length).toBeGreaterThan(0);

    const scope = { Story, Fake, brokenSetup, stepperRef, Stepper, runRules };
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
      const testingUrl = new URL("../../../src/host/testing/index.ts", import.meta.url).href;
      const rootUrl = new URL("../../../src/index.ts", import.meta.url).href;
      const rulesUrl = new URL("../../../fixtures/rules.ts", import.meta.url).href;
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
