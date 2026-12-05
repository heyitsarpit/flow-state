// @effect-diagnostics unstableApiUsage:off -- FetchHttpClient provides HttpClient to fixture adapters under test
import { Effect, Layer, Result, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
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
  runtimeSetup,
  subroutine,
  trait,
} from "../../src/index.ts";
import {
  forkReloads,
  pairSweep,
  propertyTest,
  PropertyTestFailed,
  samplesOf,
  Step,
  Story,
  StoryFailed,
  StoryScriptFault,
  verdictOf,
} from "../../src/host/testing/index.ts";
import { Evidence, CellOutcome } from "../../src/host/internals.ts";
import { layerIndexedDb } from "../../src/host/persistence.ts";
import { Stepper, StepperMachine } from "../../fixtures/number-input/machines/stepper.ts";
import { Sensor } from "../../fixtures/home/machines/sensor.ts";
import { multiCopyProbesStory } from "../../fixtures/home/stories/fragments.ts";
import { checkoutWithRules, threeDSecureAlone } from "../../fixtures/shop/stories/fragments.ts";
import { SensorsHttp } from "../../fixtures/home/adapters/sensors.ts";
import { ThermostatHttp } from "../../fixtures/home/adapters/thermostat.ts";
import { SensorsFake, ThermostatFake } from "../../fixtures/home/server/layer.ts";
import {
  ChequeDeposit,
  depositCheque,
  Deposits,
  DepositsFake,
  DepositsLive,
  rentCheque,
} from "../../fixtures/transfers/machines/deposit.ts";
import { runRules } from "../../fixtures/rules.ts";

const faultOf = <A>(run: Promise<A>) =>
  run.then(
    () => undefined,
    (fault: Error) => fault,
  );

const brokenStepperRules = rules(Stepper, ({ S, E, turn }) => ({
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

// Planted faulty Stepper kept strictly in tests/ rather than fixtures/.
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
  })).rules(brokenStepperRules);

