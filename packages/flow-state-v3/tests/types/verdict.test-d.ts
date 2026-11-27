import { Option } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import type * as Testing from "../../src/host/testing/index.ts";
import * as testing from "../../src/host/testing/index.ts";
import type { Evidence } from "../../src/host/inspect.ts";
import type { Trace, TraceRecord } from "../../src/host/trace.ts";
import { Stepper, StepperMachine } from "../../fixtures/number-input/machines/stepper.ts";
import type { Pay } from "../../fixtures/services/shop/machines/pay.ts";
import { shopSetup } from "../../fixtures/shop/app.ts";
import { ShopFake } from "../../fixtures/services/shop/server/layer.ts";
import { Sensor } from "../../fixtures/home/machines/sensor.ts";
import { Pager, PagerMachine } from "../../fixtures/search/machines/pager.ts";
import type { ActorRef, FlowError, PropsPatchOf } from "../../src/index.ts";

// Two-sided pins for the run verdict, PropertyTestFailed, FlowError.evidence, StoryScriptFault,
// runRules and ruleCoverage (Host R8, R11, R13, R14; Testing O1, O6; Rules O4, O5; Diagnostics O1).
// Limit pins sit under a directive that the build deletes once the word types; permanent refusals
// stay beside an exact positive.

type ShopDefs = typeof Pay;

declare const shopStory: Testing.Story<never, ShopDefs>;
declare const stepperStory: Testing.MachineStory<never, typeof Stepper>;
declare const shopRun: Testing.StoryRun<never, ShopDefs>;
declare const stepperRun: Testing.StoryRun<never, typeof Stepper>;
declare const flowError: FlowError;

type ToolingRule =
  | "UnusedWireRule"
  | "CleanupLeft"
  | "PublicationDrift"
  | "RuleThrew"
  | "TerminalLeft";

type SampleRules = ToolingRule | "HostRule" | "Shop/Pay.HasIntent";

describe("PropertyTestFailed keeps the Story's definitions on result.evidence (Testing O6, Host R14)", () => {
  it("extracts result.evidence typed by Story or MachineStory definitions, never AnyDefinition or wrong fields", () => {
    /* oxlint-disable flow-state/paired-refusals -- limit pins: PropertyTestFailed awaits build */
    // @ts-expect-error Testing O6: PropertyTestFailed<typeof story> is unbuilt; delete this line when it types
    type ShopPropFailed = Testing.PropertyTestFailed<typeof shopStory>;

    // @ts-expect-error Testing O6: PropertyTestFailed<typeof MachineStory> is unbuilt; delete this line when it types
    type StepperPropFailed = Testing.PropertyTestFailed<typeof stepperStory>;

    const evidenceOfShop = (error: ShopPropFailed) => error.result.evidence;

    expectTypeOf(evidenceOfShop).returns.toEqualTypeOf<typeof shopRun.evidence>();

    const evidenceOfStepper = (error: StepperPropFailed) => error.result.evidence;

    expectTypeOf(evidenceOfStepper).returns.toEqualTypeOf<typeof stepperRun.evidence>();

    // @ts-expect-error Testing O6: PropertyTestFailed.result rejects unrelated fields; delete this line when it types
    const badField = (e: Testing.PropertyTestFailed<typeof shopStory>) => e.result.nope;
    void badField;
  });
});

describe("FlowError.evidence (Diagnostics O1)", () => {
  it("carries Option<ReadonlyArray<Evidence>> and lets user snippets read it with no annotation", () => {
    /* oxlint-disable flow-state/paired-refusals -- limit pins: FlowError.evidence awaits build */
    // @ts-expect-error Diagnostics O1: FlowError.evidence is unbuilt; delete this line when it types
    expectTypeOf(flowError.evidence).toEqualTypeOf<Option.Option<ReadonlyArray<Evidence>>>();

    // Zero-annotation user snippet reading FlowError.evidence.
    // @ts-expect-error Diagnostics O1: FlowError.evidence is unbuilt; delete this line when it types
    const hasEvidence = (e: FlowError) => Option.isSome(e.evidence);
    expectTypeOf(hasEvidence).returns.toEqualTypeOf<boolean>();

    // @ts-expect-error Diagnostics O1: misspelt field on FlowError is refused
    void flowError.evidences;
  });
});

