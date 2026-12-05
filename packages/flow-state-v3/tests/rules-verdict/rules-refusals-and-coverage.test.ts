import { Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import {
  actorRef,
  app,
  definition,
  Flow,
  FlowError,
  type Machine,
  machine,
  rules,
  runtimeSetup,
  subroutine,
  trait,
} from "../../src/index.ts";
import { ruleCoverage, Story, StoryFailed } from "../../src/host/testing/index.ts";
import { findingsOf } from "../../src/host/internals.ts";
import { Stepper } from "../../fixtures/number-input/machines/stepper.ts";
import { stepperRuledUsual } from "../../fixtures/number-input/stories/stepper.ts";
import { probesUsual } from "../../fixtures/home/stories/fragments.ts";
import { runRules } from "../../fixtures/rules.ts";
import * as rulesModule from "../rules/rules.ts";
import { loose } from "../../src/test/loose.ts";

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

describe("Types R9, I13, R11: construction refusals never throw from .rules()", () => {
  it("refuses RuleNameTwice, InvalidName ('constructor' & 'rules'), RulesEmpty, RulesWrongSubject, empty/duplicate terminals and unknown keys as Refused findings", async () => {
    const base = machine(Stepper, ({ S }) => ({ default: S.IDLE }));
    const OtherDef = definition({ id: "RulesTest/Other", states: ["A"], events: {} });
    const foreignRules = rules(OtherDef, () => ({ invariants: { Foreign: () => true } }));
    const foreignArg: Parameters<typeof base.rules>[0] = loose(foreignRules);

    const dupAcross = base.rules(() =>
      loose({
        invariants: { Same: () => true },
        turns: { Same: () => true },
      }),
    );

    const badCtor = base.rules(() => loose({ invariants: { constructor: () => true } }));
    const badRulesName = base.rules(() => loose({ invariants: { rules: () => true } }));
    const empty = base.rules(() => loose({}));
    const wrongSubj = base.rules(foreignArg);
    const emptyTerminals = base.rules(() => loose({ terminals: [] }));
    const dupTerminals = base.rules(({ S }) => ({ terminals: [S.IDLE, S.IDLE] }));
    const unknownKey = base.rules(() => loose({ invariants: { Ok: () => true }, chek: true }));

    const reasonsOf = (m: Machine<typeof Stepper>) =>
      findingsOf(m).map((f) => (f.code === "InvalidConfiguration" ? f.details.reason : f.code));

    expect(reasonsOf(dupAcross)).toContain("RuleNameTwice");
    expect(reasonsOf(badCtor)).toContain("InvalidName");
    expect(reasonsOf(badRulesName)).toContain("InvalidName");
    expect(reasonsOf(empty)).toContain("RulesEmpty");
    expect(reasonsOf(wrongSubj)).toContain("RulesWrongSubject");
    expect(
      findingsOf(emptyTerminals).some(
        (f) => f.code === "InvalidConfiguration" && f.details.reason === "MissingField",
      ),
    ).toBe(true);
    expect(
      findingsOf(dupTerminals).some(
        (f) => f.code === "InvalidConfiguration" && f.details.reason === "DuplicateName",
      ),
    ).toBe(true);
    expect(reasonsOf(unknownKey)).toContain("UnknownField");

    // B6: throwing getters inside `.rules(() => obj)` refuse cleanly via construction findings (never throw synchronously).
    const throwingTop = base.rules(() =>
      loose({
        get invariants() {
          throw new Error("getter-top-boom");
        },
      }),
    );

    expect(
      findingsOf(throwingTop).some((f) => f.code === "Defect" && f.details.reason === "ReadThrew"),
    ).toBe(true);

    const throwingNested = base.rules(() =>
      loose({
        invariants: {
          get Inner() {
            throw new Error("getter-nested-boom");
          },
        },
      }),
    );

    expect(
      findingsOf(throwingNested).some(
        (f) => f.code === "Defect" && f.details.reason === "ReadThrew",
      ),
    ).toBe(true);

    const BaseTrait = trait({ id: "RefuseTrait/Base", hostEvents: {}, memory: {} }, () => ({}));

    const throwingTrait = BaseTrait.rules(() =>
      loose({
        invariants: {
          get Boom() {
            throw new Error("getter-trait-boom");
          },
        },
      }),
    );

    expect(
      findingsOf(throwingTrait).some(
        (f) => f.code === "Defect" && f.details.reason === "ReadThrew",
      ),
    ).toBe(true);

    // `trait` invariant object with invalid key reports the actual unknown key, and starting a runtime turns Defect into FlowError.
    const badTraitObj = BaseTrait.rules(() => loose({ invariants: { BadObj: { bogus: 1 } } }));
    expect(findingsOf(badTraitObj).some((f) => f.path.includes("bogus"))).toBe(true);

    // Trapped callable Proxy turns Proxy trap throws into Defect ReadThrew (never WrongKind); turn record with literal ~invalidSpec key reports UnknownField; `.rules()` on a Refused fragment keeps prior findings.
    const trappedFn = new Proxy(() => true, {
      has() {
        throw new Error("fn-proxy-trap");
      },
    });

    const trappedFnArg = loose(trappedFn);
    const trappedTop = base.rules(trappedFnArg);
    expect(
      findingsOf(trappedTop).some((f) => f.code === "Defect" && f.details.reason === "ReadThrew"),
    ).toBe(true);
    const trappedInv = base.rules(() => ({ invariants: { Trapped: loose(trappedFn) } }));
    expect(
      findingsOf(trappedInv).some((f) => f.code === "Defect" && f.details.reason === "ReadThrew"),
    ).toBe(true);

    const keyTurn = base.rules(({ E, turn }) =>
      loose({
        turns: { LitKey: turn(loose({ "~invalidSpec": 1, on: E.Press, check: () => true })) },
      }),
    );

    expect(
      findingsOf(keyTurn).some(
        (f) =>
          f.code === "InvalidConfiguration" &&
          f.details.reason === "UnknownField" &&
          f.path.includes("~invalidSpec"),
      ),
    ).toBe(true);

    const refusedMachine = machine(Stepper, () => loose({})).rules(() => ({
      invariants: { Ok: () => true },
    }));

    expect(
      findingsOf(refusedMachine).some(
        (f) => f.code === "InvalidConfiguration" && f.details.reason === "MissingDefault",
      ),
    ).toBe(true);

    await expect(
      (async () =>
        Story.app(
          runtimeSetup({ app: app({ id: "throwing-top-app", machines: { m: throwingTop } }) }),
          {
            id: "throwing/top",
            fixtures: [],
            runRules: [],
          },
        ).run())(),
    ).rejects.toThrow(FlowError);
  });

  it("B1: standalone rules(Machine, build) attaches to a Machine and judges at runtime", async () => {
    const StepDef = definition({
      id: "RulesTest/FromMachineDef",
      states: ["IDLE", "MOVED"],
      events: { Move: {} },
    });

    const Bare = machine(StepDef, ({ S }) => ({
      default: S.IDLE,
      states: { IDLE: { on: { Move: S.MOVED } }, MOVED: {} },
    }));

    const sharedOnMachine = rules(Bare, ({ S }) => ({
      invariants: {
        StayIdle: ({ state }) => S.IDLE.is(state),
      },
    }));

    const RuledFromMachine = Bare.rules(sharedOnMachine);
    const ref = actorRef(RuledFromMachine, "m1");

    const mSetup = runtimeSetup({
      app: app({ id: "rules-from-machine-app", machines: { m: RuledFromMachine } }),
    });

    expect(
      await Story.app(mSetup, { id: "rules/from-machine-ok", fixtures: [], runRules })
        .ensure(ref)
        .run(),
    ).toBeDefined();

    await expect(
      Story.app(mSetup, { id: "rules/from-machine-fail", fixtures: [], runRules })
        .ensure(ref)
        .send(ref, StepDef.E.Move({}))
        .run(),
    ).rejects.toThrow(StoryFailed);
  });
});

describe("Rules V4 & V7: ruleCoverage, NUMBER-12 declared rules, broken/brokenOf rename, and checked removal", () => {
  it("counts exercised subjects, sums fragment placements, reports unseen UnplacedSlot, excludes off, marks expected, lists noRules, and renames breaches -> broken", async () => {
    const fixturesRules = await import("../../fixtures/rules.ts");

    const BarePeer = machine(
      definition({ id: "CoverageTest/BarePeer", states: ["A"], events: {} }),
      ({ S }) => ({ default: S.A }),
    );

    const UnplacedSlot = trait(
      { id: "CoverageTest/UnplacedSlot", hostEvents: {}, memory: {} },
      () => ({}),
    ).rules(() => ({ invariants: { NeverPlacedRule: () => true } }));

    const ProbeTrait = trait(
      {
        id: "CoverageTest/Probe",
        hostEvents: { Ping: {} },
        memory: { id: Flow.input(Schema.String) },
      },
      () => ({ on: { Ping: {} } }),
    ).rules(({ E, turn }) => ({
      turns: { ProbePing: turn({ on: E.Ping, check: () => true }) },
    }));

    const CovSubject = definition({
      id: "CoverageTest/Subject",
      states: ["READY", "UNVISITED", { NESTED: UnplacedSlot }],
      events: { Step: {}, NeverSent: {}, AddProbe: { id: Schema.String }, PingAll: {} },
      memory: {
        items: Flow.initial(Schema.Array(Schema.Struct({ id: Schema.String })), []),
      },
      traits: { probes: ProbeTrait.each({ of: "items", by: "id", max: 4 }) },
    });

    const CovMachine = machine(CovSubject, ({ S, E }) => ({
      default: S.READY,
      traits: { probes: { input: ({ item }) => ({ id: item.id }) } },
      on: {
        AddProbe: {
          updateMemory: ({ event, memory }) => ({ items: [...memory.items, { id: event.id }] }),
        },
        PingAll: { raise: [E.probes.Ping] },
      },
      states: {
        READY: { on: { Step: S.READY } },
        UNVISITED: { on: { NeverSent: S.UNVISITED } },
        NESTED: { on: {} },
      },
    })).rules(({ S, E, turn }) => ({
      invariants: {
        SeenInv: { in: S.READY, check: () => true },
        UnseenState: { in: S.UNVISITED, check: () => true },
        ExpectedInv: { in: S.READY, check: () => false },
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

    const covRun = await Story.app(covSetup, { id: "cov/run", fixtures: [], runRules })
      .rules({
        expectBroken: [CovMachine.rules.ExpectedInv],
        off: [CovMachine.rules.OffRule],
      })
      .ensure(covRef)
      .send(covRef, CovSubject.E.AddProbe({ id: "p1" }))
      .send(covRef, CovSubject.E.AddProbe({ id: "p2" }))
      .send(covRef, CovSubject.E.PingAll({}))
      .send(covRef, CovSubject.E.Step({}))
      .run();

    const cov = ruleCoverage([covRun]);
    // 4 exercised (SeenInv, SeenTurn, ExpectedInv, ProbePing across p1+p2=2); OffRule excluded from total.
    expect(cov.exercised).toBe(4);
    expect(cov.total).toBe(7);
    expect(cov.off).toContain(CovMachine.rules.OffRule["~rule"]);
    expect(cov.entries.some((e) => e.rule === CovMachine.rules.OffRule["~rule"])).toBe(false);
    expect(cov.entries.find((e) => e.rule === CovMachine.rules.ExpectedInv["~rule"])?.status).toBe(
      "expected",
    );

    // Fragment placement coverage: one entry per placement summing all copies (p1 + p2 = 2).
    const probeEntries = cov.entries.filter(
      (e) =>
        e.rule === ProbeTrait.rules.ProbePing["~rule"] && e.at === "CoverageTest/Subject/probes",
    );

    expect(probeEntries).toHaveLength(1);
    expect(probeEntries[0]?.seen).toBe(2);

    // Unseen rules report UnseenState, UnseenTurn, and UnplacedSlot with reasons.
    expect(cov.unseen.some((u) => u.rule === CovMachine.rules.UnseenState["~rule"])).toBe(true);
    expect(cov.unseen.some((u) => u.rule === CovMachine.rules.UnseenTurn["~rule"])).toBe(true);
    expect(cov.unseen.some((u) => u.rule === UnplacedSlot.rules.NeverPlacedRule["~rule"])).toBe(
      true,
    );
    expect(cov.unseen.every((u) => u.reason.length > 0)).toBe(true);
    expect(cov.noRules).toContain("CoverageTest/BarePeer");

    // Fixture placement aggregation once promoted: `Home/Room/probes` aggregates across probesUsual sensors.
    const homeRun = await probesUsual.run();
    const homeCov = ruleCoverage([homeRun]);
    expect(
      homeCov.entries.some(
        (e) => e.at === "Home/Room/probes" && e.rule === "Home/Sensor.PausedStays" && e.seen === 3,
      ),
    ).toBe(true);

    // B3: Story.fragment coverage records exercised counts on standalone fragment runs, and placed slots with unvisited states report UnseenState (never UnplacedSlot).
    const StandaloneFrag = subroutine(
      {
        id: "CoverageTest/StandaloneSub",
        states: ["OPEN", "CLOSED"],
        default: "OPEN",
        hostEvents: { Ping: {} },
      },
      ({ S }) => ({
        states: {
          OPEN: { on: { Ping: S.OPEN } },
          CLOSED: {},
        },
      }),
    ).rules(({ S, E, turn }) => ({
      invariants: {
        OpenInv: { in: S.OPEN, check: () => true },
        ClosedInv: { in: S.CLOSED, check: () => true },
      },
      turns: {
        OnPing: turn({ on: E.Ping, check: () => true }),
      },
    }));

    const fragRun = await Story.fragment(StandaloneFrag, { id: "cov/standalone-sub", runRules })
      .enter({})
      .send(StandaloneFrag.E.Ping({}))
      .run();

    const fragCov = ruleCoverage([fragRun]);
    expect(fragCov.exercised).toBe(2);
    expect(fragCov.total).toBe(3);
    expect(
      fragCov.unseen
        .find((u) => u.rule === StandaloneFrag.rules.ClosedInv["~rule"])
        ?.reason.startsWith("UnseenState:"),
    ).toBe(true);

    const HostedSubDef = definition({
      id: "CoverageTest/HostedSubHost",
      states: [{ IN: StandaloneFrag }],
      events: { Ping: {} },
    });

    const HostedSubHost = machine(HostedSubDef, ({ S, E }) => ({
      default: S.IN,
      states: { IN: { on: { Ping: { raise: [E.IN.Ping] } } } },
    }));

    const hostSubRef = actorRef(HostedSubHost, "h1");

    const hostedSubRun = await Story.app(
      runtimeSetup({ app: app({ id: "cov-hosted-sub", machines: { h: HostedSubHost } }) }),
      { id: "cov/hosted-sub", fixtures: [], runRules },
    )
      .ensure(hostSubRef)
      .send(hostSubRef, HostedSubDef.E.Ping({}))
      .run();

    const hostedCov = ruleCoverage([hostedSubRun]);
    expect(
      hostedCov.unseen
        .find((u) => u.rule === StandaloneFrag.rules.ClosedInv["~rule"])
        ?.reason.startsWith("UnseenState:"),
    ).toBe(true);

    // Off in run 1 + active-unseen in run 2 keeps rule in unseen without duplicating into cov.off.
    const offClosedRun = await Story.fragment(StandaloneFrag, { id: "cov/off-closed", runRules })
      .rules({ off: [StandaloneFrag.rules.ClosedInv] })
      .enter({})
      .run();

    const mixedOffCov = ruleCoverage([offClosedRun, fragRun]);
    expect(mixedOffCov.unseen.some((u) => u.rule === StandaloneFrag.rules.ClosedInv["~rule"])).toBe(
      true,
    );
    expect(mixedOffCov.off).not.toContain(StandaloneFrag.rules.ClosedInv["~rule"]);

    // User machine whose id literally starts with "Story/" is never conflated with Story.fragment stand-ins.
    const UserNamedStoryDef = definition({
      id: "Story/UserCustom",
      states: [{ IN: StandaloneFrag }],
      events: {},
    });

    const UserNamedStoryHost = machine(UserNamedStoryDef, ({ S }) => ({ default: S.IN }));

    const userNamedRun = await Story.app(
      runtimeSetup({ app: app({ id: "cov-story-prefix", machines: { u: UserNamedStoryHost } }) }),
      { id: "cov/story-prefix", fixtures: [], runRules },
    )
      .ensure(actorRef(UserNamedStoryHost, "u1"))
      .run();

    const userNamedCov = ruleCoverage([userNamedRun]);
    expect(userNamedCov.noRules).toContain("Story/UserCustom");
    expect(userNamedCov.entries.some((e) => e.at === "Story/UserCustom/IN")).toBe(true);

    const clean = await stepperRuledUsual.run();
    expect(clean.end).toBeDefined();
    const firstOracle = rulesModule.rules[0];
    expect(firstOracle).toBeDefined();
    expect("checked" in rulesModule).toBe(false);
    expect("brokenOf" in rulesModule).toBe(true);
    expect("breachesOf" in rulesModule).toBe(false);
    expect("breaches" in (firstOracle ?? {})).toBe(false);
    expect("broken" in (firstOracle ?? {})).toBe(true);
    expect(fixturesRules.runRules.length).toBeGreaterThan(0);
    expect(Object.keys(fixturesRules.runRules[0] ?? {})).toContain("broken");
  });

  it("NUMBER-12 ruled stepper passes while planted broken variant fails without expectBroken", async () => {
    const BrokenStepper = makeBrokenStepper();

    expect(await stepperRuledUsual.run()).toBeDefined();

    await expect(
      Story.machine(BrokenStepper, {
        id: "rules/planted-fail",
        props: { value: 5, min: 0, max: 20, step: 1 },
        runRules,
      })
        .send(Stepper.E.Typed({ text: "99" }))
        .run(),
    ).rejects.toThrow(StoryFailed);
  });
});
