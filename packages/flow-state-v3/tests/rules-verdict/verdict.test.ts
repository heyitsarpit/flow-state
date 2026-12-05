import { Layer, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import {
  actorRef,
  app,
  definition,
  deny,
  Flow,
  machine,
  rules,
  runtimeSetup,
  trait,
  transaction,
} from "../../src/index.ts";
import { Evidence } from "../../src/host/internals.ts";
import {
  Story,
  StoryFailed,
  StoryInvalidCommand,
  verdictOf,
} from "../../src/host/testing/index.ts";
import * as testing from "../../src/host/testing/index.ts";
import { account, bankSetup } from "../../fixtures/transfers/app.ts";
import { Bank } from "../../fixtures/transfers/server/bank.ts";
import { BankFake } from "../../fixtures/transfers/server/layer.ts";
import { Stepper, StepperMachine } from "../../fixtures/number-input/machines/stepper.ts";
import { runRules } from "../../fixtures/rules.ts";

const faultOf = <A>(run: Promise<A>) =>
  run.then(
    () => undefined,
    (fault: Error) => fault,
  );

// Planted faulty Stepper for verdict tests: Typed enters HOLD_DELAY instead of staying IDLE.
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
  })).rules(({ E, turn }) => ({
    turns: {
      TypedStaysIdle: turn({
        on: E.Typed,
        check: ({ after }) => after.state === "IDLE",
      }),
    },
  }));

describe("Host R8, R9, I13, I15, I23: verdictOf, StoryFailed and StoryScriptFault", () => {
  it("resolves run() only when passed and rejects StoryFailed { verdict, run } with partial trace on break", async () => {
    const BrokenStepper = makeBrokenStepper();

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

    const { Effect, Option } = await import("effect");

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
    expect(turnsFailed?.run.evidence.filter(Evidence.$is("Turn")).length).toBe(10_000);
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

  it("rejects script faults with their named Story error before any verdict (Host R8, Stories R4, R25)", async () => {
    const emptyHold = Story.app(bankSetup, {
      id: "verdict/script-fault",
      fixtures: [BankFake],
      runRules,
    })
      .ensure(account)
      .world(Bank.transfer.release());

    const fault = await faultOf(emptyHold.run());
    const scriptFault = fault instanceof StoryInvalidCommand ? fault : undefined;

    expect(scriptFault?.reason).toBe("NothingHeld");
    expect(scriptFault?.problem).toContain("nothing held");
  });

  it("verdictOf is pure over the finished run and keeps failing when a break is added (Host I13, I15)", async () => {
    const okRun = await Story.machine(StepperMachine, {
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
    const BrokenStepper = makeBrokenStepper();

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
    const BrokenStepper = makeBrokenStepper();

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
    const BrokenCard = trait(
      {
        id: "VerdictCard/Card",
        hostEvents: { Submit: { intentId: Schema.String, paymentMethodId: Schema.String } },
        memory: { outcome: Flow.initial(Schema.String, "idle") },
      },
      () => ({
        on: { Submit: { updateMemory: () => ({ outcome: "declined" }) } },
      }),
    ).rules(({ E, turn }) => ({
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
    });

    const actorMatched = await Story.app(cardSetup, {
      id: "verdict/expect-actor",
      fixtures: [],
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
        fixtures: [],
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
        fixtures: [],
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
    void Layer;
    void rules;
  });

  it("isolates throwing invariant, turns and project rules as RuleThrew without satisfying expectBroken (Host I21)", async () => {
    let healthyCalls = 0;

    const ThrowerMachine = machine(Stepper, ({ S }) => ({
      default: S.IDLE,
      states: { IDLE: { on: { Typed: {} } } },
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
