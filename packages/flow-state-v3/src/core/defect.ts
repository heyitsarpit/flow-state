import { flowError, raise } from "../error.ts";

/**
 * Throws a defect: a state Flow's own rules rule out, never an expected failure, as the
 * catalogued InvariantViolation naming the rule it broke.
 *
 * **When to use**
 *
 * Only where the core or the driver meets what a valid Compiled and step cannot produce; an
 * expected failure is a value.
 */
// RETURN_TYPE: never, so a call stands in any expression.
export const defect = (rule: string): never =>
  raise(flowError([{ code: "InvariantViolation", path: [], details: { name: rule } }]));
