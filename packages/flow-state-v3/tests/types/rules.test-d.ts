import { Schema } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import type * as Flow from "../../src/index.ts";
import {
  app,
  type BodyTokens,
  definition,
  Flow as FlowBuilder,
  machine,
  type Machine,
  runtimeSetup,
  trait,
} from "../../src/index.ts";
import * as Root from "../../src/index.ts";
import * as Testing from "../../src/host/testing/index.ts";
import { Stepper, StepperMachine } from "../../fixtures/number-input/machines/stepper.ts";
import { Pay, PayMachine } from "../../fixtures/services/shop/machines/pay.ts";
import { ThreeDSecure } from "../../fixtures/shop/machines/three-d-secure.ts";
import { Sensor } from "../../fixtures/home/machines/sensor.ts";
import { RoomMachine } from "../../fixtures/home/machines/room.ts";

// Two-sided pins for `.rules(build)` on Machine, Trait and Subroutine, rule tokens, `rules(source, build)`,
// BodyTokens compatibility, widening, and depth-2 placed fragment tokens in Stories
// (Types R9, I12, Q19; Rules O1, O3, O7, V1, V8).

describe("Machine<D, N, Bare> and .rules(build) token inference without body capture (Types R9, Q19; Rules O1, O3, V1)", () => {
  it("infers N from .rules(build) keys alone from machine(), types callbacks without annotations, enforces Branded rule tokens, widens to Machine<D>, and refuses chaining twice", () => {
    /* oxlint-disable flow-state/paired-refusals -- limit pins: each exact positive sits under a directive the build deletes when it types */
    const typedHelper = ({ S, E }: BodyTokens<typeof Stepper>) => ({ S, E }) as const;
    expectTypeOf(typedHelper).returns.toEqualTypeOf<{
      readonly S: typeof Stepper.S;
      readonly E: typeof Stepper.E;
    }>();

    // Zero-annotation .Type user helper used inside `.rules(...)`.
    const isStepDirection = (held: typeof Stepper.Memory.Type) => held.held.size === "step";

    // @ts-expect-error Types Q19: BodyTokens has no turn token
    type _NoTurnInBodyTokens = Flow.BodyTokens<typeof Stepper>["turn"];

    // Unannotated bare machine (Bare = true) infers N from `.rules(build)` keys without body capture.
    const plainStepper = StepperMachine;

    // @ts-expect-error Types R9: Machine.rules is unbuilt; delete this line when it types
    const RuledStepper = plainStepper.rules(
      // @ts-expect-error Types R9: rules builder params await Machine.rules; delete this line when it types
      ({ S, E, turn }) => ({
        invariants: {
          // @ts-expect-error Rules O1: invariant callback params await Machine.rules; delete this line when it types
          UnitDirection: ({ memory, props, schedules }) =>
            isStepDirection({ held: memory.held }) && !props.disabled && Boolean(schedules.repeat),
          RepeatActive: {
            in: S.HOLD_REPEAT,
            // @ts-expect-error Rules O1: state/props params await Machine.rules; delete this line when it types
            check: ({ state, props }) => state === "HOLD_REPEAT" && !props.disabled,
          },
        },
        turns: {
          PressDirection: turn({
            on: E.Press,
            // @ts-expect-error Rules O1: turn({ on }) callback params await Machine.rules; delete this line when it types
            check: ({ event, before, after }) =>
              after.memory.held.direction === event.direction && before.props.disabled === false,
          }),
          // @ts-expect-error Rules O1: bare turn callback params await Machine.rules; delete this line when it types
          AnyTurnUnit: ({ before, after }) =>
            isStepDirection({ held: before.memory.held }) &&
            isStepDirection({ held: after.memory.held }),
        },
        terminals: [S.HOLD_STOPPED],
      }),
    );

    // @ts-expect-error Types R9: RuleToken carries Branded<"rule"> + "~rule"; delete this line when it types
    type StepperRuleToken<Id extends string> = Root.RuleToken<Id>;

    expectTypeOf(RuledStepper.rules.UnitDirection).toEqualTypeOf<
      StepperRuleToken<"Number/Stepper.UnitDirection">
    >();
    expectTypeOf(RuledStepper.rules.PressDirection).toEqualTypeOf<
      StepperRuleToken<"Number/Stepper.PressDirection">
    >();

    type HasRuleTokenBrand =
      {
        readonly "~rule": "Number/Stepper.UnitDirection";
      } extends StepperRuleToken<"Number/Stepper.UnitDirection">
        ? false
        : true;

    // @ts-expect-error Types R9: RuleToken carries Branded<"rule">; delete this line when it types
    expectTypeOf<HasRuleTokenBrand>().toEqualTypeOf<true>();

    type StepperRuleNames = "UnitDirection" | "RepeatActive" | "PressDirection" | "AnyTurnUnit";

    // @ts-expect-error Types R9: RuledStepper.rules exact keys await Machine.rules; delete this line when it types
    expectTypeOf<keyof typeof RuledStepper.rules>().toEqualTypeOf<StepperRuleNames>();
    expectTypeOf(RuledStepper.rules).toEqualTypeOf<{
      readonly [K in StepperRuleNames]: StepperRuleToken<`Number/Stepper.${K}`>;
    }>();

    // Widening pins (PT4, Types I12): both Machine<D, N, false> and Machine<D, never, true> assign to Machine<D>.
    const widened: Machine<typeof Stepper> = RuledStepper;
    const widenedBare: Machine<typeof Stepper> = StepperMachine;
    expectTypeOf(widened).toEqualTypeOf<Machine<typeof Stepper>>();
    expectTypeOf(widenedBare).toEqualTypeOf<Machine<typeof Stepper>>();

    // @ts-expect-error Types I12: widened Machine<typeof Stepper> has no specific rule tokens
    void widened.rules.UnitDirection;

    // @ts-expect-error Types R9, I12: calling .rules() on widened Machine<typeof Stepper> (Bare = false) is refused
    void widened.rules(() => ({ invariants: { Again: () => true } }));
    // @ts-expect-error Types R9, I12: calling .rules() on widened bare Machine<typeof Stepper> (Bare = false) is refused
    void widenedBare.rules(() => ({ invariants: { Again: () => true } }));

    // @ts-expect-error Types R9: bare StepperMachine.rules is callable, not a token map
    void StepperMachine.rules.UnitDirection;

    // Turns rules can read `before.context` and `operations` on definitions with context and operations.
    // @ts-expect-error Rules O1: RoomMachine.rules is unbuilt; delete this line when it types
    const RuledRoomOp = RoomMachine.rules(
      // @ts-expect-error Rules O1: builder params await Machine.rules; delete this line when it types
      ({ E, turn }) => ({
        invariants: {
          // @ts-expect-error Rules O1: operations readable in invariant; delete this line when it types
          TargetSet: ({ operations }) => operations.setTarget.pending || true,
        },
        turns: {
          ConnectedOnline: turn({
            on: E.Connected,
            // @ts-expect-error Rules O1: before.context is readable in turns rule; delete this line when it types
            check: ({ before }) => before.context.mode !== undefined,
          }),
        },
      }),
    );

    expectTypeOf(RuledRoomOp.rules.ConnectedOnline).toEqualTypeOf<
      StepperRuleToken<"Home/Room.ConnectedOnline">
    >();

    // Terminals-only `.rules()` keeps Machine<D> metadata and locks `.rules` to empty token map (no call signature).
    // @ts-expect-error Types R9: terminals-only .rules() is unbuilt; delete this line when it types
    const TerminalOnly = PayMachine.rules(
      // @ts-expect-error Types R9: rules builder params await Machine.rules; delete this line when it types
      ({ S }) => ({
        terminals: [S.PAID],
      }),
    );

    expectTypeOf(TerminalOnly.definition).toEqualTypeOf<typeof Pay>();
    // @ts-expect-error Types R9: ruled machine .rules has empty key set; delete this line when it types
    expectTypeOf<keyof typeof TerminalOnly.rules>().toEqualTypeOf<never>();
    expectTypeOf(TerminalOnly.rules).toEqualTypeOf<Record<never, never>>();
  });

  it("refuses duplicate rule names within and across kinds, cross-kind option mixups, wrong event payloads and context in invariants (Types R9, Rules V1)", () => {
    const ok = () => true;

    // @ts-expect-error Types R9: RuleToken carries Branded<"rule">; delete this line when it types
    type CheckedStepperToken<Id extends string> = Root.RuleToken<Id>;

    // @ts-expect-error Types R9: Machine.rules unbuilt; delete this line when it types
    const ValidStepper = StepperMachine.rules(
      // @ts-expect-error Rules O1: builder params await Machine.rules; delete this line when it types
      ({ S, E, turn }) => ({
        invariants: {
          ValidIn: {
            in: S.IDLE,
            // @ts-expect-error Rules O1: state param awaits Machine.rules; delete this line when it types
            check: ({ state }) => state === "IDLE",
          },
        },
        turns: {
          ValidPress: turn({
            on: E.Press,
            // @ts-expect-error Rules O1: event param awaits Machine.rules; delete this line when it types
            check: ({ event }) => event.direction === 1,
          }),
          // @ts-expect-error Rules O1: before/after params await Machine.rules; delete this line when it types
          ValidBare: ({ before, after }) => before.state === after.state,
        },
      }),
    );

    expectTypeOf(ValidStepper.rules.ValidIn).toEqualTypeOf<
      CheckedStepperToken<"Number/Stepper.ValidIn">
    >();
    expectTypeOf(ValidStepper.rules.ValidPress).toEqualTypeOf<
      CheckedStepperToken<"Number/Stepper.ValidPress">
    >();

    // @ts-expect-error Rules O1: RoomMachine.rules unbuilt; delete this line when it types
    const ValidRoom = RoomMachine.rules(
      // @ts-expect-error Rules O1: builder params await Machine.rules; delete this line when it types
      ({ E, turn }) => ({
        turns: {
          ValidCtx: turn({
            on: E.Connected,
            // @ts-expect-error Rules O1: before.context awaits RoomMachine.rules; delete this line when it types
            check: ({ before }) => before.context.mode !== undefined,
          }),
        },
      }),
    );

    expectTypeOf(ValidRoom.rules.ValidCtx).toEqualTypeOf<
      CheckedStepperToken<"Home/Room.ValidCtx">
    >();

    // @ts-expect-error Rules O3: duplicate rule name across invariants and turns is refused
    void StepperMachine.rules(() => ({ invariants: { Same: ok }, turns: { Same: ok } }));

    /* oxlint-disable eslint/no-dupe-keys -- Rules O3, V1: pins TS1117 duplicate key refusal within one rule kind */
    // @ts-expect-error Rules O3: duplicate rule name within invariants is refused
    void StepperMachine.rules(() => ({ invariants: { Same: ok, ["Same"]: ok } }));

    // @ts-expect-error Rules O3: duplicate rule name within turns is refused
    void StepperMachine.rules(() => ({ turns: { Same: ok, ["Same"]: ok } }));
    /* oxlint-enable eslint/no-dupe-keys */

    // @ts-expect-error Types R9: Machine.rules unbuilt; delete this line when it types
    void StepperMachine.rules(
      // @ts-expect-error Rules O1: builder params await Machine.rules; delete this line when it types
      ({ E, turn }) => ({
        // @ts-expect-error Rules O1: wrong event payload field in turn({ on }) is refused
        turns: { B: turn({ on: E.Press, check: ({ event }) => event.nope === 1 }) },
      }),
    );

    // @ts-expect-error Rules O1: invariants may not read context
    void RoomMachine.rules(() => ({ invariants: { Bad: ({ context }) => Boolean(context) } }));

    // @ts-expect-error Rules O1: invariants have `in`, not `on`
    void StepperMachine.rules(() => ({ invariants: { Bad: { on: Stepper.S.IDLE, check: ok } } }));

    // @ts-expect-error Rules O1: turns rules cannot set `in`
    void StepperMachine.rules(() => ({ turns: { Bad: { in: Stepper.S.IDLE, check: ok } } }));

    // @ts-expect-error Rules O1: bare turns function has no `event`
    void StepperMachine.rules(() => ({ turns: { Bad: ({ event }) => Boolean(event) } }));

    // @ts-expect-error Rules O1: invariant check must return boolean
    void StepperMachine.rules(() => ({ invariants: { Bad: () => "not-a-boolean" } }));

    // @ts-expect-error Types R9: Pay.S.PAID does not belong to Number/Stepper
    void StepperMachine.rules(() => ({ invariants: { Bad: { in: Pay.S.PAID, check: ok } } }));
  });
});

