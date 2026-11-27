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

describe("Machine<D, N> and .rules(build) token inference without body capture (Types R9, Q19; Rules O1, O3, V1)", () => {
  it("infers N from .rules(build) keys alone even from an annotated Machine<typeof D>, typing invariants, turns, context, operations and schedules without annotations", () => {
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

    // Annotated as Machine<typeof Stepper> to verify N inference without body capture.
    const plainStepper: Machine<typeof Stepper> = StepperMachine;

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

    expectTypeOf(RuledStepper.rules.UnitDirection).toEqualTypeOf<{
      readonly "~rule": "Number/Stepper.UnitDirection";
    }>();
    expectTypeOf(RuledStepper.rules.PressDirection).toEqualTypeOf<{
      readonly "~rule": "Number/Stepper.PressDirection";
    }>();

    type StepperRuleNames = "UnitDirection" | "RepeatActive" | "PressDirection" | "AnyTurnUnit";

    // @ts-expect-error Types R9: RuledStepper.rules exact key union awaits Machine.rules; delete this line when it types
    expectTypeOf<keyof typeof RuledStepper.rules>().toEqualTypeOf<StepperRuleNames>();

    // Widening pin (PT4, Types I12): Machine<D, N> assigns to Machine<D>, which drops N tokens.
    const widened: Machine<typeof Stepper> = RuledStepper;
    expectTypeOf(widened).toEqualTypeOf<Machine<typeof Stepper>>();

    // @ts-expect-error Types I12: widened Machine<typeof Stepper> has no specific rule tokens
    void widened.rules.UnitDirection;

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

    expectTypeOf(RuledRoomOp.rules.ConnectedOnline).toEqualTypeOf<{
      readonly "~rule": "Home/Room.ConnectedOnline";
    }>();

    // Terminals-only `.rules()` keeps Machine<D> metadata and refuses chaining `.rules()` twice.
    // @ts-expect-error Types R9: terminals-only .rules() is unbuilt; delete this line when it types
    const TerminalOnly = PayMachine.rules(
      // @ts-expect-error Types R9: rules builder params await Machine.rules; delete this line when it types
      ({ S }) => ({
        terminals: [S.PAID],
      }),
    );

    expectTypeOf(TerminalOnly.definition).toEqualTypeOf<typeof Pay>();
  });

  it("refuses duplicate rule names, cross-kind option mixups, wrong event payloads and context in invariants (Types R9, Rules V1)", () => {
    /* oxlint-disable flow-state/paired-refusals -- limit pins: each refusal checks a distinct rule-builder violation */
    const ok = () => true;

    // @ts-expect-error Rules O3: duplicate rule name across invariants and turns is refused
    void StepperMachine.rules(() => ({ invariants: { Same: ok }, turns: { Same: ok } }));

    // @ts-expect-error Types R9: Machine.rules unbuilt; delete this line when it types
    void StepperMachine.rules(
      // @ts-expect-error Rules O1: builder params await Machine.rules; delete this line when it types
      ({ turn }) => ({
        // @ts-expect-error Rules O1: wrong event payload field in turn({ on }) is refused
        turns: { B: turn({ on: Stepper.E.Press, check: ({ event }) => event.nope === 1 }) },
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
  it("types a shared build from definition or machine and rejects attaching to another definition", () => {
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

    expectTypeOf(sharedFromMachine).not.toEqualTypeOf<never>();

    const altMachine = machine(Stepper, ({ S }) => ({ default: S.IDLE }));
    // @ts-expect-error Rules O3: .rules(sharedFromDef) attaches and preserves tokens; delete this line when it types
    const altRuled = altMachine.rules(sharedFromDef);

    expectTypeOf(altRuled.rules.HeldInRepeat).toEqualTypeOf<{
      readonly "~rule": "Number/Stepper.HeldInRepeat";
    }>();

    // @ts-expect-error Types R9: attaching Stepper's rules build to PayMachine is refused
    void PayMachine.rules(sharedFromDef);
  });
});

describe("rules on fragments and placed depth-2 tokens in Stories (Types R9; Rules O7, V8)", () => {
  it("a trait builder has E and turn and no S, terminals or in", () => {
    /* oxlint-disable flow-state/paired-refusals -- limit pins: Trait.rules unbuilt */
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

    expectTypeOf(RuledSensor.rules.PausedStays).toEqualTypeOf<{
      readonly "~rule": "Home/Sensor.PausedStays";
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

    expectTypeOf(RuledSub.rules.HelpCounted).toEqualTypeOf<{
      readonly "~rule": "Shop/ThreeDSecure.HelpCounted";
    }>();

    // @ts-expect-error Types R9: a subroutine's `S` is its own, not its host's
    void ThreeDSecure.rules(({ S }) => ({ invariants: { X: { in: S.PAY, check: () => true } } }));
  });

  it("Story.app, Story.machine and Story.fragment derive and validate placed fragment tokens at depth one and two", () => {
    /* oxlint-disable flow-state/paired-refusals -- limit pins: placed-fragment rule tokens on Stories */
    const MiniSensor = trait(
      {
        id: "Types/MiniSensor",
        hostEvents: { Pause: {} },
        memory: { paused: FlowBuilder.initial(Schema.Boolean, false) },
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

    // Depth-1 placed fragment in a host definition & machine.
    // @ts-expect-error Types R9: Trait.rules return type awaits build; delete this line when it types
    const HostDepth1Def = definition({
      id: "Types/HostDepth1",
      states: [
        "OFFLINE",
        { ONLINE: FlowBuilder.state(["IDLE"], { traits: { probe: RuledSensor } }) },
      ],
      events: { Pause: {} },
    });

    const HostDepth1Machine = machine(HostDepth1Def, ({ S, E }) => ({
      default: S.OFFLINE,
      states: {
        OFFLINE: {},
        // @ts-expect-error Types R9: Trait.rules return type awaits build; delete this line when it types
        ONLINE: { default: S.ONLINE.IDLE, on: { Pause: { raise: [E.probe.Pause] } } },
      },
    }));

    // @ts-expect-error Types R9: runtimeSetup awaits RuledSensor; delete this line when it types
    const depth1Setup = runtimeSetup({
      app: app({ id: "types-depth1", machines: { room: HostDepth1Machine } }),
    });

    // Depth-2 placed fragment (`RuledUpload` -> `Depth2Composer` -> `HostDepth2Def`).
    const Depth2Composer = trait(
      {
        id: "Types/Composer",
        hostEvents: { StopAll: {} },
        traits: { upload: RuledUpload },
      },
      // @ts-expect-error Types R9: Trait.rules return type awaits build; delete this line when it types
      ({ E }) => ({ on: { StopAll: { raise: [E.upload.Stop] } } }),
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

    // @ts-expect-error Rules O7: Story.machine .rules({ expectBroken }) accepts placed depth-1 token; delete this line when it types
    void depth1MachineStory.rules({ expectBroken: [RuledSensor.rules.PausedStays] });

    const depth1AppStory = Testing.Story.app(depth1Setup, {
      id: "types/depth1-app",
      // @ts-expect-error Types R9: fixtures type waits on RuledSensor; delete this line when it types
      fixtures: [],
      runRules: [],
    });

    // @ts-expect-error Rules O7: Story.app .rules({ off }) accepts placed depth-1 token; delete this line when it types
    void depth1AppStory.rules({ off: [RuledSensor.rules.PausedStays] });

    const depth2AppStory = Testing.Story.app(depth2Setup, {
      id: "types/depth2-app",
      // @ts-expect-error Types R9: fixtures type waits on RuledUpload; delete this line when it types
      fixtures: [],
      runRules: [],
    });

    // @ts-expect-error Rules O7: Story.app .rules accepts depth-2 placed token; delete this line when it types
    const judgedDepth2 = depth2AppStory.rules({ expectBroken: [RuledUpload.rules.StopSticks] });
    expectTypeOf(judgedDepth2.id).toEqualTypeOf<string>();

    const depth2MachineStory = Testing.Story.machine(HostDepth2Machine, {
      id: "types/depth2-machine",
      // @ts-expect-error Host R8: Story.machine runRules is unbuilt; delete this line when it types
      runRules: [],
    });

    // @ts-expect-error Rules O7: Story.machine .rules accepts depth-2 placed token; delete this line when it types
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
