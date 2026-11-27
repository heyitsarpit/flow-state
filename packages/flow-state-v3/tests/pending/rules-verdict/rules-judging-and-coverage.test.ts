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
  trait,
} from "../../../src/index.ts";
import {
  forkReloads,
  propertyTest,
  samplesOf,
  Story,
  StoryFailed,
  StoryScriptFault,
  PropertyTestFailed,
  ruleCoverage,
} from "../../../src/host/testing/index.ts";
import { findingsOf } from "../../../src/host/internals.ts";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Stepper } from "../../../fixtures/number-input/machines/stepper.ts";
import { Sensor } from "../../../fixtures/home/machines/sensor.ts";
import { SensorsHttp } from "../../../fixtures/home/adapters/sensors.ts";
import { ThermostatHttp } from "../../../fixtures/home/adapters/thermostat.ts";
import { SensorsFake, ThermostatFake } from "../../../fixtures/home/server/layer.ts";
import * as rulesModule from "../../rules/rules.ts";
import { loose } from "../../../src/test/loose.ts";

const faultOf = (run: Promise<unknown>) =>
  run.then(
    () => undefined,
    (fault: unknown) => fault,
  );

describe("Rules V2: invariants and turns judge everywhere inside Stories (Host R8, R12; Rules O1, O4)", () => {
  it("judges invariants on Begin, Other, Turn -> Published, restore, and lane changes; judges turns only on accepted turns with private memory and before.context", async () => {
    const Provider = definition({
      id: "PendingRules/Provider",
      states: ["EMPTY", "FULL"],
      events: { Fill: {} },
    });
    const ProviderMachine = machine(Provider, ({ S }) => ({
      default: S.EMPTY,
      states: { EMPTY: { on: { Fill: S.FULL } }, FULL: {} },
    }));

    const Secret = definition({
      id: "PendingRules/Secret",
      persist: true,
      states: ["READY", "DONE"],
      events: { Step: { next: Schema.Number }, Denied: {}, Unhandled: {} },
      memory: {
        secret: Flow.private(Flow.initial(Schema.Number, 10)),
        publicN: Flow.initial(Schema.Number, 0),
      },
      context: { level: Flow.context(Provider.state) },
    });

    let turnChecks = 0;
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
            turnChecks += 1;
            seenContext.push(before.context.level);

            return after.memory.secret > before.memory.secret;
          },
        }),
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
      runRules: [],
    })
      .ensure(prov)
      .send(prov, Provider.E.Fill({}))
      .ensure(consumer)
      .send(consumer, Secret.E.Step({ next: 2 }))
      .send(consumer, Secret.E.Denied({}))
      .send(consumer, Secret.E.Unhandled({}))
      .reload()
      .checkpoint("reloaded")
      .run();

    // Accepted Step judged once; Denied, Unhandled, and reload boundary NOT judged as turns.
    expect(turnChecks).toBe(1);
    // Invariants run on Begin, Step publication, and restore after reload.
    expect(invariantChecks).toBeGreaterThanOrEqual(3);
    expect(seenContext).toEqual(["FULL"]);
    expect(run.checkpoints.reloaded.read(consumer)?.state).toBe("READY");
  });

  it("reports every broken rule at one publication/turn, invariants first then declaration order (Rules V2)", async () => {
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
        FirstInv: () => false,
        SecondInv: () => false,
      },
      turns: {
        FirstTurn: turn({ on: E.Typed, check: () => false }),
      },
    }));

    const fault = await faultOf(
      Story.machine(BrokenOrder, { id: "rules/multi-break-order", runRules: [] })
        .send(Stepper.E.Typed({ text: "1" }))
        .run(),
    );

    const failed = fault instanceof StoryFailed ? fault : undefined;
    expect(failed).toBeDefined();
    expect(failed?.verdict.broken.map((b) => b.rule)).toEqual([
      BrokenOrder.rules.FirstInv["~rule"],
      BrokenOrder.rules.SecondInv["~rule"],
      BrokenOrder.rules.FirstInv["~rule"],
      BrokenOrder.rules.SecondInv["~rule"],
      BrokenOrder.rules.FirstTurn["~rule"],
    ]);
  });

  it("judges machine rules in generated runs (with shrink) and forkReloads sweeps, inheriting off and dropping expectBroken in reload forks (Rules V2, V3)", async () => {
    const { BrokenStepperMachine, setUnclamped } =
      await import("../../../fixtures/number-input/pending/stepper-rules.ts");

    const badSamples = samplesOf({
      id: "pending/broken-stepper",
      story: Story.machine(BrokenStepperMachine, {
        id: "rules/bad-samples",
        props: { value: 5, min: 0, max: 20, step: 1 },
        runRules: [],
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
      id: "pending/off-stepper",
      story: Story.machine(BrokenStepperMachine, {
        id: "rules/off-samples",
        props: { value: 5, min: 0, max: 20, step: 1 },
        runRules: [],
      }).rules({ off: [BrokenStepperMachine.rules.TypedStaysIdle] }),
      names: { setup: "brokenSetup", fixtures: [] },
      actors: {},
      servers: {},
      failures: [],
      landedFailures: [],
      controls: [],
      values: {},
      steps: (s) => s.send(Stepper.E.Typed({ text: "10" })),
    });
    await expect(
      propertyTest(offSamples, { profile: "usual", properties: [], seeds: [1] }),
    ).resolves.toBeDefined();

    // Reload sweep drops `expectBroken`, so `setUnclamped` fails in reload forks.
    const forkedFailures: Array<string> = [];
    await Effect.runPromise(
      forkReloads(setUnclamped, (pos, fork) =>
        fork({ reattach: true, inflight: "abort" }, setUnclamped.steps.slice(pos)).pipe(
          Effect.result,
          Effect.map((outcome) => {
            if (Result.isFailure(outcome) && outcome.failure instanceof StoryFailed) {
              forkedFailures.push(outcome.failure.verdict.broken[0]?.rule ?? "");
            }
          }),
        ),
      ),
    );

    expect(forkedFailures).toContain(BrokenStepperMachine.rules.TypedStaysIdle["~rule"]);
  });
});

