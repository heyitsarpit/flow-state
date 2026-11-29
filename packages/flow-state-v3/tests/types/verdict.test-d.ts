import { Option } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import type * as Testing from "../../src/host/testing/index.ts";
import * as testing from "../../src/host/testing/index.ts";
import type { Evidence } from "../../src/host/inspect.ts";
import type { Trace, TraceRecord } from "../../src/host/trace.ts";
import { Stepper, StepperMachine } from "../../fixtures/number-input/machines/stepper.ts";
import { Pay, PayMachine } from "../../fixtures/services/shop/machines/pay.ts";
import { shopSetup } from "../../fixtures/shop/app.ts";
import { ShopFake } from "../../fixtures/services/shop/server/layer.ts";
import { Sensor } from "../../fixtures/home/machines/sensor.ts";
import { Pager, PagerMachine } from "../../fixtures/search/machines/pager.ts";
import { actorRef, type ActorRef, type FlowError, type PropsPatchOf } from "../../src/index.ts";

// Two-sided pins for the run verdict, PropertyTestFailed, FlowError.evidence, StoryScriptFault,
// runRules and ruleCoverage (Host R8, R11, R13, R14; Testing O1, O6; Rules O4, O5; Diagnostics O1).

type ShopDefs = typeof Pay;

declare const shopStory: Testing.Story<never, ShopDefs>;
declare const stepperStory: Testing.MachineStory<never, typeof Stepper>;
declare const shopRun: Testing.StoryRun<never, ShopDefs>;
declare const stepperRun: Testing.StoryRun<never, typeof Stepper>;
declare const shopSamples: Testing.Samples<ShopDefs>;
declare const flowError: FlowError;

type ToolingRule =
  | "UnusedWireRule"
  | "CleanupLeft"
  | "PromisePending"
  | "PublicationDrift"
  | "RuleThrew"
  | "TerminalLeft";

type SampleRules = ToolingRule | "HostRule" | "Shop/Pay.HasIntent";

describe("PropertyTestFailed keeps the Story's definitions on result.evidence (Testing O6, Host R14)", () => {
  it("extracts result.evidence typed by Story or MachineStory definitions, accepts Rule.broken async propertyTest, and refuses wrong fields", () => {
    /* oxlint-disable import/namespace -- Testing namespace resolves exported verdict types cleanly */
    type ShopPropFailed = Testing.PropertyTestFailed<typeof shopStory>;

    type StepperPropFailed = Testing.PropertyTestFailed<typeof stepperStory>;

    const evidenceOfShop = (e: ShopPropFailed) => e.result.evidence;
    const seedOfShop = (e: ShopPropFailed) => e.result.seed;
    const runsOfShop = (e: ShopPropFailed) => e.result.completedRuns;
    const failureSeedOfShop = (e: ShopPropFailed) => e.result.failures[0]?.seed;
    const failureStoryOfShop = (e: ShopPropFailed) => e.result.failures[0]?.story;

    expectTypeOf((e: ShopPropFailed) => e.result).returns.toEqualTypeOf<{
      readonly seed: number;
      readonly completedRuns: number;
      readonly failures: ReadonlyArray<Testing.Failure>;
      readonly evidence: typeof shopRun.evidence;
    }>();
    expectTypeOf(evidenceOfShop).returns.toEqualTypeOf<typeof shopRun.evidence>();
    expectTypeOf(seedOfShop).returns.toEqualTypeOf<number>();
    expectTypeOf(runsOfShop).returns.toEqualTypeOf<number>();
    expectTypeOf(failureSeedOfShop).returns.toEqualTypeOf<number | undefined>();
    expectTypeOf(failureStoryOfShop).returns.toEqualTypeOf<string | undefined>();

    const evidenceOfStepper = (error: StepperPropFailed) => error.result.evidence;

    expectTypeOf(evidenceOfStepper).returns.toEqualTypeOf<typeof stepperRun.evidence>();

    // @ts-expect-error Testing O6: PropertyTestFailed.result rejects unrelated fields
    const badField = (e: Testing.PropertyTestFailed<typeof shopStory>) => e.result.nope;
    void badField;

    const noneShop: ReadonlyArray<Testing.Broken<"ShopProp">> = [];

    const propCheck = testing.propertyTest(shopSamples, {
      profile: "usual",
      properties: [
        {
          rule: "ShopProp" as const,
          broken: (run) => {
            void run;

            return noneShop;
          },
        },
      ],
      seeds: [1],
    });

    const completed = propCheck.then((report) => report.completedRuns);
    expectTypeOf(completed).toEqualTypeOf<Promise<number>>();
  });
});

