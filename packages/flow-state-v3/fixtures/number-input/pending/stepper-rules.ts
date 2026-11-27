import { rules } from "../../../src/index.ts";
import { Story } from "../../../src/host/testing/index.ts";
import { Stepper, StepperMachine } from "../machines/stepper.ts";
import { runRules } from "../../rules.ts";

/**
 * NUMBER-12 declared rules of the number stepper: repeating keeps a unit direction, pressing
 * never starts while disabled, ticking stops once disabled, typing stays idle, and blurring returns
 * to idle.
 *
 * On promotion, chain `.rules(stepperRules)` onto `StepperMachine` directly in
 * `machines/stepper.ts` (removing any bare machine export) and pass `runRules` to `stories/stepper.ts`.
 */
export const stepperRules = rules(Stepper, ({ S, E, turn }) => ({
  invariants: {
    HoldDirectionIsUnit: {
      in: S.HOLD_REPEAT,
      check: ({ memory }) => memory.held.direction === 1 || memory.held.direction === -1,
    },
  },
  turns: {
    PressOnlyWhenEnabled: turn({
      on: E.Press,
      check: ({ before }) => !before.props.disabled,
    }),
    DisabledTickStops: turn({
      on: E.Tick,
      check: ({ before, after }) => !before.props.disabled || after.state === "HOLD_STOPPED",
    }),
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
 * Clean ruled stepper run: holds, releases, types, disables safely, and blurs without breaking any rule.
 */
export const stepperRuledUsual = Story.machine(StepperMachine.rules(stepperRules), {
  id: "number-input/ruled-usual",
  props: { value: 5, min: 0, max: 20, step: 1, wheel: true },
  runRules,
})
  .send(Stepper.E.Press({ direction: 1, size: "step" }))
  .advance("400 millis")
  .checkpoint("repeating")
  .props({ disabled: true })
  .advance("60 millis")
  .checkpoint("stopped-on-disable")
  .props({ disabled: false })
  .send(Stepper.E.Release())
  .send(Stepper.E.Typed({ text: "12" }))
  .props({ value: 12 })
  .send(Stepper.E.Blur({ text: "12" }))
  .checkpoint("settled");