describe("Rules V2: invariants and turns judge everywhere inside Stories (Host R8, R12; Rules O1, O4)", () => {
  it("judges invariants on Begin, Other, Turn -> Published and restore; judges turns on Turn-without-Published with after === before and private memory/context", async () => {
    const Provider = definition({
      id: "RulesTest/Provider",
      states: ["EMPTY", "FULL"],
      events: { Fill: {} },
    });

    const ProviderMachine = machine(Provider, ({ S }) => ({
      default: S.EMPTY,
      states: { EMPTY: { on: { Fill: S.FULL } }, FULL: {} },
    }));

    const Secret = definition({
      id: "RulesTest/Secret",
      persist: true,
      states: ["READY", "DONE"],
      events: { Step: { next: Schema.Number }, Denied: {}, Unhandled: {}, Noop: {} },
      memory: {
        secret: Flow.private(Flow.initial(Schema.Number, 10)),
        publicN: Flow.initial(Schema.Number, 0),
      },
      context: { level: Flow.context(Provider.state) },
    });

    let stepTurnChecks = 0;
    let noopTurnChecks = 0;
    let bareTurnChecks = 0;
    let invariantChecks = 0;
    const seenContext: Array<string | undefined> = [];

    const SecretMachine = machine(Secret, ({ S }) => ({
      default: S.READY,
      states: {
        READY: {
          on: {
            Step: {
              updateMemory: ({ event, memory }) => ({
                secret: memory.secret + event.next,
                publicN: event.next,
              }),
            },
            Noop: {},
            Denied: {
              guard: [() => deny("Declined")],
            },
          },
        },
        DONE: {},
      },
    })).rules(({ E, turn }) => ({
      invariants: {
        SecretPositive: ({ memory }) => {
          invariantChecks += 1;

          return memory.secret > 0;
        },
      },
      turns: {
        StepPreservesSecret: turn({
          on: E.Step,
          check: ({ before, after }) => {
            stepTurnChecks += 1;
            seenContext.push(before.context.level);

            return after.memory.secret > before.memory.secret;
          },
        }),
        NoopMustChangeN: turn({
          on: E.Noop,
          check: ({ before, after }) => {
            noopTurnChecks += 1;

            return after.memory.publicN !== before.memory.publicN;
          },
        }),
        BareTurnSeesAcceptedOnly: ({ before, after }) => {
          bareTurnChecks += 1;

          return after.memory.secret >= before.memory.secret;
        },
      },
    }));

    const prov = actorRef(ProviderMachine, "p1");
    const consumer = actorRef(SecretMachine, "s1", { context: { level: prov } });

    const setup = runtimeSetup({
      app: app({
        id: "secret-and-context",
        machines: {
          provider: ProviderMachine,
          consumer: { machine: SecretMachine, context: { level: prov } },
        },
      }),
    });

    const run = await Story.app(setup, {
      id: "rules/private-and-denied",
      fixtures: [],
      runRules,
    })
      .ensure(prov)
      .ensure(consumer)
      .send(prov, Provider.E.Fill({}))
      .send(consumer, Secret.E.Step({ next: 2 }))
      .send(consumer, Secret.E.Noop({}))
      .rules({ expectBroken: [{ rule: SecretMachine.rules.NoopMustChangeN, step: 4 }] })
      .send(consumer, Secret.E.Denied({}))
      .send(consumer, Secret.E.Unhandled({}))
      .reload()
      .checkpoint("reloaded")
      .run();

    // Accepted Step & Noop turns judged; Denied, Unhandled, and reload NOT judged as turns.
    expect(stepTurnChecks).toBe(1);
    expect(noopTurnChecks).toBe(1);
    expect(bareTurnChecks).toBe(2);
    // Exact 5 publications: Begin, Other (Provider.Fill context wave), Step Turn->Published, Denied Issue->Published, reload Begin.
    const pubs = run.evidence.filter((e) => Evidence.$is("Published")(e));
    expect(pubs.some((p) => p.why === "Other")).toBe(true);
    expect(invariantChecks).toBe(5);
    expect(seenContext).toEqual(["FULL"]);
    expect(run.checkpoints.reloaded.read(consumer)?.state).toBe("READY");
  });

  it("reports every broken rule at one publication/turn, invariants first then declaration order across turns (Rules V2, Host R8)", async () => {
    const BrokenOrder = machine(Stepper, ({ S }) => ({
      default: S.IDLE,
      states: {
        IDLE: {
          on: {
            Typed: { updateMemory: () => ({ held: { direction: 1, size: "large" } }) },
          },
        },
        HOLD_DELAY: {},
        HOLD_REPEAT: {},
        HOLD_STOPPED: {},
        WHEELING: {},
      },
    })).rules(({ E, turn }) => ({
      invariants: {
        ZebraInv: () => false,
        AlphaInv: () => false,
      },
      turns: {
        ZebraTurn: turn({ on: E.Typed, check: () => false }),
        AlphaTurn: turn({ on: E.Typed, check: () => false }),
      },
    }));

    const fault = await faultOf(
      Story.machine(BrokenOrder, { id: "rules/multi-break-order", runRules })
        .send(Stepper.E.Typed({ text: "1" }))
        .send(Stepper.E.Typed({ text: "2" }))
        .run(),
    );

    const failed = fault instanceof StoryFailed ? fault : undefined;
    expect(failed).toBeDefined();
    expect(failed?.verdict.broken.map((b) => b.rule)).toEqual([
      BrokenOrder.rules.ZebraInv["~rule"],
      BrokenOrder.rules.AlphaInv["~rule"],
      BrokenOrder.rules.ZebraInv["~rule"],
      BrokenOrder.rules.AlphaInv["~rule"],
      BrokenOrder.rules.ZebraTurn["~rule"],
      BrokenOrder.rules.AlphaTurn["~rule"],
      BrokenOrder.rules.ZebraInv["~rule"],
      BrokenOrder.rules.AlphaInv["~rule"],
      BrokenOrder.rules.ZebraTurn["~rule"],
      BrokenOrder.rules.AlphaTurn["~rule"],
    ]);
  });

  it("judges machine rules in generated runs (with shrink), forkReloads, and pairSweep, inheriting off and dropping expectBroken in reload forks (Rules V2, V3)", async () => {
    const BrokenStepper = makeBrokenStepper();

    const setUnclamped = Story.machine(BrokenStepper, {
      id: "rules/set-unclamped",
      props: { value: 5, min: 0, max: 20, step: 1 },
      runRules,
    })
      .rules({ expectBroken: [{ rule: BrokenStepper.rules.TypedStaysIdle, step: 1 }] })
      .send(Stepper.E.Typed({ text: "99" }))
      .checkpoint("after-type");

    const badSamples = samplesOf({
      id: "rules/broken-stepper",
      story: Story.machine(BrokenStepper, {
        id: "rules/bad-samples",
        props: { value: 5, min: 0, max: 20, step: 1 },
        runRules,
      }),
      names: { setup: "brokenSetup", fixtures: [] },
      actors: {},
      servers: {},
      failures: [],
      landedFailures: [],
      controls: [],
      values: {},
      steps: (s) => s.send(Stepper.E.Typed({ text: "10" })),
    });

    const propFault = await faultOf(
      propertyTest(badSamples, { profile: "usual", properties: [], seeds: [1] }),
    );

    const propFailed = propFault instanceof PropertyTestFailed ? propFault : undefined;
    expect(propFailed).toBeDefined();
    expect(propFailed?.result.failures[0]?.story).toContain("Typed");

    // Story's `.rules({ off })` inherits into samples/propertyTest so turning off the broken rule passes.
    const offSamples = samplesOf({
      id: "rules/off-stepper",
      story: Story.machine(BrokenStepper, {
        id: "rules/off-samples",
        props: { value: 5, min: 0, max: 20, step: 1 },
        runRules,
      }).rules({ off: [BrokenStepper.rules.TypedStaysIdle] }),
      names: { setup: "brokenSetup", fixtures: [] },
      actors: {},
      servers: {},
      failures: [],
      landedFailures: [],
      controls: [],
      values: {},
      steps: (s) => s.send(Stepper.E.Typed({ text: "10" })),
    });

    const offPropResult = await propertyTest(offSamples, {
      profile: "usual",
      properties: [],
      seeds: [1],
    });

    expect(offPropResult).toBeDefined();

    // Reload sweep drops `expectBroken`, so `setUnclamped` fails in reload forks.
    const forkedFailures: Array<string> = [];
    await Effect.runPromise(
      forkReloads(setUnclamped, (pos, fork) =>
        fork(
          Step.reload({ reattach: true, inflight: "abort" }),
          setUnclamped.steps.slice(pos),
        ).pipe(
          Effect.result,
          Effect.map((outcome) => {
            if (Result.isFailure(outcome) && outcome.failure instanceof StoryFailed) {
              forkedFailures.push(outcome.failure.verdict.broken[0]?.rule ?? "");
            }
          }),
        ),
      ),
    );
    expect(forkedFailures).toContain(BrokenStepper.rules.TypedStaysIdle["~rule"]);

    // pairSweep judges machine rules in its Reached cells and respects `.rules({ off })`.
    const BrokenDepositMachine = machine(ChequeDeposit, ({ S, O }) => ({
      default: S.READY,
      on: {
        Deposited: { target: S.DONE, updateMemory: () => ({ notice: "deposited" }) },
        Unsure: { target: S.READY, updateMemory: () => ({ notice: "unsure" }) },
      },
      states: {
        READY: {
          on: {
            Send: {
              target: S.SENDING,
              actions: [
                O.depositCheque.commit(({ memory, event }) => ({
                  depositId: memory.depositId,
                  parts: event.parts,
                })),
              ],
            },
          },
        },
        SENDING: {},
        DONE: {},
      },
    })).rules(({ E, turn }) => ({
      turns: {
        SendNeverMoves: turn({
          on: E.Send,
          check: ({ after }) => after.state === "READY",
        }),
      },
    }));

    const depRef = actorRef(BrokenDepositMachine, { depositId: "dep-sweep" });

    const depSweepSetup = runtimeSetup({
      app: app({ id: "dep-sweep-app", machines: { deposits: BrokenDepositMachine } }),
      services: Layer.merge(DepositsLive("https://deposits.example"), layerIndexedDb()),
      scope: "dep-sweep",
      persistence: { captureMs: 0 },
    });

    const depSamples = samplesOf({
      id: "rules/dep-sweep",
      story: Story.app(depSweepSetup, {
        id: "rules/dep-sweep",
        fixtures: [DepositsFake],
        runRules,
      }),
      names: { setup: "depSweepSetup", fixtures: ["DepositsFake"] },
      actors: { depRef },
      servers: { Deposits },
      failures: [],
      landedFailures: [],
      controls: [],
      values: {},
      steps: (s) => s.ensure(depRef).send(depRef, ChequeDeposit.E.Send({ parts: 1 })),
    });

    const swept = pairSweep(depSamples, {
      properties: [],
      seeds: [1, 2],
      stopAt: ["OnWire"],
    });

    const reachedBroken = swept.cells.flatMap((c) =>
      CellOutcome.$is("Reached")(c.outcome) ? c.outcome.breaches : [],
    );

    expect(reachedBroken.some((b) => b.includes("SendNeverMoves"))).toBe(true);

    // pairSweep inherits Story `.rules({ off })` cleanly.
    const offDepSamples = samplesOf({
      id: "rules/dep-sweep-off",
      story: Story.app(depSweepSetup, {
        id: "rules/dep-sweep-off",
        fixtures: [DepositsFake],
        runRules,
      }).rules({ off: [BrokenDepositMachine.rules.SendNeverMoves] }),
      names: { setup: "depSweepSetup", fixtures: ["DepositsFake"] },
      actors: { depRef },
      servers: { Deposits },
      failures: [],
      landedFailures: [],
      controls: [],
      values: {},
      steps: (s) => s.ensure(depRef).send(depRef, ChequeDeposit.E.Send({ parts: 1 })),
    });

    const offSwept = pairSweep(offDepSamples, {
      properties: [],
      seeds: [1, 2],
      stopAt: ["OnWire"],
    });

    const offReachedBroken = offSwept.cells.flatMap((c) =>
      CellOutcome.$is("Reached")(c.outcome) ? c.outcome.breaches : [],
    );

    expect(offReachedBroken.some((b) => b.includes("SendNeverMoves"))).toBe(false);

    void depositCheque;
    void rentCheque;
  });
});