describe("FlowError.evidence (Diagnostics O1)", () => {
  it("carries Option<ReadonlyArray<Evidence>> and lets user snippets read it with no annotation", () => {
    expectTypeOf(flowError.evidence).toEqualTypeOf<Option.Option<ReadonlyArray<Evidence>>>();

    // Zero-annotation user snippet reading FlowError.evidence.
    const hasEvidence = (e: FlowError) => Option.isSome(e.evidence);
    expectTypeOf(hasEvidence).returns.toEqualTypeOf<boolean>();

    // @ts-expect-error Diagnostics O1: misspelt field on FlowError is refused
    void flowError.evidences;
  });
});

describe("Verdict, Broken, Expect and verdictOf closed union (Host R8, R11, Rules O4)", () => {
  it("types Verdict, Broken, Expect and verdictOf over the closed rule union", () => {
    /* oxlint-disable import/namespace -- Testing namespace resolves exported verdict types cleanly */
    type PayBroken = Testing.Broken<SampleRules>;

    type HostBroken = Testing.Broken<"HostRule">;

    type PayVerdict = Testing.Verdict<SampleRules>;

    type PayExpect = Testing.Expect<SampleRules>;

    type HorizonType = Testing.Horizon;

    expectTypeOf<PayBroken>().toEqualTypeOf<{
      readonly rule: SampleRules;
      readonly step: number;
      readonly tab: Testing.TabOpen;
      readonly at: string;
      readonly evidence: ReadonlyArray<TraceRecord>;
      readonly summary: string;
    }>();

    expectTypeOf<PayVerdict["broken"]>().toEqualTypeOf<ReadonlyArray<PayBroken>>();
    expectTypeOf<PayVerdict["neverBroke"]>().toEqualTypeOf<ReadonlyArray<SampleRules>>();
    expectTypeOf<PayVerdict["unfinished"]>().toEqualTypeOf<Option.Option<"Turns" | "Settle">>();
    expectTypeOf<PayVerdict["inconclusive"]>().toEqualTypeOf<Option.Option<HorizonType>>();

    // Zero-annotation where predicate on Expect<R>.
    const narrowedExpect: PayExpect = {
      rule: "HostRule",
      step: 1,
      where: (b) => b.step === 1 && b.rule === "HostRule",
    };

    expectTypeOf(narrowedExpect.rule).toEqualTypeOf<SampleRules>();

    expectTypeOf<PayExpect>().toEqualTypeOf<{
      readonly rule: SampleRules;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- Host R11 public Expect option shape allows omitting step, actor, or where
      readonly step?: number;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- Host R11 public Expect option shape
      readonly actor?: ActorRef;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- Host R11 public Expect option shape
      readonly where?: (b: PayBroken) => boolean;
    }>();

    const noneHost: ReadonlyArray<HostBroken> = [];

    type HostRunIndex = Testing.RunIndex;

    type HostRule<R extends string> = Testing.Rule<R>;

    const customRule: HostRule<"HostRule"> = {
      rule: "HostRule",
      broken: (run, index) => {
        void run;
        void index;

        return noneHost;
      },
    };

    expectTypeOf<Parameters<typeof customRule.broken>>().toEqualTypeOf<
      [run: Testing.StoryRun, index: HostRunIndex]
    >();

    const judged = testing.verdictOf(shopRun, [customRule], { expectBroken: [], off: [] });

    expectTypeOf(
      testing.verdictOf(shopRun, [customRule], { expectBroken: [], off: [] }),
    ).toEqualTypeOf<Testing.Verdict<ToolingRule | "HostRule">>();
    expectTypeOf(judged.neverBroke).toEqualTypeOf<ReadonlyArray<ToolingRule | "HostRule">>();

    const acceptExpect = (expected: Testing.Expect<SampleRules>) => expected;

    expectTypeOf(acceptExpect({ rule: "HostRule" })).toEqualTypeOf<Testing.Expect<SampleRules>>();

    // @ts-expect-error Host R8: an unlisted rule id is refused in Expect
    void acceptExpect({ rule: "UnlistedRule" });

    // @ts-expect-error Host R8: verdictOf switch rejects an unlisted rule id
    void testing.verdictOf(shopRun, [customRule], { expectBroken: [], off: ["Nope"] });
  });
});

describe("StoryScriptFault and StoryFailed (Host R8, R9)", () => {
  it("renames script faults to StoryScriptFault and carries verdict and run on StoryFailed", () => {
    /* oxlint-disable import/namespace -- Testing namespace resolves exported verdict types cleanly */
    type ScriptFault = Testing.StoryScriptFault;

    type AnyVerdict = Testing.Verdict;

    expectTypeOf<ScriptFault["problem"]>().toEqualTypeOf<string>();
    expectTypeOf<ScriptFault["step"]>().toEqualTypeOf<Option.Option<number>>();
    expectTypeOf<ScriptFault["now"]>().toEqualTypeOf<Option.Option<number>>();
    expectTypeOf<ScriptFault["trace"]>().toEqualTypeOf<Option.Option<Trace>>();

    expectTypeOf<Testing.StoryFailed["verdict"]>().toEqualTypeOf<AnyVerdict>();
    expectTypeOf<Testing.StoryFailed["run"]>().toEqualTypeOf<Testing.StoryRun>();
  });
});