describe("shared builds with rules(source, build) (Types R9, Rules O3)", () => {
  it("types a shared build from definition or machine preserving tokens and rejects attaching to another definition", () => {
    /* oxlint-disable flow-state/paired-refusals, import/namespace -- limit pins: shared rules(source, build) awaits build */
    // @ts-expect-error Rules O3: rules(definition, build) is unbuilt; delete this line when it types
    const sharedFromDef = Root.rules(Stepper, ({ S, E, turn }) => ({
      // @ts-expect-error Rules O3: invariant props param awaits rules(); delete this line when it types
      invariants: { HeldInRepeat: { in: S.HOLD_REPEAT, check: ({ props }) => !props.disabled } },
      turns: {
        // @ts-expect-error Rules O3: turns after param awaits rules(); delete this line when it types
        ReleaseIdles: turn({ on: E.Release, check: ({ after }) => after.state === "IDLE" }),
      },
    }));

    // @ts-expect-error Rules O3: rules(machine, build) is unbuilt; delete this line when it types
    const sharedFromMachine = Root.rules(StepperMachine, ({ S }) => ({
      invariants: {
        // @ts-expect-error Rules O3: invariant memory param awaits rules(); delete this line when it types
        HoldIsUnit: { in: S.IDLE, check: ({ memory }) => memory.held.direction !== 0 },
      },
    }));

    // @ts-expect-error Types R9: RuleToken awaits build; delete this line when it types
    type ExpectedToken<Id extends string> = Root.RuleToken<Id>;

    const altMachine1 = machine(Stepper, ({ S }) => ({ default: S.IDLE }));
    // @ts-expect-error Rules O3: .rules(sharedFromDef) attaches and preserves tokens; delete this line when it types
    const altFromDef = altMachine1.rules(sharedFromDef);

    expectTypeOf(altFromDef.rules.HeldInRepeat).toEqualTypeOf<
      ExpectedToken<"Number/Stepper.HeldInRepeat">
    >();

    const altMachine2 = machine(Stepper, ({ S }) => ({ default: S.HOLD_REPEAT }));
    // @ts-expect-error Rules O3: .rules(sharedFromMachine) attaches and preserves tokens; delete this line when it types
    const altFromMachine = altMachine2.rules(sharedFromMachine);

    expectTypeOf(altFromMachine.rules.HoldIsUnit).toEqualTypeOf<
      ExpectedToken<"Number/Stepper.HoldIsUnit">
    >();
    // @ts-expect-error Rules O3: exact key union from rules(machine, build); delete this line when it types
    expectTypeOf<keyof typeof altFromMachine.rules>().toEqualTypeOf<"HoldIsUnit">();

    // @ts-expect-error Types R9: attaching Stepper's rules build to PayMachine is refused
    void PayMachine.rules(sharedFromDef);

    // @ts-expect-error Types R9: rules() accepts Definition or Machine only, never a Trait
    void Root.rules(Sensor, () => ({}));

    // @ts-expect-error Types R9: rules() accepts Definition or Machine only, never a Subroutine
    void Root.rules(ThreeDSecure, () => ({}));
  });
});