describe("Verdict, Broken, Expect and verdictOf closed union (Host R8, R11, Rules O4)", () => {
  it("types Verdict, Broken, Expect and verdictOf over the closed rule union", () => {
    /* oxlint-disable flow-state/paired-refusals, import/namespace -- limit pins: each exact positive sits under a directive the build deletes when it types */
    // @ts-expect-error Host R8: Broken<R> is unbuilt; delete this line when it types
    type PayBroken = Testing.Broken<SampleRules>;

    // @ts-expect-error Host R8: Broken<"HostRule"> is unbuilt; delete this line when it types
    type HostBroken = Testing.Broken<"HostRule">;

    // @ts-expect-error Host R8: Verdict<R> is unbuilt; delete this line when it types
    type PayVerdict = Testing.Verdict<SampleRules>;

    // @ts-expect-error Host R11: Expect<R> is unbuilt; delete this line when it types
    type PayExpect = Testing.Expect<SampleRules>;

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
    expectTypeOf<PayVerdict["inconclusive"]>().toEqualTypeOf<Option.Option<string>>();

    // Zero-annotation where predicate on Expect<R>.
    const narrowedExpect: PayExpect = {
      rule: "HostRule",
      step: 1,
      // @ts-expect-error Host R11: Expect.where param awaits Expect; delete this line when it types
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

    const customRule = {
      rule: "HostRule" as const,
      broken: (run: Testing.StoryRun) => {
        void run;

        return noneHost;
      },
    };

    // @ts-expect-error Host R8: verdictOf is unbuilt; delete this line when it types
    const judged = testing.verdictOf(shopRun, [customRule], { expectBroken: [], off: [] });

    expectTypeOf(judged.neverBroke).toEqualTypeOf<ReadonlyArray<ToolingRule | "HostRule">>();

    // @ts-expect-error Host R8: an unlisted rule id is refused in Expect
    const wrongExpect: Testing.Expect<SampleRules> = { rule: "UnlistedRule" };
    void wrongExpect;

    // @ts-expect-error Host R8: verdictOf switch rejects an unlisted rule id; delete line if needed before verdictOf types
    void testing.verdictOf(shopRun, [customRule], { expectBroken: [], off: ["Nope"] });
  });
});

describe("StoryScriptFault and StoryFailed (Host R8, R9)", () => {
  it("renames script faults to StoryScriptFault and carries verdict and run on StoryFailed", () => {
    /* oxlint-disable flow-state/paired-refusals -- limit pins: exact checks activate once StoryScriptFault and StoryFailed land */
    // @ts-expect-error Host R8: StoryScriptFault is unbuilt; delete this line when it types
    type ScriptFault = Testing.StoryScriptFault;

    // @ts-expect-error Host R8: Verdict<string> is unbuilt; delete this line when it types
    type AnyVerdict = Testing.Verdict<string>;

    expectTypeOf<ScriptFault["problem"]>().toEqualTypeOf<string>();
    expectTypeOf<ScriptFault["step"]>().toEqualTypeOf<Option.Option<number>>();
    expectTypeOf<ScriptFault["now"]>().toEqualTypeOf<Option.Option<number>>();
    expectTypeOf<ScriptFault["trace"]>().toEqualTypeOf<Option.Option<Trace>>();

    // @ts-expect-error Host R8: StoryFailed.verdict is unbuilt; delete this line when it types
    expectTypeOf<Testing.StoryFailed["verdict"]>().toEqualTypeOf<AnyVerdict>();
    // @ts-expect-error Host R8: StoryFailed.run is unbuilt; delete this line when it types
    expectTypeOf<Testing.StoryFailed["run"]>().toEqualTypeOf<Testing.StoryRun>();
  });
});

describe("runRules on Story.app, Story.machine, Story.fragment and props preservation (Host R8, Testing O1)", () => {
  it("requires runRules across all three Story constructors and preserves MachineStory props step typing", () => {
    /* oxlint-disable flow-state/paired-refusals, import/namespace -- limit pins: unbuilt runRules and .rules are pinned per line */
    const appStory = testing.Story.app(shopSetup, {
      id: "types/shop-run-rules",
      fixtures: [ShopFake],
      // @ts-expect-error Host R8: runRules on Story.app is unbuilt; delete this line when it types
      runRules: [],
    });

    expectTypeOf(appStory.id).toEqualTypeOf<string>();

    const pagerStory = testing.Story.machine(PagerMachine, {
      id: "types/pager-run-rules",
      props: { total: 3 },
      // @ts-expect-error Host R8: runRules on Story.machine with props is unbuilt; delete this line when it types
      runRules: [],
    });

    expectTypeOf<Parameters<typeof pagerStory.props>[0]>().toEqualTypeOf<
      PropsPatchOf<typeof Pager>
    >();
    expectTypeOf(pagerStory.props({ size: 1 }).checkpoint("one").id).toEqualTypeOf<string>();

    // @ts-expect-error Host R8: misspelt runRulez option on Story.machine is refused
    void testing.Story.machine(StepperMachine, { id: "types/bad-opt", runRulez: [] });

    // @ts-expect-error Testing O1: wrong prop value type is refused alongside Story.machine props
    void testing.Story.machine(PagerMachine, { id: "types/bad-prop", props: { total: "3" } });

    // @ts-expect-error Testing O1: unknown prop key in .props() step is refused
    void pagerStory.props({ count: 1 });

    const fragStory = testing.Story.fragment(Sensor, {
      id: "types/sensor-run-rules",
      // @ts-expect-error Host R8: runRules on Story.fragment is unbuilt; delete this line when it types
      runRules: [],
    });

    expectTypeOf(fragStory.leave).returns.toEqualTypeOf<typeof fragStory>();

    // @ts-expect-error Rules O4: .rules({ off: "all" }) on Story is unbuilt; delete this line when it types
    void appStory.rules({ off: "all" });

    // @ts-expect-error Host R8: Story.app options must require runRules; delete this line when it types
    expectTypeOf<Parameters<typeof testing.Story.app>[1]>().toExtend<{
      readonly runRules: ReadonlyArray<unknown>;
    }>();
    // @ts-expect-error Host R8: Story.machine options must require runRules; delete this line when it types
    expectTypeOf<Parameters<typeof testing.Story.machine>[1]>().toExtend<{
      readonly runRules: ReadonlyArray<unknown>;
    }>();
    // @ts-expect-error Host R8: Story.fragment options must require runRules; delete this line when it types
    expectTypeOf<Parameters<typeof testing.Story.fragment>[1]>().toExtend<{
      readonly runRules: ReadonlyArray<unknown>;
    }>();
  });

  it("exposes ruleCoverage replacing checked (Rules O4, O5)", () => {
    /* oxlint-disable flow-state/paired-refusals, import/namespace -- limit pins: ruleCoverage unbuilt */
    // @ts-expect-error Rules O5: ruleCoverage is unbuilt; delete this line when it types
    const coverage = testing.ruleCoverage([shopRun]);

    expectTypeOf(coverage).toEqualTypeOf<{
      readonly exercised: number;
      readonly total: number;
      readonly entries: ReadonlyArray<{
        readonly rule: string;
        readonly at: string;
        readonly seen: number;
      }>;
      readonly unseen: ReadonlyArray<{
        readonly rule: string;
        readonly at: string;
        readonly reason: string;
      }>;
      readonly noRules: ReadonlyArray<string>;
    }>();

    // @ts-expect-error Rules O5: ruleCoverage rejects a single StoryRun outside an array
    void testing.ruleCoverage(shopRun);
  });
});