describe("runRules on Story.app, Story.machine, Story.fragment and props preservation (Host R8, Testing O1)", () => {
  it("requires runRules across all three Story constructors and preserves MachineStory props step typing", () => {
    /* oxlint-disable import/namespace -- Testing namespace resolves exported verdict types cleanly */
    const appStory = testing.Story.app(shopSetup, {
      id: "types/shop-run-rules",
      fixtures: [ShopFake],
      runRules: [],
    });

    expectTypeOf(appStory.id).toEqualTypeOf<string>();

    const pagerStory = testing.Story.machine(PagerMachine, {
      id: "types/pager-run-rules",
      props: { total: 3 },
      runRules: [],
    });

    expectTypeOf<Parameters<typeof pagerStory.props>[0]>().toEqualTypeOf<
      PropsPatchOf<typeof Pager>
    >();
    expectTypeOf(pagerStory.props({ size: 1 }).checkpoint("one").id).toEqualTypeOf<string>();

    // @ts-expect-error Host R8: misspelt runRulez option on Story.machine is refused
    void testing.Story.machine(StepperMachine, { id: "types/bad-opt", runRules: [], runRulez: [] });

    void testing.Story.machine(PagerMachine, {
      id: "types/bad-prop",
      // @ts-expect-error Testing O1: wrong prop value type is refused alongside Story.machine runRules
      props: { total: "3" },
      runRules: [],
    });

    // @ts-expect-error Testing O1: unknown prop key in .props() step is refused
    void pagerStory.props({ count: 1 });

    const fragStory = testing.Story.fragment(Sensor, {
      id: "types/sensor-run-rules",
      runRules: [],
    });

    expectTypeOf(fragStory.leave).returns.toEqualTypeOf<typeof fragStory>();

    void appStory.rules({ off: "all" });

    const RuledPay = PayMachine.rules(({ S }) => ({
      invariants: { HasPay: { in: S.IDLE, check: () => true } },
    }));

    const payActor = actorRef(PayMachine, "p1");

    const payExpectStory = appStory.rules({
      expectBroken: [
        {
          rule: RuledPay.rules.HasPay,
          step: 1,
          actor: payActor,
          where: (b) => b.step === 1 && b.at.includes("Shop/Pay"),
        },
      ],
    });

    expectTypeOf(payExpectStory.id).toEqualTypeOf<string>();

    type AnyVerdictRule = Testing.Rule;

    expectTypeOf<Pick<Parameters<typeof testing.Story.app>[1], "runRules">>().toEqualTypeOf<{
      readonly runRules: ReadonlyArray<AnyVerdictRule>;
    }>();
    expectTypeOf<Pick<Parameters<typeof testing.Story.machine>[1], "runRules">>().toEqualTypeOf<{
      readonly runRules: ReadonlyArray<AnyVerdictRule>;
    }>();
    expectTypeOf<Pick<Parameters<typeof testing.Story.fragment>[1], "runRules">>().toEqualTypeOf<{
      readonly runRules: ReadonlyArray<AnyVerdictRule>;
    }>();

    void testing.Story.app(shopSetup, {
      id: "types/app-undef",
      fixtures: [ShopFake],
      // @ts-expect-error Host R8: Story.app rejects runRules: undefined
      runRules: undefined,
    });
    // @ts-expect-error Host R8: Story.machine rejects runRules: undefined
    void testing.Story.machine(StepperMachine, { id: "types/m-undef", runRules: undefined });
    // @ts-expect-error Host R8: Story.fragment rejects runRules: undefined
    void testing.Story.fragment(Sensor, { id: "types/f-undef", runRules: undefined });
  });

  it("exposes ruleCoverage with expected and off lists replacing checked (Rules O4, O5)", () => {
    /* oxlint-disable import/namespace -- testing namespace checks exported ruleCoverage contract */
    expectTypeOf(testing.ruleCoverage([shopRun])).toEqualTypeOf<{
      readonly exercised: number;
      readonly total: number;
      readonly entries: ReadonlyArray<{
        readonly rule: string;
        readonly at: string;
        readonly seen: number;
        readonly status: "checked" | "expected";
      }>;
      readonly unseen: ReadonlyArray<{
        readonly rule: string;
        readonly at: string;
        readonly reason: string;
      }>;
      readonly off: ReadonlyArray<string>;
      readonly noRules: ReadonlyArray<string>;
    }>();

    // @ts-expect-error Rules O5: ruleCoverage rejects a single StoryRun outside an array
    void testing.ruleCoverage(shopRun);
  });
});
