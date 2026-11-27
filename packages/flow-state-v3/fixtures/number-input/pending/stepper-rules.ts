import { machine, rules } from "../../../src/index.ts";
import { Story } from "../../../src/host/testing/index.ts";
import { Stepper, StepperMachine } from "../machines/stepper.ts";

/**
 * Shared rules of the number stepper (Rules O1, O3): holding keeps a unit step direction,
 * repeating never runs while disabled, typing stays idle, and blurring returns to idle.
 */
export const stepperRules = rules(Stepper, ({ S, E, turn }) => ({
  invariants: {
    HoldDirectionIsUnit: {
      in: S.HOLD_REPEAT,
      check: ({ memory }) => memory.held.direction === 1 || memory.held.direction === -1,
    },
    NeverRepeatsWhenDisabled: {
      in: S.HOLD_REPEAT,
      check: ({ props }) => !props.disabled,
    },
  },
  turns: {
    TypedStaysIdle: turn({
      on: E.Typed,
      check: ({ after }) => after.state === "IDLE",
    }),
    BlurLeavesToIdle: turn({
      on: E.Blur,
      check: ({ after }) => after.state === "IDLE",
    }),
  },
}));

/**
 * The stepper machine with its declared rules attached.
 */
export const RuledStepperMachine = StepperMachine.rules(stepperRules);

/**
 * A planted faulty stepper sharing `stepperRules`: `Typed` enters `HOLD_DELAY` instead of staying
 * `IDLE`, breaking `TypedStaysIdle`, and disabling props still allows holding.
 */
export const BrokenStepperMachine = machine(Stepper, ({ S, emits }) => ({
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
    HOLD_DELAY: {
      on: { Release: S.IDLE },
    },
    HOLD_REPEAT: {
      on: { Release: S.IDLE },
    },
    HOLD_STOPPED: {},
    WHEELING: {},
  },
})).rules(stepperRules);

/**
 * Clean ruled stepper run: holds, releases, types, and blurs without breaking any rule.
 */
export const stepperRuledUsual = Story.machine(RuledStepperMachine, {
  id: "number-input/ruled-usual",
  props: { value: 5, min: 0, max: 20, step: 1, wheel: true },
  runRules: [],
})
  .send(Stepper.E.Press({ direction: 1, size: "step" }))
  .advance("400 millis")
  .checkpoint("repeating")
  .send(Stepper.E.Release())
  .send(Stepper.E.Typed({ text: "12" }))
  .props({ value: 12 })
  .send(Stepper.E.Blur({ text: "12" }))
  .checkpoint("settled");

/**
 * Inverted wrong-ending Story: the broken stepper moves into `HOLD_DELAY` on `Typed`, expected at
 * step 1 on `TypedStaysIdle`.
 */
export const setUnclamped = Story.machine(BrokenStepperMachine, {
  id: "number-input/set-unclamped",
  props: { value: 5, min: 0, max: 20, step: 1 },
  runRules: [],
})
  .rules({ expectBroken: [{ rule: BrokenStepperMachine.rules.TypedStaysIdle, step: 1 }] })
  .send(Stepper.E.Typed({ text: "99" }))
  .checkpoint("after-type");

/**
 * Expected break that never occurs: fails `neverBroke` because `HOLD_REPEAT` runs only while
 * enabled.
 */
export const expectedNeverBroke = Story.machine(RuledStepperMachine, {
  id: "number-input/never-broke",
  props: { value: 5, min: 0, max: 20, step: 1, disabled: false },
  runRules: [],
})
  .rules({ expectBroken: [RuledStepperMachine.rules.NeverRepeatsWhenDisabled] })
  .send(Stepper.E.Press({ direction: 1, size: "step" }))
  .advance("400 millis")
  .checkpoint("repeating");
