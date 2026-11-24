import { Effect, Schema } from "effect";
import { definition, Flow, machine } from "../../../src/index.ts";
import { Direction, Size, Value } from "../machines/stepping.ts";

const Bound = Schema.NullOr(Schema.Number).pipe(
  Schema.withDecodingDefaultKey(Effect.succeed(null)),
);

const Flag = Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false)));

/**
 * A number field with − and + buttons, a local actor its view makes. The value is the view's: it
 * passes the value and the field's settings as props, and the field tells it each change it
 * asks for, as the amount to add.
 */
export const Stepper = definition({
  id: "Number/Stepper",
  states: ["IDLE", "HOLD_DELAY", "HOLD_REPEAT", "HOLD_STOPPED", "WHEELING"],
  events: {
    Press: { direction: Direction, size: Size },
    Release: {},
    Cancel: {},
    Wheel: { direction: Direction },
    Typed: { text: Schema.String },
    Blur: { text: Schema.String },
    Key: { key: Schema.Literals(["Home", "End"]) },
  },
  internalEvents: { RepeatDue: {}, Tick: {}, WheelDue: {} },
  memory: {
    held: Flow.initial(Schema.Struct({ direction: Direction, size: Size }), {
      direction: 1,
      size: "step",
    }),
  },
  props: {
    value: Value.pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
    min: Bound,
    max: Bound,
    step: Bound,
    percent: Flag,
    fractionDigits: Schema.Number.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
    wheel: Flag,
    disabled: Flag,
  },
  emits: { Change: { by: Schema.Number } },
  schedules: { delay: {}, repeat: {}, settle: {} },
});

/**
 * The field: idle.
 */
export const StepperMachine = machine(Stepper, ({ S }) => ({ default: S.IDLE }));