describe("Rules V3: Story.rules({ expectBroken, off }) switching and Validation", () => {
  it("never calls off rule checks, refuses token in both lists, and enforces expectedNeverBroke", async () => {
    const { expectedNeverBroke } =
      await import("../../../fixtures/number-input/pending/stepper-rules.ts");

    let called = 0;
    const SpyMachine = machine(Stepper, ({ S }) => ({ default: S.IDLE })).rules(() => ({
      invariants: {
        Spied: () => {
          called += 1;

          return false;
        },
      },
    }));

    const passedOff = await Story.machine(SpyMachine, { id: "rules/off-spy", runRules: [] })
      .rules({ off: [SpyMachine.rules.Spied] })
      .run();

    expect(called).toBe(0);
    expect(passedOff.trace.events.length).toBeGreaterThanOrEqual(0);

    expect(() =>
      Story.machine(SpyMachine, { id: "rules/both-lists", runRules: [] }).rules({
        expectBroken: [SpyMachine.rules.Spied],
        off: [SpyMachine.rules.Spied],
      }),
    ).toThrow(StoryScriptFault);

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

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const runtime = yield* setup.start();
          runtime.createActor(UnjudgedMachine, { input: {} });
          yield* runtime.dispose();
        }),
      ),
    );

    expect(runtimeChecked).toBe(0);
  });
});

