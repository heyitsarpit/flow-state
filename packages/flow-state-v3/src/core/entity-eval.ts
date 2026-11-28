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

const valueOf = (operand: Operand, record: RecordView, input: Values): Read =>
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

const compare = (op: "eq" | "gt" | "gte" | "lt" | "lte", a: Read, b: Read): EvalOutcome => {
  if (a === ABSENT || b === ABSENT || a === null || b === null) return "Maybe";

  if (op === "eq") {
    if (Predicate.isDate(a) || Predicate.isDate(b)) return "Maybe";

    if (
      Predicate.isNumber(a) &&
      Predicate.isNumber(b) &&
      !(Number.isFinite(a) && Number.isFinite(b))
    )
      return "Maybe";

    return a === b ? "Yes" : "No";
  }

  const x = comparable(a);
  const y = comparable(b);

  // Two Dates at the same millisecond may differ below it: the store cannot tell.
  if (
    Predicate.isDate(a) &&
    Predicate.isDate(b) &&
    Option.isSome(x) &&
    Option.isSome(y) &&
    x.value === y.value
  )
    return "Maybe";

  if (Option.isNone(x) || Option.isNone(y)) {
    if (Predicate.isString(a) && Predicate.isString(b)) return "Maybe";

    return "Maybe";
  }

  const ORDERED = {
    gt: x.value > y.value,
    gte: x.value >= y.value,
    lt: x.value < y.value,
    lte: x.value <= y.value,
  } as const;

  return ORDERED[op] ? "Yes" : "No";
};

const all = (outcomes: ReadonlyArray<EvalOutcome>): EvalOutcome => {
  if (outcomes.includes("No")) return "No";

  return outcomes.includes("Maybe") ? "Maybe" : "Yes";
};

const any = (outcomes: ReadonlyArray<EvalOutcome>): EvalOutcome => {
  if (outcomes.includes("Yes")) return "Yes";

  return outcomes.includes("Maybe") ? "Maybe" : "No";
};

/**
 * A list read's condition over one record: Yes or No only when every field it reads is held and
 * each operator is definite; Maybe otherwise. An absent optional input drops its term under the
 * root or an And, and is Maybe elsewhere.
 */
export const evalWhere = (where: Where, record: RecordView, input: Values): EvalOutcome => {
  const go = (w: Where, top: boolean): EvalOutcome =>
    Where.$match(w, {
      And: ({ terms }) => all(terms.flatMap((t) => (droppedAt(t, top) ? [] : [go(t, top)]))),
      Or: ({ terms }) => any(terms.map((t) => go(t, false))),
      Not: ({ term }) => notOf[go(term, false)],
      Compare: ({ op, left, right }) =>
        compare(op, valueOf(left, record, input), valueOf(right, record, input)),
      OneOf: ({ left, values }) => {
        const a = valueOf(left, record, input);
        const list = valueOf(values, record, input);

        if (a === ABSENT || !Array.isArray(list) || list.length === 0) return "Maybe";

        return any(list.map((v) => compare("eq", a, v)));
      },
      Contains: ({ left, value }) => {
        const list = valueOf(left, record, input);
        const v = valueOf(value, record, input);

        if (!Array.isArray(list) || v === ABSENT) return "Maybe";

        return any(list.map((item) => compare("eq", item, v)));
      },
      Between: ({ left, low, high }) => {
        const a = valueOf(left, record, input);
        const lo = valueOf(low, record, input);
        const hi = valueOf(high, record, input);

        return all([
          ...(lo === ABSENT ? [] : [compare("gte", a, lo)]),
          ...(hi === ABSENT ? [] : [compare("lte", a, hi)]),
        ]);
      },
      Overlaps: (): EvalOutcome => "Maybe",
      IsNull: ({ left }) => {
        const a = valueOf(left, record, input);

        if (a === ABSENT) return "Maybe";

        return a === null ? "Yes" : "No";
      },
      ServerMatches: (): EvalOutcome => "Maybe",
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
export const fieldsRead = (where: Where): ReadonlySet<string> => {
  const found = new Set<string>();

  const use = (o: Operand) => {
    if (Operand.$is("Field")(o)) found.add(o.field);
  };

  const walk = (w: Where): void =>
    Where.$match(w, {
      And: ({ terms }) => terms.forEach(walk),
      Or: ({ terms }) => terms.forEach(walk),
      Not: ({ term }) => walk(term),
      Compare: ({ left, right }) => [left, right].forEach(use),
      OneOf: ({ left, values }) => [left, values].forEach(use),
      Contains: ({ left, value }) => [left, value].forEach(use),
      Between: ({ left, low, high }) => [left, low, high].forEach(use),
      Overlaps: ({ left, low, high }) => [left, low, high].forEach(use),
      IsNull: ({ left }) => use(left),
      ServerMatches: () => undefined,
    });

  walk(where);

  return found;
};

/**
 * Whether records arrive in an order's order: each adjacent pair compares at most equal; a pair
 * with a field the store cannot compare is skipped.
 */
export const inOrder = (order: OrderSpec, records: ReadonlyArray<Values>) => {
  const cmp = (a: Values, b: Values) => {
    for (const { field, direction } of order.terms) {
      const x = a[field];
      const y = b[field];
      const sign = direction === "asc" ? 1 : -1;
      const nx = comparable(x);
      const ny = comparable(y);

      if (Option.isSome(nx) && Option.isSome(ny)) {
        if (nx.value !== ny.value) return (nx.value - ny.value) * sign;
      } else if (Predicate.isString(x) && Predicate.isString(y)) {
        if (x !== y) return byCodeUnits(x, y) * sign;
      } else if (Predicate.isBoolean(x) && Predicate.isBoolean(y)) {
        if (x !== y) return (Number(x) - Number(y)) * sign;
      } else return 0;
    }

    return 0;
  };

  return records.every((r, i) => i === 0 || cmp(records[i - 1] ?? r, r) <= 0);
};
