import { Effect, Option, Schema } from "effect";
import { definition, deny, Flow, machine } from "../../../src/index.ts";
import {
  atBound,
  changeTo,
  Direction,
  GridProps,
  parsed,
  Size,
  snapped,
  stepFrom,
  Switches,
  unusable,
  Value,
} from "./stepping.ts";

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
    ...GridProps,
    ...Switches,
  },
  emits: { Change: { by: Schema.Number } },
  schedules: { delay: {}, repeat: {}, settle: {} },
});

type Props = typeof Stepper.Props.Type;

type Memory = typeof Stepper.Memory.Type;

type Move = Memory["held"];

// A field its view disabled refuses every change.
const unlocked = ({ props }: { readonly props: Props }) => !props.disabled || deny("Disabled");

// Props with no step to take (a step of 0, a min above the max) refuse every change.
const usable = ({ props }: { readonly props: Props }) =>
  Option.match(unusable(props), { onNone: () => true as const, onSome: (why) => deny(why) });

const stepped = (props: Props, move: Move) =>
  changeTo(props.value, stepFrom(props, props.value, move.direction, move.size));

// A step that moves nothing, at the bound it goes toward or clamped back to the value, is refused.
const free = (props: Props, move: Move) =>
  (!atBound(props, props.value, move.direction, move.size) && stepped(props, move) !== 0) ||
  deny("AtBound");

// The value typed text asks for while it is a number within the bounds.
const typedTo = (props: Props, text: string) =>
  Option.filter(
    Option.fromNullOr(parsed(props, text)),
    (n) => n >= (props.min ?? n) && n <= (props.max ?? n),
  );

// The value the field's text asks for when it is left: snapped to the grid, within the bounds.
const leftTo = (props: Props, text: string) =>
  Option.map(Option.fromNullOr(parsed(props, text)), (n) => snapped(props, n));

// The bound Home or End asks for: the min, or the highest value on the grid within the max.
const boundTo = (props: Props, key: (typeof Stepper.E.Key.Type)["key"]) =>
  key === "Home"
    ? Option.fromNullOr(props.min)
    : Option.map(Option.fromNullOr(props.max), (max) => snapped(props, max));

// A change asked for that moves the value; none when it lands where the value is.
const asks = (props: Props, to: Option.Option<number>, none: string) =>
  Option.match(to, {
    onNone: () => deny(none),
    onSome: (n) => changeTo(props.value, n) !== 0 || deny("Unchanged"),
  });

const byOf = (props: Props, to: Option.Option<number>) =>
  changeTo(props.value, Option.getOrThrow(to));

/**
 * A number field with − and + buttons: a press asks for a step at once, a hold asks again at 400
 * ms and every 60 ms after until a bound; the wheel, when on, asks for a step a turn and settles
 * 300 ms after its last; typing asks for the typed value while it is a number within the bounds,
 * and leaving the field asks for it clamped and snapped; Home and End ask for the bounds. Each
 * change is told to the view as the amount to add, from the value the view passes, and never
 * stored; a change that would land where the value is asks for nothing.
 */
export const StepperMachine = machine(Stepper, ({ S, E, emits }) => {
  const release = { target: S.IDLE };

  const again = {
    guard: [
      unlocked,
      usable,
      ({ props, memory }: { readonly props: Props; readonly memory: Memory }) =>
        free(props, memory.held),
    ],
    emit: [emits.Change.from(({ props, memory }) => ({ by: stepped(props, memory.held) }))],
  };

  return {
    default: S.IDLE,
    states: {
      IDLE: {
        on: {
          Press: {
            guard: [unlocked, usable, ({ props, event }) => free(props, event)],
            target: S.HOLD_DELAY,
            updateMemory: ({ event }) => ({
              held: { direction: event.direction, size: event.size },
            }),
            emit: [emits.Change.from(({ props, event }) => ({ by: stepped(props, event) }))],
          },
          Wheel: {
            guard: [
              ({ props }) => props.wheel || deny("WheelOff"),
              unlocked,
              usable,
              ({ props, event }) => free(props, { direction: event.direction, size: "step" }),
            ],
            target: S.WHEELING,
            emit: [
              emits.Change.from(({ props, event }) => ({
                by: stepped(props, { direction: event.direction, size: "step" }),
              })),
            ],
          },
          Typed: {
            guard: [
              unlocked,
              usable,
              ({ props, event }) => asks(props, typedTo(props, event.text), "NotInRange"),
            ],
            emit: [
              emits.Change.from(({ props, event }) => ({
                by: byOf(props, typedTo(props, event.text)),
              })),
            ],
          },
          Blur: {
            guard: [
              unlocked,
              usable,
              ({ props, event }) => asks(props, leftTo(props, event.text), "NotANumber"),
            ],
            emit: [
              emits.Change.from(({ props, event }) => ({
                by: byOf(props, leftTo(props, event.text)),
              })),
            ],
          },
          Key: {
            guard: [
              unlocked,
              usable,
              ({ props, event }) => asks(props, boundTo(props, event.key), "NoBound"),
            ],
            emit: [
              emits.Change.from(({ props, event }) => ({
                by: byOf(props, boundTo(props, event.key)),
              })),
            ],
          },
        },
      },
      HOLD_DELAY: {
        schedules: { delay: { schedule: "400 millis", send: E.RepeatDue } },
        on: {
          RepeatDue: [{ ...again, target: S.HOLD_REPEAT }, { target: S.HOLD_STOPPED }],
          Release: release,
          Cancel: release,
        },
      },
      HOLD_REPEAT: {
        schedules: {
          repeat: { schedule: "60 millis", send: E.Tick, armOn: [Flow.entry, E.Tick] },
        },
        on: { Tick: [again, { target: S.HOLD_STOPPED }], Release: release, Cancel: release },
      },
      HOLD_STOPPED: { on: { Release: release, Cancel: release } },
      WHEELING: {
        schedules: {
          settle: { schedule: "300 millis", send: E.WheelDue, armOn: [Flow.entry, E.Wheel] },
        },
        on: {
          Wheel: {
            guard: [
              ({ props }) => props.wheel || deny("WheelOff"),
              unlocked,
              usable,
              ({ props, event }) => free(props, { direction: event.direction, size: "step" }),
            ],
            emit: [
              emits.Change.from(({ props, event }) => ({
                by: stepped(props, { direction: event.direction, size: "step" }),
              })),
            ],
          },
          WheelDue: release,
          Blur: release,
        },
      },
    },
  };
}).rules(({ S, E, turn }) => ({
  invariants: {
    HoldDirectionIsUnit: {
      in: S.HOLD_REPEAT,
      check: ({ memory }) => Math.abs(memory.held.direction) === 1,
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