describe("rules on fragments and placed .each / .resumable / .resetOn tokens in Stories (Types R9; Rules O7, V8)", () => {
  it("a trait builder has E and turn and no S, terminals or in", () => {
    /* oxlint-disable flow-state/paired-refusals -- limit pins: Trait.rules unbuilt */
    // @ts-expect-error Types R9: RuleToken awaits build; delete this line when it types
    type FragToken<Id extends string> = Root.RuleToken<Id>;

    // @ts-expect-error Types R9: Trait.rules is unbuilt; delete this line when it types
    const RuledSensor = Sensor.rules(
      // @ts-expect-error Types R9: Trait builder params await Trait.rules; delete this line when it types
      ({ E, turn }) => ({
        turns: {
          PausedStays: turn({
            on: E.Pause,
            // @ts-expect-error Types R9: after param awaits Trait.rules; delete this line when it types
            check: ({ after }) => after.memory.paused,
          }),
        },
      }),
    );

    expectTypeOf(RuledSensor.rules.PausedStays).toEqualTypeOf<
      FragToken<"Home/Sensor.PausedStays">
    >();
    // @ts-expect-error Types R9: RuledSensor.rules exact key set awaits Trait.rules; delete this line when it types
    expectTypeOf<keyof typeof RuledSensor.rules>().toEqualTypeOf<"PausedStays">();
    expectTypeOf(RuledSensor.rules).toEqualTypeOf<{
      readonly PausedStays: FragToken<"Home/Sensor.PausedStays">;
    }>();

    // @ts-expect-error Types R9: a trait has no states, so its builder has no `S`
    void Sensor.rules(({ S }) => ({ invariants: { Never: { in: S.ANY, check: () => true } } }));
    // @ts-expect-error Types R9: a trait has no `terminals`
    void Sensor.rules(() => ({ terminals: [] }));
    // @ts-expect-error Types R9: a trait invariant cannot declare `in`
    void Sensor.rules(() => ({ invariants: { Bad: { in: "IDLE", check: () => true } } }));
  });

  it("a subroutine builder has its own S and E, hostEvents included, and not its host's S", () => {
    /* oxlint-disable flow-state/paired-refusals -- limit pins: Subroutine.rules unbuilt */
    // @ts-expect-error Types R9: RuleToken awaits build; delete this line when it types
    type SubToken<Id extends string> = Root.RuleToken<Id>;

    // @ts-expect-error Types R9: Subroutine.rules is unbuilt; delete this line when it types
    const RuledSub = ThreeDSecure.rules(
      // @ts-expect-error Types R9: Subroutine builder params await Subroutine.rules; delete this line when it types
      ({ S, E, turn }) => ({
        invariants: {
          HelpCounted: {
            in: S.HELP,
            // @ts-expect-error Types R9: memory param awaits Subroutine.rules; delete this line when it types
            check: ({ memory }) => memory.helpOpened > 0,
          },
        },
        turns: { AnsweredLeaves: turn({ on: E.Answered, check: () => true }) },
      }),
    );

    expectTypeOf(RuledSub.rules.HelpCounted).toEqualTypeOf<
      SubToken<"Shop/ThreeDSecure.HelpCounted">
    >();
    // @ts-expect-error Types R9: RuledSub.rules exact key set awaits Subroutine.rules; delete this line when it types
    expectTypeOf<keyof typeof RuledSub.rules>().toEqualTypeOf<"HelpCounted" | "AnsweredLeaves">();
    expectTypeOf(RuledSub.rules).toEqualTypeOf<{
      readonly HelpCounted: SubToken<"Shop/ThreeDSecure.HelpCounted">;
      readonly AnsweredLeaves: SubToken<"Shop/ThreeDSecure.AnsweredLeaves">;
    }>();

    // @ts-expect-error Types R9: a subroutine's `S` is its own, not its host's
    void ThreeDSecure.rules(({ S }) => ({ invariants: { X: { in: S.PAY, check: () => true } } }));
  });

  it("Story.app, Story.machine and Story.fragment derive and validate placed .each, .resumable and .resetOn tokens at depth one and two", () => {
    /* oxlint-disable flow-state/paired-refusals -- limit pins: placed-fragment rule tokens on Stories */
    const MiniSensor = trait(
      {
        id: "Types/MiniSensor",
        hostEvents: { Pause: {} },
        memory: {
          id: FlowBuilder.input(Schema.String),
          paused: FlowBuilder.initial(Schema.Boolean, false),
        },
      },
      () => ({ on: { Pause: { updateMemory: () => ({ paused: true }) } } }),
    );

    // @ts-expect-error Types R9: Trait.rules is unbuilt; delete this line when it types
    const RuledSensor = MiniSensor.rules(
      // @ts-expect-error Types R9: Trait builder params await Trait.rules; delete this line when it types
      ({ E, turn }) => ({
        // @ts-expect-error Types R9: after param awaits Trait.rules; delete this line when it types
        turns: { PausedStays: turn({ on: E.Pause, check: ({ after }) => after.memory.paused }) },
      }),
    );

    const MiniUpload = trait(
      {
        id: "Types/MiniUpload",
        hostEvents: { Stop: {} },
        memory: { stopped: FlowBuilder.initial(Schema.Boolean, false) },
      },
      () => ({ on: { Stop: { updateMemory: () => ({ stopped: true }) } } }),
    );

    // @ts-expect-error Types R9: depth-2 Trait.rules is unbuilt; delete this line when it types
    const RuledUpload = MiniUpload.rules(
      // @ts-expect-error Types R9: Trait builder params await Trait.rules; delete this line when it types
      ({ E, turn }) => ({
        // @ts-expect-error Types R9: after param awaits Trait.rules; delete this line when it types
        turns: { StopSticks: turn({ on: E.Stop, check: ({ after }) => after.memory.stopped }) },
      }),
    );

    // Depth-1 placed `.each(...).resumable()` fragment in a host definition & machine.
    // @ts-expect-error Types R9: Trait.rules return type awaits build; delete this line when it types
    const HostDepth1Def = definition({
      id: "Types/HostDepth1",
      states: [
        "OFFLINE",
        {
          ONLINE: FlowBuilder.state(["IDLE"], {
            traits: {
              probes: RuledSensor.each({ of: "sensors", by: "id", max: 4 }).resumable(),
            },
          }),
        },
      ],
      events: { Pause: {} },
      memory: {
        sensors: FlowBuilder.initial(Schema.Array(Schema.Struct({ id: Schema.String })), []),
      },
    });

    const HostDepth1Machine = machine(HostDepth1Def, ({ S, E }) => ({
      default: S.OFFLINE,
      states: {
        OFFLINE: {},
        ONLINE: {
          default: S.ONLINE.IDLE,
          traits: {
            // @ts-expect-error Types R9: .each/.resumable() ruled trait placement input awaits build; delete this line when it types
            probes: { input: ({ item }) => ({ id: item.id }) },
          },
          // @ts-expect-error Types R9: .each/.resumable() ruled trait raise awaits build; delete this line when it types
          on: { Pause: { raise: [E.probes.Pause] } },
        },
      },
    }));

    // @ts-expect-error Types R9: runtimeSetup awaits RuledSensor; delete this line when it types
    const depth1Setup = runtimeSetup({
      app: app({ id: "types-depth1", machines: { room: HostDepth1Machine } }),
    });

    // Depth-2 placed `.resetOn(Schema.String)` fragment (`RuledUpload` -> `Depth2Composer` -> `HostDepth2Def`).
    const Depth2Composer = trait(
      {
        id: "Types/Composer",
        hostEvents: { StopAll: {} },
        traits: { upload: RuledUpload.resetOn(Schema.String) },
      },
      ({ E }) => ({
        // @ts-expect-error Types R9: .resetOn() config awaits ruled trait placement; delete this line when it types
        traits: { upload: { resetOn: () => "slot" } },
        // @ts-expect-error Types R9: raise on resetOn placed ruled trait awaits build; delete this line when it types
        on: { StopAll: { raise: [E.upload.Stop] } },
      }),
    );

    const HostDepth2Def = definition({
      id: "Types/HostDepth2",
      states: ["READY"],
      events: { StopAll: {} },
      traits: { composer: Depth2Composer },
    });

    const HostDepth2Machine = machine(HostDepth2Def, ({ S, E }) => ({
      default: S.READY,
      on: { StopAll: { raise: [E.composer.StopAll] } },
    }));

    // @ts-expect-error Types R9: runtimeSetup awaits RuledUpload; delete this line when it types
    const depth2Setup = runtimeSetup({
      app: app({ id: "types-depth2", machines: { thread: HostDepth2Machine } }),
    });

    const depth1MachineStory = Testing.Story.machine(HostDepth1Machine, {
      id: "types/depth1-machine",
      // @ts-expect-error Host R8: Story.machine runRules is unbuilt; delete this line when it types
      runRules: [],
    });

    // @ts-expect-error Rules O7: Story.machine .rules({ expectBroken }) accepts .each().resumable() token; delete this line when it types
    void depth1MachineStory.rules({ expectBroken: [RuledSensor.rules.PausedStays] });

    const depth1AppStory = Testing.Story.app(depth1Setup, {
      id: "types/depth1-app",
      // @ts-expect-error Types R9: fixtures type waits on RuledSensor; delete this line when it types
      fixtures: [],
      runRules: [],
    });

    // @ts-expect-error Rules O7: Story.app .rules({ off }) accepts .each().resumable() token; delete this line when it types
    void depth1AppStory.rules({ off: [RuledSensor.rules.PausedStays] });

    const depth2AppStory = Testing.Story.app(depth2Setup, {
      id: "types/depth2-app",
      // @ts-expect-error Types R9: fixtures type waits on RuledUpload; delete this line when it types
      fixtures: [],
      runRules: [],
    });

    // @ts-expect-error Rules O7: Story.app .rules accepts depth-2 .resetOn() placed token; delete this line when it types
    const judgedDepth2 = depth2AppStory.rules({ expectBroken: [RuledUpload.rules.StopSticks] });
    expectTypeOf(judgedDepth2.id).toEqualTypeOf<string>();

    const depth2MachineStory = Testing.Story.machine(HostDepth2Machine, {
      id: "types/depth2-machine",
      // @ts-expect-error Host R8: Story.machine runRules is unbuilt; delete this line when it types
      runRules: [],
    });

    // @ts-expect-error Rules O7: Story.machine .rules accepts depth-2 .resetOn() placed token; delete this line when it types
    void depth2MachineStory.rules({ expectBroken: [RuledUpload.rules.StopSticks] });

    const fragStory = Testing.Story.fragment(RuledUpload, {
      id: "types/upload-alone",
      // @ts-expect-error Host R8: Story.fragment runRules is unbuilt; delete this line when it types
      runRules: [],
    });

    // @ts-expect-error Rules O7: Story.fragment .rules accepts own token; delete this line when it types
    void fragStory.rules({ expectBroken: [RuledUpload.rules.StopSticks] });

    // @ts-expect-error Types R9: Depth-2 host does not place RuledSensor, so RuledSensor's token is refused
    void depth2AppStory.rules({ expectBroken: [RuledSensor.rules.PausedStays] });

    // @ts-expect-error Types R9: Story.fragment(RuledUpload) refuses RuledSensor's token
    void fragStory.rules({ off: [RuledSensor.rules.PausedStays] });
  });
});
