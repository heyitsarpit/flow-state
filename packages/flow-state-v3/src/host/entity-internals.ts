import { Option, Predicate } from "effect";
import type { Values } from "../core/compiled-slots.ts";
import { evalWhere } from "../core/entity-eval.ts";
import { Operand, Where } from "../core/entity-meta.ts";
import { conditionOf } from "../domain-where.ts";

// FLOW_STATE_ALLOW_UNKNOWN: an operand a test wrote by hand: a field's name on the left, or
// `{ input }` naming an input.
const handWritten = (operand: Operand, left: boolean) =>
  Operand.$match(operand, {
    Field: () => operand,
    Input: () => operand,
    Constant: ({ value }) => {
      if (left && Predicate.isString(value)) return Operand.Field({ field: value });

      if (Predicate.hasProperty(value, "input") && Predicate.isString(value.input))
        return Operand.Input({ name: value.input });

      return operand;
    },
  });

// RETURN_TYPE: a recursive rewrite names its own result.
const handWrittenWhere = (where: Where): Where =>
  Where.$match(where, {
    And: ({ terms }) => Where.And({ terms: terms.map(handWrittenWhere) }),
    Or: ({ terms }) => Where.Or({ terms: terms.map(handWrittenWhere) }),
    Not: ({ term }) => Where.Not({ term: handWrittenWhere(term) }),
    Compare: ({ op, left, right }) =>
      Where.Compare({ op, left: handWritten(left, true), right: handWritten(right, false) }),
    OneOf: ({ left, values }) =>
      Where.OneOf({ left: handWritten(left, true), values: handWritten(values, false) }),
    Contains: ({ left, value }) =>
      Where.Contains({ left: handWritten(left, true), value: handWritten(value, false) }),
    Between: ({ left, low, high }) =>
      Where.Between({
        left: handWritten(left, true),
        low: handWritten(low, false),
        high: handWritten(high, false),
      }),
    Overlaps: ({ left, low, high }) =>
      Where.Overlaps({
        left: handWritten(left, true),
        low: handWritten(low, false),
        high: handWritten(high, false),
      }),
    IsNull: ({ left }) => Where.IsNull({ left: handWritten(left, true) }),
    ServerMatches: ({ input }) => Where.ServerMatches({ input: handWritten(input, false) }),
  });

/**
 * A condition built with the combinators, evaluated over a plain record and input, for Flow's own
 * tests: a string on an operator's left names a field, and `{ input }` names an input.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a condition the combinators built, read by its hidden data.
export const evalWhereOf = (expr: unknown, record: Values, input: Values) =>
  Option.match(conditionOf(expr), {
    onNone: () => "Maybe" as const,
    onSome: (where) =>
      evalWhere(
        handWrittenWhere(where),
        (field) => (Object.hasOwn(record, field) ? Option.some(record[field]) : Option.none()),
        input,
      ),
  });