describe("Rules V8: fragments, per-copy judging, entry/reset/exit skipping, and RulesDiffer", () => {
  it("judges Story.fragment standalone and per-copy across host runs, skipping entry/reset/exit, frozen copies and resetOn", async () => {
    const { brokenCardFormStory, checkoutWithRules, threeDSecureAlone } =
      await import("../../../fixtures/shop/pending/order-checkout-rules.ts");
    const { multiCopyProbesStory, RuledRoomMachine } =
      await import("../../../fixtures/home/pending/room-rules.ts");

    const alone = await threeDSecureAlone.run();
    expect(alone.checkpoints.help).toBeDefined();

    const host = await checkoutWithRules.run();
    expect(host.checkpoints.passed).toBeDefined();

    await expect(brokenCardFormStory.run()).resolves.toBeDefined();

    const probes = await multiCopyProbesStory.run();
    expect(probes.checkpoints.removed).toBeDefined();

    // Per-copy judging + bare turns rule skipping entry, resetOn, and exit:
    // t1 violates per-copy check while t2 remains clean; Broken.at names copy t1; resetOn triggers no turn check.
    let resetSlotTurns = 0;
    const CopyItem = trait(
      {
        id: "PendingRules/CopyItem",
        hostEvents: { Bump: {} },
        memory: { id: Flow.input(Schema.String), count: Flow.initial(Schema.Number, 0) },
      },
      () => ({
        on: { Bump: { updateMemory: ({ memory }) => ({ count: memory.count + 1 }) } },
      }),
    ).rules(() => ({
      turns: {
        OnlyBadForT1: ({ before, after }) =>
          after.memory.id !== "t1" || after.memory.count === before.memory.count,
      },
    }));

    const ResetSlot = trait(
      {
        id: "PendingRules/ResetSlot",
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

    const CopyHost = definition({
      id: "PendingRules/CopyHost",
      states: ["ACTIVE"],
      events: { Add: { id: Schema.String }, BumpAll: {}, Reset: { key: Schema.String } },
      memory: {
        items: Flow.initial(Schema.Array(Schema.Struct({ id: Schema.String })), []),
        gen: Flow.initial(Schema.String, "a"),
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
      on: {
        Add: {
          updateMemory: ({ event, memory }) => ({ items: [...memory.items, { id: event.id }] }),
        },
        BumpAll: { raise: [E.copies.Bump] },
        Reset: { updateMemory: ({ event }) => ({ gen: event.key }) },
      },
    }));

    const copyFault = await faultOf(
      Story.machine(CopyHostMachine, { id: "rules/per-copy-break", runRules: [] })
        .send(CopyHost.E.Add({ id: "t1" }))
        .send(CopyHost.E.Add({ id: "t2" }))
        .send(CopyHost.E.Reset({ key: "b" }))
        .send(CopyHost.E.BumpAll({}))
        .run(),
    );

    const copyFailed = copyFault instanceof StoryFailed ? copyFault : undefined;
    expect(copyFailed).toBeDefined();
    expect(copyFailed?.verdict.broken[0]?.at).toContain("t1");
    // Entry and resetOn did not trigger TrackTurns (no Touch was raised).
    expect(resetSlotTurns).toBe(0);

    // Host attempting to run bare Sensor alongside RuledSensor in the same run fails RulesDiffer.
    const BareSensorRoom = definition({
      id: "Home/BareRoom",
      states: [
        "OFFLINE",
        {
          ONLINE: Flow.state(["IDLE"], {
            traits: {
              probes: Sensor.each({ of: "sensors", by: "id", max: 4 }),
            },
          }),
        },
      ],
      events: {},
      memory: {
        sensors: Flow.initial(
          Schema.Array(
            Schema.Struct({
              id: Schema.String,
              kind: Schema.Literals(["temperature", "motion"]),
            }),
          ),
          [],
        ),
      },
    });
    const BareSensorRoomMachine = machine(BareSensorRoom, ({ S }) => ({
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
        machines: { ruled: RuledRoomMachine, bare: BareSensorRoomMachine },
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
  });
});

describe("Types R9, I13, R11: construction refusals never throw from .rules()", () => {
  it("refuses RuleNameTwice, InvalidName, RulesEmpty, RulesWrongSubject, empty/duplicate terminals and unknown keys as Refused findings", () => {
    const base = machine(Stepper, ({ S }) => ({ default: S.IDLE }));
    const OtherDef = definition({ id: "PendingRules/Other", states: ["A"], events: {} });
    const foreignRules = rules(OtherDef, () => ({ invariants: { Foreign: () => true } }));

    const dupAcross = base.rules(
      loose(() => ({
        invariants: { Same: () => true },
        turns: { Same: () => true },
      })),
    );
    const badName = base.rules(loose(() => ({ invariants: { constructor: () => true } })));
    const empty = base.rules(loose(() => ({})));
    const wrongSubj = base.rules(loose(foreignRules));
    const emptyTerminals = base.rules(loose(() => ({ terminals: [] })));
    const dupTerminals = base.rules(({ S }) => ({ terminals: [S.IDLE, S.IDLE] }));
    const unknownKey = base.rules(loose(() => ({ invariants: { Ok: () => true }, chek: true })));

    const reasonsOf = (m: typeof base) =>
      findingsOf(m).map((f) => (f.code === "InvalidConfiguration" ? f.details.reason : f.code));

    expect(reasonsOf(dupAcross)).toContain("RuleNameTwice");
    expect(reasonsOf(badName)).toContain("InvalidName");
    expect(reasonsOf(empty)).toContain("RulesEmpty");
    expect(reasonsOf(wrongSubj)).toContain("RulesWrongSubject");
    expect(reasonsOf(emptyTerminals).length).toBeGreaterThan(0);
    expect(reasonsOf(dupTerminals).length).toBeGreaterThan(0);
    expect(reasonsOf(unknownKey)).toContain("UnknownField");
  });
});

describe("Rules V4 & V7: ruleCoverage, NUMBER-12 declared rules, broken/brokenOf rename, and checked removal", () => {
  it("counts exercised subjects, reports all unseen reasons, excludes off, lists bare machines as noRules, and renames breaches -> broken", async () => {
    const { stepperRuledUsual } =
      await import("../../../fixtures/number-input/pending/stepper-rules.ts");
    const rulesList = await import("../../rules/list.ts");

    // Ruled machine with one unreached `in` rule, one unaccepted `on` rule, one off rule, plus a bare machine in the app.
    const BarePeer = machine(
      definition({ id: "PendingCov/BarePeer", states: ["A"], events: {} }),
      ({ S }) => ({ default: S.A }),
    );
    const UnplacedSlot = trait(
      { id: "PendingCov/Slot", hostEvents: {}, memory: {} },
      () => ({}),
    ).rules(() => ({ invariants: { NeverPlacedRule: () => true } }));

    const CovSubject = definition({
      id: "PendingCov/Subject",
      states: ["READY", "UNVISITED", { NESTED: UnplacedSlot }],
      events: { Step: {}, NeverSent: {} },
    });
    const CovMachine = machine(CovSubject, ({ S }) => ({
      default: S.READY,
      states: {
        READY: { on: { Step: S.READY } },
        UNVISITED: { on: { NeverSent: S.UNVISITED } },
        NESTED: { on: {} },
      },
    })).rules(({ S, E, turn }) => ({
      invariants: {
        SeenInv: { in: S.READY, check: () => true },
        UnseenState: { in: S.UNVISITED, check: () => true },
        OffRule: () => true,
      },
      turns: {
        SeenTurn: turn({ on: E.Step, check: () => true }),
        UnseenTurn: turn({ on: E.NeverSent, check: () => true }),
      },
    }));

    const covSetup = runtimeSetup({
      app: app({ id: "cov-app", machines: { cov: CovMachine, bare: BarePeer } }),
    });
    const covRef = actorRef(CovMachine, "c1");
    const covRun = await Story.app(covSetup, { id: "cov/run", fixtures: [], runRules: [] })
      .rules({ off: [CovMachine.rules.OffRule] })
      .ensure(covRef)
      .send(covRef, CovSubject.E.Step({}))
      .run();

    const cov = ruleCoverage([covRun]);
    // 4 non-off rules (SeenInv, UnseenState, SeenTurn, UnseenTurn) + UnplacedSlot's NeverPlacedRule; OffRule excluded.
    expect(cov.exercised).toBe(2);
    expect(cov.total).toBeGreaterThanOrEqual(4);
    expect(cov.entries.some((e) => e.rule === CovMachine.rules.OffRule["~rule"])).toBe(false);
    expect(cov.unseen.some((u) => u.rule === CovMachine.rules.UnseenState["~rule"])).toBe(true);
    expect(cov.unseen.some((u) => u.rule === CovMachine.rules.UnseenTurn["~rule"])).toBe(true);
    expect(cov.unseen.every((u) => u.reason.length > 0)).toBe(true);
    expect(cov.noRules).toContain("PendingCov/BarePeer");
    void UnplacedSlot;

    const clean = await stepperRuledUsual.run();
    expect(clean.end).toBeDefined();
    expect("checked" in rulesModule).toBe(false);
    expect("brokenOf" in rulesList).toBe(true);
    expect("broken" in (rulesList.runRules[0] ?? {})).toBe(true);
    expect("breachesOf" in rulesModule).toBe(false);
    expect("breaches" in rulesModule.oneStart).toBe(false);
  });

  it("NUMBER-12 ruled stepper passes while planted broken variant fails without expectBroken", async () => {
    const { BrokenStepperMachine, stepperRuledUsual } =
      await import("../../../fixtures/number-input/pending/stepper-rules.ts");

    await expect(stepperRuledUsual.run()).resolves.toBeDefined();

    await expect(
      Story.machine(BrokenStepperMachine, {
        id: "rules/planted-fail",
        props: { value: 5, min: 0, max: 20, step: 1 },
        runRules: [],
      })
        .send(Stepper.E.Typed({ text: "99" }))
        .run(),
    ).rejects.toThrow(StoryFailed);
  });
});
