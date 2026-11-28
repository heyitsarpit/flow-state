import { Data, Duration, Option, Predicate, Schedule as EffectSchedule } from "effect";
import type { Slot, Values } from "./compiled-slots.ts";

/**
 * An Effect Schedule a schedule steps: the host steps it, the core holds it as a value.
 */
// FLOW_STATE_ALLOW_UNKNOWN: any Effect Schedule, whatever its output; only its delays are read.
export type Series = EffectSchedule.Schedule<unknown>;

/**
 * One step of an Effect Schedule, as the host takes it: step `attempt` (1 gives the first delay)
 * of the series `id`, armed at `armedAt`, taken at `now`. It gives the step's delay in
 * milliseconds and its output, or none once the series is complete.
 */
export type StepSchedule = (request: {
  readonly id: string;
  readonly series: Series;
  readonly attempt: number;
  readonly armedAt: number;
  readonly now: number;
}) => Option.Option<{
  readonly ms: number;
  // FLOW_STATE_ALLOW_UNKNOWN: an Effect Schedule step's output, whatever its type.
  readonly output: unknown;
}>;

/**
 * What a schedule's functions read: its key (a keyed schedule's), the after memory, the context,
 * the lanes' rows and the turn's time.
 */
export type ScheduleInput = {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the user callback's `key?`: absent for an unkeyed schedule, as the Plan's API gives it
  readonly key: Values | undefined;
  readonly memory: Values;
  readonly context: Values;
  readonly props: Values;
  // FLOW_STATE_ALLOW_UNKNOWN: the lanes' rows, typed by the definition where the callback reads them.
  readonly operations: ReadonlyMap<string, ReadonlyMap<string, unknown>>;
  readonly now: number;
};

/**
 * A delay as a schedule computes it: milliseconds, or an Effect Schedule the host steps.
 */
export type Planned = Data.TaggedEnum<{ Ms: { ms: number }; Stepped: { series: Series } }>;

/**
 * Constructors and matchers for {@link Planned}.
 */
export const Planned = Data.taggedEnum<Planned>();

/**
 * Whether a delay is an Effect Schedule, as the core steps it: the types admit only Schedules with
 * no error and no services, and the host passes no input.
 */
// RETURN_TYPE: a type guard states the Schedule type it narrows to.
export const isSeries = (
  // FLOW_STATE_ALLOW_UNKNOWN: a delay of any form, told apart here.
  value: unknown,
): value is Series => EffectSchedule.isSchedule(value);

// A computed delay that is no Schedule and no number, as the Duration input its types promise; one
// that is not decodes to no Duration and refuses its turn.
const durationOf = (
  // FLOW_STATE_ALLOW_UNKNOWN: whatever a computed schedule returned.
  value: unknown,
) =>
  // SAFETY: Duration.fromInput returns none for any value that is no Duration input.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- fromInput checks the value itself
  value as Duration.Input;

/**
 * A computed delay as the core plans it: an Effect Schedule to step, or a Duration input in
 * milliseconds (a number as written; NaN when it is neither, which refuses its turn).
 */
export const plannedOf = (
  // FLOW_STATE_ALLOW_UNKNOWN: whatever a computed schedule returned, checked here.
  value: unknown,
) => {
  if (isSeries(value)) return Planned.Stepped({ series: value });

  if (Predicate.isNumber(value)) return Planned.Ms({ ms: value });

  return Planned.Ms({
    ms: Option.getOrElse(
      Option.map(Duration.fromInput(durationOf(value)), Duration.toMillis),
      () => Number.NaN,
    ),
  });
};

/**
 * When a schedule fires after its arming: a fixed delay, an Effect Schedule, or either computed
 * from the after memory, the key, the context and the arming turn's now.
 */
export type Delay = Data.TaggedEnum<{
  Fixed: { planned: Planned };
  Computed: { plan: Slot<(input: ScheduleInput) => Planned> };
}>;

/**
 * Constructors and matchers for {@link Delay}.
 */
export const Delay = Data.taggedEnum<Delay>();

/**
 * What a schedule's send maps from: the firing's metadata.
 */
export type FiringMetadata = {
  readonly name: string;
  readonly attempt: number;
  readonly armedAt: number;
  readonly dueAt: number;
  readonly firedAt: number;
  // FLOW_STATE_ALLOW_UNKNOWN: an Effect Schedule's output, whatever its type; a Duration has none.
  readonly output: unknown;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the send mapper's `key`: absent for an unkeyed schedule, as the Plan's metadata gives it
  readonly key: Values | undefined;
};

/**
 * One schedule a state declares: its delay, the event it sends (mapped from the firing's metadata
 * when the send is `E.X.from`), the events that arm and disarm it, whether its entry arms it, its
 * restart selection, its keys and its pause reasons in declaration order.
 */
export type Schedule = {
  readonly name: string;
  // The slot its delay is named by (`states.ON.schedules.tick.schedule`).
  readonly slot: string;
  readonly send: string;
  readonly from: Option.Option<Slot<(metadata: FiringMetadata) => Values>>;
  readonly delay: Delay;
  readonly armOn: ReadonlyArray<string>;
  readonly disarmOn: ReadonlyArray<string>;
  readonly onEntry: boolean;
  // FLOW_STATE_ALLOW_UNKNOWN: a restart selection of any type, compared by Equal.equals.
  readonly restartOn: Option.Option<Slot<(input: ScheduleInput) => unknown>>;
  readonly keys: Option.Option<Slot<(input: ScheduleInput) => ReadonlyArray<Values>>>;
  readonly paused: ReadonlyArray<{
    readonly reason: string;
    readonly check: Slot<(input: ScheduleInput) => boolean>;
  }>;
};