describe("Rules V3: Story.rules({ expectBroken, off }) switching and Validation", () => {
  it("never calls off rule checks, refuses token in both lists, and enforces expectedNeverBroke", async () => {
    const expectedNeverBroke = Story.machine(StepperMachine, {
      id: "rules/never-broke",
      props: { value: 5, min: 0, max: 20, step: 1, disabled: false },
      runRules,
    })
      .rules({ expectBroken: [StepperMachine.rules.PressOnlyWhenEnabled] })
      .send(Stepper.E.Press({ direction: 1, size: "step" }))
      .advance("400 millis");

    let called = 0;

    const SpyMachine = machine(Stepper, ({ S }) => ({ default: S.IDLE })).rules(() => ({
      invariants: {
        Spied: () => {
          called += 1;

          return false;
        },
      },
    }));

    const passedOff = await Story.machine(SpyMachine, { id: "rules/off-spy", runRules })
      .rules({ off: [SpyMachine.rules.Spied] })
      .run();

    expect(called).toBe(0);
    expect(passedOff.trace.events.length).toBeGreaterThanOrEqual(0);

    const bothThrown = Result.try({
      try: () =>
        Story.machine(SpyMachine, { id: "rules/both-lists", runRules }).rules({
          expectBroken: [SpyMachine.rules.Spied],
          off: [SpyMachine.rules.Spied],
        }),
      catch: (e) => e,
    });

    expect(
      Result.isFailure(bothThrown) &&
        bothThrown.failure instanceof FlowError &&
        bothThrown.failure.cause instanceof StoryScriptFault,
    ).toBe(true);

    await expect(expectedNeverBroke.run()).rejects.toThrow(StoryFailed);
  });
});

