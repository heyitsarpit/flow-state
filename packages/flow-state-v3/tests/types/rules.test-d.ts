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
  subroutine,
  trait,
} from "../../src/index.ts";
import * as Root from "../../src/index.ts";
import * as Testing from "../../src/host/testing/index.ts";
import { Stepper, StepperMachine } from "../../fixtures/number-input/machines/stepper.ts";
import { Pay, PayMachine } from "../../fixtures/services/shop/machines/pay.ts";
import { ThreeDSecure } from "../../fixtures/shop/machines/three-d-secure.ts";
import { Sensor } from "../../fixtures/home/machines/sensor.ts";
import { Room, RoomMachine } from "../../fixtures/home/machines/room.ts";

// Two-sided pins for `.rules(build)` on Machine, Trait and Subroutine, rule tokens, `rules(source, build)`,
// BodyTokens compatibility, widening, and depth-2 placed fragment tokens in Stories
// (Types R9, I12, Q19; Rules O1, O3, O7, V1, V8).

declare const bodyTokens: Flow.BodyTokens<typeof Stepper>;

describe("Machine<D, N, Bare> and .rules(build) token inference without body capture (Types R9, Q19; Rules O1, O3, V1)", () => {
  it("infers N from .rules(build) keys alone from machine(), types callbacks without annotations, enforces Branded rule tokens, widens to Machine<D>, and refuses chaining twice", () => {
    const typedHelper = ({ S, E }: BodyTokens<typeof Stepper>) => ({ S, E }) as const;
    expectTypeOf(typedHelper).returns.toEqualTypeOf<{
      readonly S: typeof Stepper.S;
      readonly E: typeof Stepper.E;
    }>();

    // Zero-annotation .Type user helper used inside `.rules(...)`.
    const isStepDirection = (held: typeof Stepper.Memory.Type) => held.held.size === "step";

    expectTypeOf(bodyTokens.E).toEqualTypeOf<typeof Stepper.E>();
    // @ts-expect-error Types Q19: BodyTokens has no turn token
    void bodyTokens.turn;

    // Unannotated bare machine (Bare = true) infers N from `.rules(build)` keys without body capture.
    const bareStepper = machine(Stepper, ({ S }) => ({ default: S.IDLE }));

    const bareRoom = machine(Room, ({ S }) => ({
      default: S.OFFLINE,
      states: {
        ONLINE: {
          default: S.ONLINE.IDLE,
          traits: {
            probes: {
              input: ({ item, memory }) => ({
                id: item.id,
                room: memory.room,
                kind: item.kind,
              }),
              callbacks: { onFailed: {} },
            },
          },
        },
      },
    }));

    const RuledStepper = bareStepper.rules(({ S, E, turn }) => ({
      invariants: {
        UnitDirection: ({ memory, props, schedules }) =>
          isStepDirection({ held: memory.held }) && !props.disabled && Boolean(schedules.repeat),
        RepeatActive: {
          in: S.HOLD_REPEAT,
          check: ({ state, props }) => state === "HOLD_REPEAT" && !props.disabled,
        },
      },
      turns: {
        PressDirection: turn({
          on: E.Press,
          check: ({ event, before, after }) =>
            after.memory.held.direction === event.direction && before.props.disabled === false,
        }),
        AnyTurnUnit: ({ before, after }) =>
          isStepDirection({ held: before.memory.held }) &&
          isStepDirection({ held: after.memory.held }),
      },
      terminals: [S.HOLD_STOPPED],
    }));

    type StepperRuleToken<Id extends string> = Root.RuleToken<Id>;

    expectTypeOf(RuledStepper.rules.UnitDirection).toEqualTypeOf<
      StepperRuleToken<"Number/Stepper.UnitDirection">
    >();
    expectTypeOf(RuledStepper.rules.PressDirection).toEqualTypeOf<
      StepperRuleToken<"Number/Stepper.PressDirection">
    >();
    expectTypeOf(StepperMachine.rules.HoldDirectionIsUnit).toEqualTypeOf<
      StepperRuleToken<"Number/Stepper.HoldDirectionIsUnit">
    >();

    type HasRuleTokenBrand =
      {
        readonly "~rule": "Number/Stepper.UnitDirection";
      } extends StepperRuleToken<"Number/Stepper.UnitDirection">
        ? false
        : true;

    expectTypeOf<HasRuleTokenBrand>().toEqualTypeOf<true>();

    type StepperRuleNames = "UnitDirection" | "RepeatActive" | "PressDirection" | "AnyTurnUnit";

    expectTypeOf<keyof typeof RuledStepper.rules>().toEqualTypeOf<StepperRuleNames>();
    expectTypeOf(RuledStepper.rules).toEqualTypeOf<{
      readonly [K in StepperRuleNames]: StepperRuleToken<`Number/Stepper.${K}`>;
    }>();

    // Widening pins (PT4, Types I12): both Machine<D, N, false> and Machine<D, never, true> assign to Machine<D>.
    const widened: Machine<typeof Stepper> = RuledStepper;
    const widenedBare: Machine<typeof Stepper> = bareStepper;
    expectTypeOf(widened).toEqualTypeOf<Machine<typeof Stepper>>();
    expectTypeOf(widenedBare).toEqualTypeOf<Machine<typeof Stepper>>();
    expectTypeOf(widened.rules).toEqualTypeOf<Record<never, never>>();
    expectTypeOf(widenedBare.rules).toEqualTypeOf<Record<never, never>>();
    expectTypeOf(bareStepper.rules).toEqualTypeOf<Machine<typeof Stepper, never, true>["rules"]>();
    expectTypeOf(RoomMachine.rules).toEqualTypeOf<{
      readonly ValidTarget: StepperRuleToken<"Home/Room.ValidTarget">;
      readonly ConnectedOnline: StepperRuleToken<"Home/Room.ConnectedOnline">;
    }>();

    // @ts-expect-error Types I12: widened Machine<typeof Stepper> has no specific rule tokens
    void widened.rules.UnitDirection;

    // @ts-expect-error Types R9, I12: calling .rules() on widened Machine<typeof Stepper> (Bare = false) is refused
    void widened.rules(() => ({ invariants: { Again: () => true } }));
    // @ts-expect-error Types R9, I12: calling .rules() on widened bare Machine<typeof Stepper> (Bare = false) is refused
    void widenedBare.rules(() => ({ invariants: { Again: () => true } }));

    // @ts-expect-error Types R9, I12: calling .rules() twice on RuledStepper or fixture StepperMachine is refused
    void RuledStepper.rules(() => ({ invariants: { Twice: () => true } }));
    // @ts-expect-error Types R9, I12: promoted StepperMachine is already ruled so chaining .rules() is refused
    void StepperMachine.rules(() => ({ invariants: { Twice: () => true } }));
    // @ts-expect-error Types R9, I12: promoted RoomMachine is already ruled so chaining .rules() is refused
    void RoomMachine.rules(() => ({ invariants: { Twice: () => true } }));

    // @ts-expect-error Types R9: bareStepper.rules is callable, not a token map
    void bareStepper.rules.UnitDirection;

    // Turns rules can read `before.context` and `operations` on definitions with context and operations.
    const RuledRoomOp = bareRoom.rules(({ E, turn }) => ({
      invariants: {
        TargetSet: ({ operations }) => operations.setTarget.length >= 0,
      },
      turns: {
        ConnectedOnline: turn({
          on: E.Connected,
          check: ({ before }) => before.context.mode !== undefined,
        }),
      },
    }));

    expectTypeOf(RuledRoomOp.rules.ConnectedOnline).toEqualTypeOf<
      StepperRuleToken<"Home/Room.ConnectedOnline">
    >();

    // Terminals-only `.rules()` keeps Machine<D> metadata and locks `.rules` to empty token map (no call signature).
    const TerminalOnly = PayMachine.rules(({ S }) => ({
      terminals: [S.PAID],
    }));

    expectTypeOf(TerminalOnly.definition).toEqualTypeOf<typeof Pay>();
    expectTypeOf<keyof typeof TerminalOnly.rules>().toEqualTypeOf<never>();
    expectTypeOf(TerminalOnly.rules).toEqualTypeOf<Record<never, never>>();
    // @ts-expect-error Types R9, I12: calling .rules() twice on terminals-only TerminalOnly is refused
    void TerminalOnly.rules(() => ({ invariants: { Twice: () => true } }));
  });

  it("refuses duplicate rule names within and across kinds, cross-kind option mixups, wrong event payloads and context in invariants (Types R9, Rules V1)", () => {
    const ok = () => true;
    const bareStepper = machine(Stepper, ({ S }) => ({ default: S.IDLE }));

    const bareRoom = machine(Room, ({ S }) => ({
      default: S.OFFLINE,
      states: {
        ONLINE: {
          default: S.ONLINE.IDLE,
          traits: {
            probes: {
              input: ({ item, memory }) => ({
                id: item.id,
                room: memory.room,
                kind: item.kind,
              }),
              callbacks: { onFailed: {} },
            },
          },
        },
      },
    }));

    type CheckedStepperToken<Id extends string> = Root.RuleToken<Id>;

    const ValidStepper = bareStepper.rules(({ S, E, turn }) => ({
      invariants: {
        ValidIn: {
          in: S.IDLE,
          check: ({ state }) => state === "IDLE",
        },
      },
      turns: {
        ValidPress: turn({
          on: E.Press,
          check: ({ event }) => event.direction === 1,
        }),
        ValidBare: ({ before, after }) => before.state === after.state,
      },
    }));

    expectTypeOf(ValidStepper.rules.ValidIn).toEqualTypeOf<
      CheckedStepperToken<"Number/Stepper.ValidIn">
    >();
    expectTypeOf(ValidStepper.rules.ValidPress).toEqualTypeOf<
      CheckedStepperToken<"Number/Stepper.ValidPress">
    >();

    const ValidRoom = bareRoom.rules(({ E, turn }) => ({
      turns: {
        ValidCtx: turn({
          on: E.Connected,
          check: ({ before }) => before.context.mode !== undefined,
        }),
      },
    }));

    expectTypeOf(bareStepper.rules).toEqualTypeOf<Machine<typeof Stepper, never, true>["rules"]>();
    expectTypeOf(bareRoom.rules).toEqualTypeOf<Machine<typeof Room, never, true>["rules"]>();

    expectTypeOf(ValidRoom.rules.ValidCtx).toEqualTypeOf<
      CheckedStepperToken<"Home/Room.ValidCtx">
    >();

    // @ts-expect-error Rules O3: duplicate rule name across invariants and turns is refused
    void bareStepper.rules(() => ({ invariants: { Same: ok }, turns: { Same: ok } }));

    /* oxlint-disable eslint/no-dupe-keys -- Rules O3, V1: pins TS1117 duplicate key refusal within one rule kind */
    // @ts-expect-error Rules O3: duplicate rule name within invariants is refused
    void bareStepper.rules(() => ({ invariants: { Same: ok, ["Same"]: ok } }));

    // @ts-expect-error Rules O3: duplicate rule name within turns is refused
    void bareStepper.rules(() => ({ turns: { Same: ok, ["Same"]: ok } }));
    /* oxlint-enable eslint/no-dupe-keys */

    void bareStepper.rules(({ E, turn }) => {
      const okTurn = turn({
        on: E.Press,
        check: ({ event }) => event.direction === 1,
      });

      expectTypeOf(
        turn({ on: E.Press, check: ({ event }) => event.direction === 1 }),
      ).toEqualTypeOf<typeof okTurn>();

      return {
        turns: {
          // @ts-expect-error Rules O1: wrong event payload field in turn({ on }) is refused
          B: turn({ on: E.Press, check: ({ event }) => event.nope === 1 }),
        },
      };
    });

    // @ts-expect-error Rules O1: invariants may not read context
    void bareRoom.rules(() => ({ invariants: { Bad: ({ context }) => Boolean(context) } }));

    // @ts-expect-error Rules O1: invariants have `in`, not `on`
    void bareStepper.rules(() => ({ invariants: { Bad: { on: Stepper.S.IDLE, check: ok } } }));

    // @ts-expect-error Rules O1: turns rules cannot set `in`
    void bareStepper.rules(() => ({ turns: { Bad: { in: Stepper.S.IDLE, check: ok } } }));

    // @ts-expect-error Rules O1: bare turns function has no `event`
    void bareStepper.rules(() => ({ turns: { Bad: ({ event }) => Boolean(event) } }));

    // @ts-expect-error Rules O1: invariant check must return boolean
    void bareStepper.rules(() => ({ invariants: { Bad: () => "not-a-boolean" } }));

    // @ts-expect-error Types R9: Pay.S.PAID does not belong to Number/Stepper
    void bareStepper.rules(() => ({ invariants: { Bad: { in: Pay.S.PAID, check: ok } } }));
  });
});

