import { Option, Predicate } from "effect";
import type { Values } from "./compiled-slots.ts";
import { Operand, type OrderSpec, Where } from "./entity-meta.ts";
import { byCodeUnits } from "./world.ts";

/**
 * A condition's three-valued answer: the record is in, out, or the store cannot tell.
 */
export type EvalOutcome = "Yes" | "No" | "Maybe";

const notOf = { Yes: "No", No: "Yes", Maybe: "Maybe" } as const satisfies Record<
  EvalOutcome,
  EvalOutcome
>;

const ABSENT = Symbol.for("flow-state/Absent");

// FLOW_STATE_ALLOW_UNKNOWN: an operand's value, or the mark of one the store does not hold.
type Read = unknown;

/**
 * What a condition reads of a record: each field's value the store holds, none for a field it
 * does not.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a field's value has its field's type.
export type RecordView = (field: string) => Option.Option<unknown>;

const valueOf = (operand: Operand, record: RecordView, input: Values) =>
  Operand.$match(operand, {
    Field: ({ field }) => Option.getOrElse(record(field), () => ABSENT),
    Input: ({ name }) => (Object.hasOwn(input, name) ? input[name] : ABSENT),
    Constant: ({ value }) => value,
  });

// A comparable number of a value: a finite number, or a valid Date's time; none otherwise.
const comparable = (value: Read) => {
  if (Predicate.isNumber(value)) return Number.isFinite(value) ? Option.some(value) : Option.none();

  if (Predicate.isDate(value)) {
    const ms = value.getTime();

    return Number.isFinite(ms) ? Option.some(ms) : Option.none();
  }

  return Option.none<number>();
};

const yesNo = (holds: boolean) => (holds ? ("Yes" as const) : ("No" as const));

// Equality is definite for two held values other than Dates (equal to the millisecond is not
// equal) and non-finite numbers.
const equal = (a: Read, b: Read) => {
  if (Predicate.isDate(a) || Predicate.isDate(b)) return "Maybe";

  const finite =
    !Predicate.isNumber(a) || !Predicate.isNumber(b) || (Number.isFinite(a) && Number.isFinite(b));

  return finite ? yesNo(a === b) : "Maybe";
};

const ORDERED = {
  gt: (x: number, y: number) => x > y,
  gte: (x: number, y: number) => x >= y,
  lt: (x: number, y: number) => x < y,
  lte: (x: number, y: number) => x <= y,
} as const;

// An ordering is definite for two comparable values; strings order by the server's collation and
// two Dates at the same millisecond may differ below it, so the store cannot tell.
const ordered = (op: keyof typeof ORDERED, a: Read, b: Read) => {
  const x = comparable(a);
  const y = comparable(b);

  if (Option.isNone(x) || Option.isNone(y)) return "Maybe";

  if (Predicate.isDate(a) && Predicate.isDate(b) && x.value === y.value) return "Maybe";

  return yesNo(ORDERED[op](x.value, y.value));
};

const compare = (op: "eq" | keyof typeof ORDERED, a: Read, b: Read) => {
  if (a === ABSENT || b === ABSENT || a === null || b === null) return "Maybe";

  return op === "eq" ? equal(a, b) : ordered(op, a, b);
};

const all = (outcomes: ReadonlyArray<EvalOutcome>) => {
  if (outcomes.includes("No")) return "No";

  return outcomes.includes("Maybe") ? "Maybe" : "Yes";
};

const any = (outcomes: ReadonlyArray<EvalOutcome>) => {
  if (outcomes.includes("Yes")) return "Yes";

  return outcomes.includes("Maybe") ? "Maybe" : "No";
};

const anyEqual = (list: Read, value: Read) =>
  !Array.isArray(list) || value === ABSENT
    ? "Maybe"
    : any(list.map((item) => compare("eq", item, value)));

/**
 * A list read's condition over one record: Yes or No only when every field it reads is held and
 * each operator is definite; Maybe otherwise. An absent optional input drops its term under the
 * root or an And, and is Maybe elsewhere.
 */
