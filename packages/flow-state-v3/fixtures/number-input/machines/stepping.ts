import { Effect, Option, Schema } from "effect";

/**
 * Which way a step goes: down or up.
 */
export const Direction = Schema.Literals([-1, 1]);

/**
 * How far a step goes: the step, ten steps, or a tenth of one.
 */
export const Size = Schema.Literals(["step", "large", "small"]);

const Bound = Schema.NullOr(Schema.Finite).pipe(
  Schema.withDecodingDefaultKey(Effect.succeed(null)),
);

const Flag = Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false)));

/**
 * The field's props a step reads, as its view passes them: bounds (null for none), a step (null
 * for the format's own), and whether it is a percent and how many fraction digits it shows; each
 * defaults when the view leaves it out.
 */
export const GridProps = {
  min: Bound,
  max: Bound,
  step: Bound,
  percent: Flag,
  fractionDigits: Schema.Finite.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
};

/**
 * Whether the wheel steps the field and whether it is disabled, each off unless the view says.
 */
export const Switches = { wheel: Flag, disabled: Flag };

/**
 * A field's value: a number, or null while it is empty.
 */
export const Value = Schema.NullOr(Schema.Finite);

type Amount = typeof Value.Type;

type Props = typeof Grid.Type;

const Grid = Schema.Struct(GridProps);

type Way = typeof Direction.Type;

type Reach = typeof Size.Type;

const placesOf = (n: number) => {
  if (!Number.isFinite(n) || Number.isInteger(n)) return 0;
  const [digits = "", exponent = "0"] = String(n).toLowerCase().split("e");

  return Math.max(0, (digits.split(".")[1] ?? "").length - Number(exponent));
};

const rounded = (n: number, places: number) => Number(n.toFixed(Math.min(places, 100)));

// How many steps of `size` fit in `distance`: a quotient within a few units in the last place of a
// whole number is that number, so 0.3 / 0.1 is 3 and 2^53 − 3 stays itself.
const stepsBetween = (distance: number, size: number) => {
  const quotient = distance / size;
  const whole = Math.round(quotient);

  return Math.abs(quotient - whole) <= Math.abs(quotient) * 8 * Number.EPSILON ? whole : quotient;
};

/**
 * The step a field moves by: its own, or 1, or one percent at the digits a percent shows.
 */
export const stepOf = (props: Props) =>
  props.step ?? (props.percent ? 10 ** -(2 + props.fractionDigits) : 1);

const sizeOf = (props: Props, reach: Reach) => {
  if (reach === "large") return stepOf(props) * 10;

  return reach === "small" ? stepOf(props) / 10 : stepOf(props);
};

const baseOf = (props: Props) => props.min ?? 0;

const placesFor = (props: Props, size: number) => Math.max(placesOf(size), placesOf(baseOf(props)));

const lowest = (props: Props) => props.min ?? Number.NEGATIVE_INFINITY;

/**
 * The highest value on a grid of `size` from the field's base that is within its max.
 */
export const topOf = (props: Props, size = stepOf(props)) =>
  props.max === null
    ? Number.POSITIVE_INFINITY
    : rounded(
        baseOf(props) + Math.floor(stepsBetween(props.max - baseOf(props), size)) * size,
        placesFor(props, size),
      );

const within = (props: Props, n: number, size: number) =>
  Math.min(Math.max(n, lowest(props)), topOf(props, size));

/**
 * The nearest value on the step grid, within the bounds.
 */
export const snapped = (props: Props, n: number) => {
  const size = stepOf(props);
  const base = baseOf(props);
  const onGrid = base + Math.round(stepsBetween(n - base, size)) * size;

  return rounded(within(props, onGrid, size), placesFor(props, size));
};

const along = (props: Props, from: number, way: Way, size: number) => {
  const base = baseOf(props);
  const position = stepsBetween(from - base, size);

  const toward = way > 0 ? Math.floor(position) : Math.ceil(position);
  const start = Number.isInteger(position) ? position : toward;

  return rounded(within(props, base + (start + way) * size, size), placesFor(props, size));
};

/**
 * The value one step away: from 0 when empty; a large step lands on the step grid, the others on
 * their own grid; always within the bounds.
 */
export const stepFrom = (props: Props, value: Amount, way: Way, reach: Reach) => {
  if (value === null) return along(props, 0, way, stepOf(props));

  return reach === "large"
    ? snapped(props, value + way * sizeOf(props, "large"))
    : along(props, value, way, sizeOf(props, reach));
};

/**
 * Whether the value sits at the bound a step this way moves toward.
 */
export const atBound = (props: Props, value: Amount, way: Way, reach: Reach) => {
  if (value === null) return false;
  const grid = reach === "small" ? sizeOf(props, "small") : stepOf(props);

  return way > 0 ? value >= topOf(props, grid) : value <= lowest(props);
};

/**
 * The number typed text says, or null: plain digits, or a percent with or without its sign.
 */
export const parsed = (props: Props, text: string) => {
  const trimmed = text.trim();
  const digits = props.percent && trimmed.endsWith("%") ? trimmed.slice(0, -1).trim() : trimmed;
  const n = Number(digits);

  if (digits === "" || !Number.isFinite(n)) return null;

  return props.percent ? rounded(n / 100, placesOf(n) + 2) : n;
};

/**
 * Whether the props leave a step to take: none when the step is 0 or less, or the min is above the
 * max.
 */
export const unusable = (props: Props) => {
  if (props.step !== null && props.step <= 0) return Option.some("NoStep" as const);

  return props.min !== null && props.max !== null && props.min > props.max
    ? Option.some("NoRange" as const)
    : Option.none();
};

/**
 * The change that takes a value to `to`, from 0 when empty, at the places either shows, so
 * 9.3 − 9 is 0.3.
 */
export const changeTo = (value: Amount, to: number) => {
  const from = value ?? 0;

  return rounded(to - from, Math.max(placesOf(to), placesOf(from)));
};