describe("shared builds with rules(source, build) (Types R9, Rules O3)", () => {
  it("types a shared build from definition or machine preserving tokens and rejects attaching to another definition", () => {
    /* oxlint-disable import/namespace -- Testing namespace and Root.rules share names cleanest via namespace import */
    const sharedFromDef = Root.rules(Stepper, ({ S, E, turn }) => ({
      invariants: { HeldInRepeat: { in: S.HOLD_REPEAT, check: ({ props }) => !props.disabled } },
      turns: {
        ReleaseIdles: turn({ on: E.Release, check: ({ after }) => after.state === "IDLE" }),
      },
    }));

    const sharedFromMachine = Root.rules(StepperMachine, ({ S }) => ({
      invariants: {
        HoldIsUnit: {
          in: S.IDLE,
          check: ({ memory }) => Math.abs(memory.held.direction) === 1,
        },
      },
    }));

    type ExpectedToken<Id extends string> = Root.RuleToken<Id>;

    const altMachine1 = machine(Stepper, ({ S }) => ({ default: S.IDLE }));
    const altFromDef = altMachine1.rules(sharedFromDef);

    expectTypeOf(altFromDef.rules.HeldInRepeat).toEqualTypeOf<
      ExpectedToken<"Number/Stepper.HeldInRepeat">
    >();

    const altMachine2 = machine(Stepper, ({ S }) => ({ default: S.HOLD_REPEAT }));
    const altFromMachine = altMachine2.rules(sharedFromMachine);

    expectTypeOf(altFromMachine.rules.HoldIsUnit).toEqualTypeOf<
      ExpectedToken<"Number/Stepper.HoldIsUnit">
    >();
    expectTypeOf<keyof typeof altFromMachine.rules>().toEqualTypeOf<"HoldIsUnit">();
    expectTypeOf(PayMachine.rules).toEqualTypeOf<Machine<typeof Pay, never, true>["rules"]>();
    expectTypeOf(
      Root.rules(StepperMachine, ({ S }) => ({
        invariants: {
          HoldIsUnit: {
            in: S.IDLE,
            check: ({ memory }) => Math.abs(memory.held.direction) === 1,
          },
        },
      })),
    ).toEqualTypeOf<typeof sharedFromMachine>();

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
    type FragToken<Id extends string> = Root.RuleToken<Id>;

    const BareSensor = trait(
      {
        id: "Home/Sensor",
        hostEvents: { Pause: {} },
        memory: { paused: FlowBuilder.initial(Schema.Boolean, false) },
      },
      () => ({ on: { Pause: { updateMemory: () => ({ paused: true }) } } }),
    );

    const RuledSensor = BareSensor.rules(({ E, turn }) => ({
      turns: {
        PausedStays: turn({
          on: E.Pause,
          check: ({ after }) => after.memory.paused,
        }),
      },
    }));

    expectTypeOf(RuledSensor.rules.PausedStays).toEqualTypeOf<
      FragToken<"Home/Sensor.PausedStays">
    >();
    expectTypeOf<keyof typeof RuledSensor.rules>().toEqualTypeOf<"PausedStays">();
    expectTypeOf(RuledSensor.rules).toEqualTypeOf<{
      readonly PausedStays: FragToken<"Home/Sensor.PausedStays">;
    }>();
    expectTypeOf(
      BareSensor.rules(({ E, turn }) => ({
        turns: {
          PausedStays: turn({
            on: E.Pause,
            check: ({ after }) => after.memory.paused,
          }),
        },
      })),
    ).toEqualTypeOf<typeof RuledSensor>();
    expectTypeOf(Sensor.rules).toEqualTypeOf<{
      readonly NonNegativeFaults: FragToken<"Home/Sensor.NonNegativeFaults">;
      readonly PausedStays: FragToken<"Home/Sensor.PausedStays">;
      readonly FaultCountNeverDrops: FragToken<"Home/Sensor.FaultCountNeverDrops">;
    }>();
    expectTypeOf(Sensor.rules.PausedStays).toEqualTypeOf<FragToken<"Home/Sensor.PausedStays">>();

    // @ts-expect-error Types R9, I12: calling .rules() twice on RuledSensor is refused
    void RuledSensor.rules(() => ({ invariants: { Twice: () => true } }));
    // @ts-expect-error Types R9, I12: promoted Sensor is already ruled so chaining .rules() is refused
    void Sensor.rules(() => ({ invariants: { Twice: () => true } }));

    // @ts-expect-error Types R9: a trait has no states, so its builder has no `S`
    void BareSensor.rules(({ S }) => ({ invariants: { Never: { in: S.ANY, check: () => true } } }));
    // @ts-expect-error Types R9: a trait has no `terminals`
    void BareSensor.rules(() => ({ terminals: [] }));
    // @ts-expect-error Types R9: a trait invariant cannot declare `in`
    void BareSensor.rules(() => ({ invariants: { Bad: { in: "IDLE", check: () => true } } }));
  });

  it("a subroutine builder has its own S and E, hostEvents included, and not its host's S", () => {
    type SubToken<Id extends string> = Root.RuleToken<Id>;

    const BareSub = subroutine(
      {
        id: "Shop/ThreeDSecure",
        states: ["OPEN", "HELP"],
        default: "OPEN",
        hostEvents: { Answered: { authId: Schema.String } },
        memory: { helpOpened: FlowBuilder.initial(Schema.Number, 0) },
      },
      () => ({}),
    );

    const RuledSub = BareSub.rules(({ S, E, turn }) => ({
      invariants: {
        HelpCounted: {
          in: S.HELP,
          check: ({ memory }) => memory.helpOpened > 0,
        },
      },
      turns: { AnsweredLeaves: turn({ on: E.Answered, check: () => true }) },
    }));

    expectTypeOf(RuledSub.rules.HelpCounted).toEqualTypeOf<
      SubToken<"Shop/ThreeDSecure.HelpCounted">
    >();
    expectTypeOf<keyof typeof RuledSub.rules>().toEqualTypeOf<"HelpCounted" | "AnsweredLeaves">();
    expectTypeOf(RuledSub.rules).toEqualTypeOf<{
      readonly HelpCounted: SubToken<"Shop/ThreeDSecure.HelpCounted">;
      readonly AnsweredLeaves: SubToken<"Shop/ThreeDSecure.AnsweredLeaves">;
    }>();
    expectTypeOf(
      BareSub.rules(({ S, E, turn }) => ({
        invariants: {
          HelpCounted: {
            in: S.HELP,
            check: ({ memory }) => memory.helpOpened > 0,
          },
        },
        turns: { AnsweredLeaves: turn({ on: E.Answered, check: () => true }) },
      })),
    ).toEqualTypeOf<typeof RuledSub>();
    expectTypeOf(ThreeDSecure.rules).toEqualTypeOf<{
      readonly HelpOpenedPositive: SubToken<"Shop/ThreeDSecure.HelpOpenedPositive">;
      readonly HelpIncrementsCount: SubToken<"Shop/ThreeDSecure.HelpIncrementsCount">;
    }>();
    expectTypeOf(ThreeDSecure.rules.HelpOpenedPositive).toEqualTypeOf<
      SubToken<"Shop/ThreeDSecure.HelpOpenedPositive">
    >();

    // @ts-expect-error Types R9, I12: calling .rules() twice on RuledSub is refused
    void RuledSub.rules(() => ({ invariants: { Twice: () => true } }));
    // @ts-expect-error Types R9, I12: promoted ThreeDSecure is already ruled so chaining .rules() is refused
    void ThreeDSecure.rules(() => ({ invariants: { Twice: () => true } }));

    // @ts-expect-error Types R9: a subroutine's `S` is its own, not its host's
    void BareSub.rules(({ S }) => ({ invariants: { X: { in: S.PAY, check: () => true } } }));
  });

  it("Story.app, Story.machine and Story.fragment derive and validate placed .each, .resumable and .resetOn tokens at depth one and two", () => {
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

    const RuledSensor = MiniSensor.rules(({ E, turn }) => ({
      turns: { PausedStays: turn({ on: E.Pause, check: ({ after }) => after.memory.paused }) },
    }));

    const MiniUpload = trait(
      {
        id: "Types/MiniUpload",
        hostEvents: { Stop: {} },
        memory: { stopped: FlowBuilder.initial(Schema.Boolean, false) },
      },
      () => ({ on: { Stop: { updateMemory: () => ({ stopped: true }) } } }),
    );

    const RuledUpload = MiniUpload.rules(({ E, turn }) => ({
      turns: { StopSticks: turn({ on: E.Stop, check: ({ after }) => after.memory.stopped }) },
    }));

    // Depth-1 placed `.each(...).resumable()` fragment in a host definition & machine.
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
            probes: { input: ({ item }) => ({ id: item.id }) },
          },
          on: { Pause: { raise: [E.probes.Pause] } },
        },
      },
    }));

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
        traits: { upload: { resetOn: () => "slot" } },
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

    const depth2Setup = runtimeSetup({
      app: app({ id: "types-depth2", machines: { thread: HostDepth2Machine } }),
    });

    const depth1MachineStory = Testing.Story.machine(HostDepth1Machine, {
      id: "types/depth1-machine",
      runRules: [],
    });

    void depth1MachineStory.rules({ expectBroken: [RuledSensor.rules.PausedStays] });

    const depth1AppStory = Testing.Story.app(depth1Setup, {
      id: "types/depth1-app",
      fixtures: [],
      runRules: [],
    });

    void depth1AppStory.rules({ off: [RuledSensor.rules.PausedStays] });

    const depth2AppStory = Testing.Story.app(depth2Setup, {
      id: "types/depth2-app",
      fixtures: [],
      runRules: [],
    });

    const judgedDepth2 = depth2AppStory.rules({ expectBroken: [RuledUpload.rules.StopSticks] });
    expectTypeOf(judgedDepth2.id).toEqualTypeOf<string>();
    expectTypeOf(depth2AppStory.rules).returns.toEqualTypeOf<typeof depth2AppStory>();

    const depth2MachineStory = Testing.Story.machine(HostDepth2Machine, {
      id: "types/depth2-machine",
      runRules: [],
    });

    void depth2MachineStory.rules({ expectBroken: [RuledUpload.rules.StopSticks] });

    const fragStory = Testing.Story.fragment(RuledUpload, {
      id: "types/upload-alone",
      runRules: [],
    });

    expectTypeOf(fragStory.rules).returns.toEqualTypeOf<typeof fragStory>();
    void fragStory.rules({ expectBroken: [RuledUpload.rules.StopSticks] });

    // @ts-expect-error Types R9: Depth-2 host does not place RuledSensor, so RuledSensor's token is refused
    void depth2AppStory.rules({ expectBroken: [RuledSensor.rules.PausedStays] });

    // @ts-expect-error Types R9: Story.fragment(RuledUpload) refuses RuledSensor's token
    void fragStory.rules({ off: [RuledSensor.rules.PausedStays] });
  });
});