export const evalWhere = (where: Where, record: RecordView, input: Values) => {
  const read = (o: Operand) => valueOf(o, record, input);

  // RETURN_TYPE: a recursive walk names its own result.
  const go = (w: Where, top: boolean): EvalOutcome =>
    Where.$match(w, {
      And: ({ terms }) => all(terms.flatMap((t) => (droppedAt(t, top) ? [] : [go(t, top)]))),
      Or: ({ terms }) => any(terms.map((t) => go(t, false))),
      Not: ({ term }) => notOf[go(term, false)],
      Compare: ({ op, left, right }) => compare(op, read(left), read(right)),
      OneOf: ({ left, values }) => {
        const list = read(values);

        return Array.isArray(list) && list.length === 0 ? "Maybe" : anyEqual(list, read(left));
      },
      Contains: ({ left, value }) => anyEqual(read(left), read(value)),
      Between: ({ left, low, high }) => {
        const a = read(left);

        const bounds = [
          ["gte", read(low)],
          ["lte", read(high)],
        ] as const;

        return all(
          bounds.flatMap(([op, bound]) => (bound === ABSENT ? [] : [compare(op, a, bound)])),
        );
      },
      Overlaps: ({ left, low, high }) => {
        const range = read(left);

        if (!Array.isArray(range) || range.length !== 2) return "Maybe";

        // Two closed ranges overlap when each starts no later than the other ends; a bound the
        // caller left out drops alone.
        const bounds = [
          ["lte", range[0], read(high)],
          ["gte", range[1], read(low)],
        ] as const;

        return all(
          bounds.flatMap(([op, end, bound]) => (bound === ABSENT ? [] : [compare(op, end, bound)])),
        );
      },
      IsNull: ({ left }) => {
        const a = read(left);

        return a === ABSENT ? "Maybe" : yesNo(a === null);
      },
      ServerMatches: () => "Maybe" as const,
    });

  // An optional input the caller left out drops its term where its absence can only narrow less.
  const droppedAt = (w: Where, top: boolean) =>
    top &&
    Where.$is("Compare")(w) &&
    [w.left, w.right].some((o) => Operand.$is("Input")(o) && !Object.hasOwn(input, o.name));

  return go(where, true);
};

/**
 * The fields a condition reads.
 */
export const fieldsRead = (where: Where) => {
  const fields = (operands: ReadonlyArray<Operand>) =>
    operands.flatMap((o) => (Operand.$is("Field")(o) ? [o.field] : []));

  // RETURN_TYPE: a recursive walk names its own result.
  const read = (w: Where): ReadonlyArray<string> =>
    Where.$match(w, {
      And: ({ terms }) => terms.flatMap(read),
      Or: ({ terms }) => terms.flatMap(read),
      Not: ({ term }) => read(term),
      Compare: ({ left, right }) => fields([left, right]),
      OneOf: ({ left, values }) => fields([left, values]),
      Contains: ({ left, value }) => fields([left, value]),
      Between: ({ left, low, high }) => fields([left, low, high]),
      Overlaps: ({ left, low, high }) => fields([left, low, high]),
      IsNull: ({ left }) => fields([left]),
      ServerMatches: () => [],
    });

  return new Set(read(where));
};

// One order term's comparison of two values: a number, a string or a boolean pair compares; any
// other pair the store cannot compare.
const compareTerm = (x: Read, y: Read) => {
  const nx = comparable(x);
  const ny = comparable(y);

  if (Option.isSome(nx) && Option.isSome(ny)) return Option.some(nx.value - ny.value);

  if (Predicate.isString(x) && Predicate.isString(y)) return Option.some(byCodeUnits(x, y));

  if (Predicate.isBoolean(x) && Predicate.isBoolean(y)) return Option.some(Number(x) - Number(y));

  return Option.none<number>();
};

/**
 * Whether records arrive in an order's order: each adjacent pair compares at most equal; a pair
 * with a field the store cannot compare is skipped.
 */
export const inOrder = (order: OrderSpec, records: ReadonlyArray<Values>) => {
  const cmp = (a: Values, b: Values) => {
    for (const { field, direction } of order.terms) {
      const sign = direction === "asc" ? 1 : -1;
      const term = compareTerm(a[field], b[field]);

      if (Option.isNone(term)) return 0;

      if (term.value !== 0) return term.value * sign;
    }

    return 0;
  };

  return records.every((r, i) => i === 0 || cmp(records[i - 1] ?? r, r) <= 0);
};
