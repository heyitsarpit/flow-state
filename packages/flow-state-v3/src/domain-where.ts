import { Option, Result } from "effect";
import { Operand, Where } from "./core/entity-meta.ts";
import type { InputsOf, WhereExpr } from "./domain-types.ts";
import { builder } from "./entry.ts";
import { isFieldRef, isInputRef } from "./entity.ts";
import { made, madeOf } from "./made.ts";

// FLOW_STATE_ALLOW_UNKNOWN: a condition or an operand a combinator was handed, read by its card.
type Held = unknown;

// The owner of every condition: conditions belong to no definition.
const WHERE = Symbol.for("flow-state/Where");

// A condition carries a thunk that reads the combinator's arguments only when a domain reads it.
const lazy = <U extends string>(make: () => Where) =>
  made<"where", { readonly "~inputs"?: () => U }, () => Where>("where", WHERE, {}, make);

/**
 * The core's reading of a condition the combinators built: none for a value that is not one.
 */
export const conditionOf = (value: Held) =>
  Option.map(Result.getSuccess(madeOf<() => Where>("where")(value, [])), (card) =>
    card.internals(),
  );

// An operand: a field ref, an input ref or a constant.
const operandOf = (value: Held) => {
  if (isFieldRef(value)) return Operand.Field({ field: value.field });

  if (isInputRef(value)) return Operand.Input({ name: value.input });

  return Operand.Constant({ value });
};

const termsOf = (terms: ReadonlyArray<Held>) =>
  terms.flatMap((t) => Option.toArray(conditionOf(t)));

type UsesOf<T extends ReadonlyArray<WhereExpr>> =
  T[number] extends WhereExpr<infer U> ? U : never;

/**
 * All of the conditions hold.
 */
export const and = builder("and", <const T extends ReadonlyArray<WhereExpr>>(...terms: T) =>
  lazy<UsesOf<T>>(() => Where.And({ terms: termsOf(terms) })),
);

/**
 * Any of the conditions holds.
 */
export const or = builder("or", <const T extends ReadonlyArray<WhereExpr>>(...terms: T) =>
  lazy<UsesOf<T>>(() => Where.Or({ terms: termsOf(terms) })),
);

/**
 * The condition does not hold.
 */
export const not = builder("not", <U extends string>(term: WhereExpr<U>) =>
  lazy<U>(() =>
    Where.Not({ term: Option.getOrElse(conditionOf(term), () => Where.And({ terms: [] })) }),
  ),
);

const compare =
  (op: "eq" | "gt" | "gte" | "lt" | "lte") =>
  <A, B>(left: A, right: B) =>
    lazy<InputsOf<A> | InputsOf<B>>(() =>
      Where.Compare({ op, left: operandOf(left), right: operandOf(right) }),
    );

/**
 * The operands are equal.
 */
export const eq = builder("eq", compare("eq"));

/**
 * The left operand is greater.
 */
export const gt = builder("gt", compare("gt"));

/**
 * The left operand is greater or equal.
 */
export const gte = builder("gte", compare("gte"));

/**
 * The left operand is less.
 */
export const lt = builder("lt", compare("lt"));

/**
 * The left operand is less or equal.
 */
export const lte = builder("lte", compare("lte"));

/**
 * The operand is one of a list.
 */
export const oneOf = builder("oneOf", <A, B>(left: A, values: B) =>
  lazy<InputsOf<A> | InputsOf<B>>(() =>
    Where.OneOf({ left: operandOf(left), values: operandOf(values) }),
  ),
);

/**
 * The list operand contains the value.
 */
export const contains = builder("contains", <A, B>(left: A, value: B) =>
  lazy<InputsOf<A> | InputsOf<B>>(() =>
    Where.Contains({ left: operandOf(left), value: operandOf(value) }),
  ),
);

/**
 * The operand lies between two bounds, both included.
 */
export const between = builder("between", <A, B, C>(left: A, low: B, high: C) =>
  lazy<InputsOf<A> | InputsOf<B> | InputsOf<C>>(() =>
    Where.Between({ left: operandOf(left), low: operandOf(low), high: operandOf(high) }),
  ),
);

/**
 * The range operand overlaps two bounds.
 */
export const overlaps = builder("overlaps", <A, B, C>(left: A, low: B, high: C) =>
  lazy<InputsOf<A> | InputsOf<B> | InputsOf<C>>(() =>
    Where.Overlaps({ left: operandOf(left), low: operandOf(low), high: operandOf(high) }),
  ),
);

/**
 * The operand is null.
 */
export const isNull = builder("isNull", <A>(left: A) =>
  lazy<InputsOf<A>>(() => Where.IsNull({ left: operandOf(left) })),
);

/**
 * The server decides: the store never rules the record in or out on this term.
 */
export const serverMatches = builder("serverMatches", <A>(input: A) =>
  lazy<InputsOf<A>>(() => Where.ServerMatches({ input: operandOf(input) })),
);