describe("Rules V6: nothing judges outside a Story", () => {
  it("plain Runtime and app() never evaluate .rules callbacks even when rule fails", async () => {
    let runtimeChecked = 0;

    const UnjudgedMachine = machine(Stepper, ({ S }) => ({ default: S.IDLE })).rules(() => ({
      invariants: {
        BoomInStoryOnly: () => {
          runtimeChecked += 1;

          return false;
        },
      },
    }));

    const setup = runtimeSetup({
      app: app({ id: "plain-runtime", machines: { s: UnjudgedMachine } }),
    });

    const runtime = setup.construct();
    await Effect.runPromise(runtime.ready());
    runtime.createActor(UnjudgedMachine, { input: {} });
    await Effect.runPromise(runtime.dispose());

    expect(runtimeChecked).toBe(0);
  });
});

describe("Rules V8: fragments, per-copy judging, entry/reset/exit/freeze skipping, and RulesDiffer", () => {
  it("judges Story.fragment standalone and per-copy across host runs, skipping entry, resetOn, exit and frozen .resumable() periods", async () => {
    const alone = await threeDSecureAlone.run();
    expect(alone.checkpoints.help).toBeDefined();

    const host = await checkoutWithRules.run();
    expect(host.checkpoints.passed).toBeDefined();

    const probes = await multiCopyProbesStory.run();
    expect(probes.checkpoints.removed).toBeDefined();

    // Per-copy judging + skipping entry, resetOn, copy exit, and frozen `.resumable()` periods.
    let resetSlotTurns = 0;
    let resumableInvWhileOffline = 0;
    let resumableFreezeTurns = 0;
    let copyTurns = 0;

    const CopyItem = trait(
      {
        id: "RulesTest/CopyItem",
        hostEvents: { Bump: {} },
        memory: { id: Flow.input(Schema.String), count: Flow.initial(Schema.Number, 0) },
      },
      () => ({
        on: { Bump: { updateMemory: ({ memory }) => ({ count: memory.count + 1 }) } },
      }),
    ).rules(() => ({
      turns: {
        OnlyBadForT1: ({ before, after }) => {
          copyTurns += 1;

          return after.memory.id !== "t1" || after.memory.count === before.memory.count;
        },
      },
    }));

    const ResetSlot = trait(
      {
        id: "RulesTest/ResetSlot",
        hostEvents: { Touch: {} },
        memory: { v: Flow.initial(Schema.Number, 0) },
      },
      () => ({ on: { Touch: { updateMemory: ({ memory }) => ({ v: memory.v + 1 }) } } }),
    ).rules(() => ({
      turns: {
        TrackTurns: () => {
          resetSlotTurns += 1;

          return true;
        },
      },
    }));

    const ResumableProbe = trait(
      {
        id: "RulesTest/ResumableProbe",
        hostEvents: {},
        memory: { active: Flow.initial(Schema.Boolean, true) },
      },
      () => ({}),
    ).rules(() => ({
      invariants: {
        CountOnlineOnly: () => {
          resumableInvWhileOffline += 1;

          return true;
        },
      },
      turns: {
        NeverCalledOnFreezeResume: () => {
          resumableFreezeTurns += 1;

          return true;
        },
      },
    }));

    const CopyHost = definition({
      id: "RulesTest/CopyHost",
      states: [
        "OFFLINE",
        {
          ACTIVE: Flow.state(["IDLE"], {
            traits: { resumable: ResumableProbe.resumable() },
          }),
        },
      ],
      events: {
        GoOffline: {},
        GoOnline: {},
        TickOffline: {},
        Add: { id: Schema.String },
        Remove: { id: Schema.String },
        BumpAll: {},
        Reset: { key: Schema.String },
      },
      memory: {
        items: Flow.initial(Schema.Array(Schema.Struct({ id: Schema.String })), []),
        gen: Flow.initial(Schema.String, "a"),
        ticks: Flow.initial(Schema.Number, 0),
      },
      traits: {
        copies: CopyItem.each({ of: "items", by: "id", max: 8 }),
        slot: ResetSlot.resetOn(Schema.String),
      },
    });

    const CopyHostMachine = machine(CopyHost, ({ S, E }) => ({
      default: S.ACTIVE,
      traits: {
        copies: { input: ({ item }) => ({ id: item.id }) },
        slot: { resetOn: ({ memory }) => memory.gen },
      },
      states: {
        OFFLINE: {
          on: {
            GoOnline: S.ACTIVE,
            TickOffline: { updateMemory: ({ memory }) => ({ ticks: memory.ticks + 1 }) },
          },
        },
        ACTIVE: {
          default: S.ACTIVE.IDLE,
          on: { GoOffline: S.OFFLINE },
        },
      },
      on: {
        Add: {
          updateMemory: ({ event, memory }) => ({ items: [...memory.items, { id: event.id }] }),
        },
        Remove: {
          updateMemory: ({ event, memory }) => ({
            items: memory.items.filter((i) => i.id !== event.id),
          }),
        },
        BumpAll: { raise: [E.copies.Bump] },
        Reset: { updateMemory: ({ event }) => ({ gen: event.key }) },
      },
    }));

    // Runtime `.rules({ expectBroken, off })` works on standalone `Story.fragment` too.
    const FragRuntimeSwitch = trait(
      {
        id: "RulesTest/StandaloneSwitch",
        hostEvents: {},
        memory: { ok: Flow.initial(Schema.Boolean, false) },
      },
      () => ({}),
    ).rules(() => ({
      invariants: {
        ExpectedFail: ({ memory }) => memory.ok,
        OffFail: ({ memory }) => memory.ok,
      },
    }));

    const fragBothThrown = Result.try({
      try: () =>
        Story.fragment(FragRuntimeSwitch, { id: "rules/frag-runtime-both", runRules }).rules({
          expectBroken: [FragRuntimeSwitch.rules.ExpectedFail],
          off: [FragRuntimeSwitch.rules.ExpectedFail],
        }),
      catch: (e) => e,
    });

    expect(
      Result.isFailure(fragBothThrown) &&
        fragBothThrown.failure instanceof FlowError &&
        fragBothThrown.failure.cause instanceof StoryScriptFault,
    ).toBe(true);

    const fragSwitched = await Story.fragment(FragRuntimeSwitch, {
      id: "rules/frag-switch-pass",
      runRules,
    })
      .enter({})
      .rules({
        expectBroken: [FragRuntimeSwitch.rules.ExpectedFail],
        off: [FragRuntimeSwitch.rules.OffFail],
      })
      .run();

    expect(fragSwitched.end).toBeDefined();

    // Step 1-3 add t1,t2,t3 (entry skipped); Step 4 Remove t3 (exit skipped) while t1 & t2 stay alive;
    // Step 5-7 Offline/TickOffline/Online (frozen skip); Step 8 Reset (resetOn skipped); Step 9 BumpAll (only t1 broken, t2 clean!).
    const baseStory = Story.machine(CopyHostMachine, { id: "rules/per-copy-exit-freeze", runRules })
      .send(CopyHost.E.Add({ id: "t1" }))
      .send(CopyHost.E.Add({ id: "t2" }))
      .send(CopyHost.E.Add({ id: "t3" }))
      .send(CopyHost.E.Remove({ id: "t3" }))
      .send(CopyHost.E.GoOffline({}))
      .send(CopyHost.E.TickOffline({}))
      .send(CopyHost.E.GoOnline({}))
      .send(CopyHost.E.Reset({ key: "b" }));

    const cleanRun = await baseStory.run();
    expect(cleanRun.end).toBeDefined();
    // Entry, Remove(t3) exit, freeze/resume, and resetOn did NOT invoke turns rules.
    expect(copyTurns).toBe(0);
    expect(resetSlotTurns).toBe(0);
    expect(resumableFreezeTurns).toBe(0);

    resumableInvWhileOffline = 0;
    await Story.machine(CopyHostMachine, { id: "rules/frozen-no-inv", runRules })
      .send(CopyHost.E.GoOffline({}))
      .send(CopyHost.E.TickOffline({}))
      .run();
    // Active only at Begin (1), never evaluated during GoOffline / TickOffline while frozen.
    expect(resumableInvWhileOffline).toBe(1);

    const copyFault = await faultOf(baseStory.send(CopyHost.E.BumpAll({})).run());
    const copyFailed = copyFault instanceof StoryFailed ? copyFault : undefined;
    expect(copyFailed).toBeDefined();
    expect(copyFailed?.verdict.broken).toHaveLength(1);
    expect(copyFailed?.verdict.broken[0]?.at).toContain("t1");
    expect(copyFailed?.verdict.broken[0]?.at).not.toContain("t2");

    // Host attempting to run bare Sensor alongside ruled Sensor in the same run fails RulesDiffer.
    const BareSensor = trait(
      {
        id: "Home/Sensor",
        hostEvents: {},
        callbacks: { onFailed: Flow.callback({ id: Schema.String }) },
        memory: {
          id: Flow.input(Schema.String),
          room: Flow.input(Schema.String),
          kind: Flow.input(Schema.Literals(["temperature", "motion"])),
        },
      },
      () => ({}),
    );

    const sensorListSchema = Schema.Array(
      Schema.Struct({
        id: Schema.String,
        kind: Schema.Literals(["temperature", "motion"]),
      }),
    );

    const RuledSensorRoomDef = definition({
      id: "RulesTest/RuledRoom",
      states: [
        "OFFLINE",
        {
          ONLINE: Flow.state(["IDLE"], {
            traits: { probes: Sensor.each({ of: "sensors", by: "id", max: 4 }) },
          }),
        },
      ],
      events: {},
      memory: { sensors: Flow.initial(sensorListSchema, []) },
    });

    const RuledSensorRoom = machine(RuledSensorRoomDef, ({ S }) => ({
      default: S.OFFLINE,
      states: {
        OFFLINE: {},
        ONLINE: {
          default: S.ONLINE.IDLE,
          traits: {
            probes: {
              input: ({ item }) => ({ id: item.id, room: "r", kind: item.kind }),
              callbacks: { onFailed: {} },
            },
          },
        },
      },
    }));

    const BareSensorRoomDef = definition({
      id: "RulesTest/BareRoom",
      states: [
        "OFFLINE",
        {
          ONLINE: Flow.state(["IDLE"], {
            traits: { probes: BareSensor.each({ of: "sensors", by: "id", max: 4 }) },
          }),
        },
      ],
      events: {},
      memory: { sensors: Flow.initial(sensorListSchema, []) },
    });

    const BareSensorRoom = machine(BareSensorRoomDef, ({ S }) => ({
      default: S.OFFLINE,
      states: {
        OFFLINE: {},
        ONLINE: {
          default: S.ONLINE.IDLE,
          traits: {
            probes: {
              input: ({ item }) => ({ id: item.id, room: "r", kind: item.kind }),
              callbacks: { onFailed: {} },
            },
          },
        },
      },
    }));

    const bareVsRuledSetup = runtimeSetup({
      app: app({
        id: "host-fragment-differ",
        machines: { ruled: RuledSensorRoom, bare: BareSensorRoom },
      }),
      services: Layer.mergeAll(
        ThermostatHttp("https://thermostat.example").pipe(Layer.provide(FetchHttpClient.layer)),
        SensorsHttp("https://sensors.example").pipe(Layer.provide(FetchHttpClient.layer)),
        layerIndexedDb(),
      ),
    });

    const differFault = await faultOf(
      Story.app(bareVsRuledSetup, {
        id: "rules/fragment-differ",
        fixtures: [ThermostatFake, SensorsFake],
        runRules,
      }).run(),
    );

    const differErr = differFault instanceof FlowError ? differFault : undefined;
    expect(differErr).toBeDefined();
    expect(
      differErr?.diagnostics.some(
        (d) => d.code === "InvalidConfiguration" && d.details.reason === "RulesDiffer",
      ),
    ).toBe(true);
  });

  it("B2: re-judges parent fragment invariants reading nested child state even when parent Instance ref is unchanged", async () => {
    const ChildSub = subroutine(
      {
        id: "NestedJudge/Child",
        states: ["ZERO", "NONZERO"],
        default: "ZERO",
        hostEvents: { BumpChild: {} },
      },
      ({ S }) => ({
        states: {
          ZERO: { on: { BumpChild: S.NONZERO } },
          NONZERO: {},
        },
      }),
    );

    const ParentSub = subroutine(
      {
        id: "NestedJudge/Parent",
        states: [{ ACTIVE: ChildSub }],
        default: "ACTIVE",
        hostEvents: { BumpChild: {} },
      },
      ({ E }) => ({
        states: { ACTIVE: { on: { BumpChild: { raise: [E.ACTIVE.BumpChild] } } } },
      }),
    ).rules(({ S }) => ({
      invariants: {
        ChildStaysZero: {
          in: S.ACTIVE,
          check: ({ state }) => state === "ACTIVE.ZERO",
        },
      },
    }));

    const NestedHostDef = definition({
      id: "NestedJudge/Host",
      states: [{ IN: ParentSub }],
      events: { TriggerChild: {} },
    });

    const NestedHost = machine(NestedHostDef, ({ S, E }) => ({
      default: S.IN,
      states: { IN: { on: { TriggerChild: { raise: [E.IN.BumpChild] } } } },
    }));

    const hostRef = actorRef(NestedHost, "h1");

    const setup = runtimeSetup({
      app: app({ id: "nested-judge-app", machines: { h: NestedHost } }),
    });

    await expect(
      Story.app(setup, { id: "rules/nested-parent-inv", fixtures: [], runRules })
        .ensure(hostRef)
        .send(hostRef, NestedHostDef.E.TriggerChild({}))
        .run(),
    ).rejects.toThrow(StoryFailed);
  });

  it("binds no `this` inside rule checks and catches expectBroken.where throws as RuleThrew", async () => {
    const ThisDef = definition({
      id: "ThisBind/Box",
      states: ["A", "B"],
      events: { Step: {} },
    });

    const ThisBox = machine(ThisDef, ({ S }) => ({
      default: S.A,
      states: { A: { on: { Step: S.B } }, B: {} },
    })).rules(({ E, turn }) => ({
      invariants: {
        // FLOW_STATE_ALLOW_UNKNOWN: verifies check callbacks receive no wrapper `this` binding.
        NoThisInv(this: unknown) {
          return this === undefined;
        },
        AlwaysFail: () => false,
      },
      turns: {
        // FLOW_STATE_ALLOW_UNKNOWN: verifies turn callbacks receive no wrapper `this` binding.
        NoThisTurn: turn({
          on: E.Step,
          check(this: unknown) {
            return this === undefined;
          },
        }),
      },
    }));

    const r = actorRef(ThisBox, "t1");
    const setup = runtimeSetup({ app: app({ id: "this-bind-app", machines: { box: ThisBox } }) });

    const run = await Story.app(setup, {
      id: "rules/no-this-and-where-throw",
      fixtures: [],
      runRules: [],
    })
      .rules({ expectBroken: [ThisBox.rules.AlwaysFail] })
      .ensure(r)
      .send(r, ThisDef.E.Step({}))
      .run();

    const threwVerdict = verdictOf(run, [], {
      off: [],
      expectBroken: [
        {
          rule: ThisBox.rules.AlwaysFail["~rule"],
          where: () => {
            throw new Error("where-boom");
          },
        },
      ],
    });

    expect(threwVerdict.broken.some((b) => b.rule === "RuleThrew")).toBe(true);
  });
});
