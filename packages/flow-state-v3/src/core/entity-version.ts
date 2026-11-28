import { Predicate } from "effect";
import { sameValue } from "./same.ts";

/**
 * How an incoming version stands against a stored one.
 */
export type VersionOrder = "Greater" | "Equal" | "Lower" | "Incomparable";

// FLOW_STATE_ALLOW_UNKNOWN: a version has its entity's version field's type: a number, a Date or a bigint.
const orderable = (value: unknown) => {
  if (Predicate.isNumber(value)) return Number.isFinite(value) ? value : undefined;

  if (Predicate.isBigInt(value)) return value;

  if (Predicate.isDate(value)) {
    const ms = value.getTime();

    return Number.isFinite(ms) ? ms : undefined;
  }

  return undefined;
};

/**
 * Compares an incoming version with a stored one: an absent version is lower than any present
 * one, two absent are incomparable, and a number, Date or bigint compares by its numeric order; a
 * non-finite number or an invalid Date is incomparable.
 *
 * **When to use**
 *
 * Wherever the store decides whether data is newer than what it holds: a read, a frame, a write's
 * success, and a hydrate's merge.
 */
export const compareEntityVersion = (
  // FLOW_STATE_ALLOW_UNKNOWN: an incoming version, of its entity's version field's type, or absent.
  incoming: unknown,
  // FLOW_STATE_ALLOW_UNKNOWN: a stored version, of its entity's version field's type, or absent.
  stored: unknown,
): VersionOrder => {
  const missingIn = incoming === undefined;
  const missingStored = stored === undefined;

  if (missingIn && missingStored) return "Incomparable";

  if (missingStored) return "Greater";

  if (missingIn) return "Lower";

  const a = orderable(incoming);
  const b = orderable(stored);

  if (a === undefined || b === undefined || Predicate.isBigInt(a) !== Predicate.isBigInt(b))
    return "Incomparable";

  if (a > b) return "Greater";

  return a < b ? "Lower" : "Equal";
};

/**
 * Whether two field values are equal as the server would hold them: structurally, field by field.
 */
// FLOW_STATE_ALLOW_UNKNOWN: two values of one field's type.
export const schemaEquivalent = (a: unknown, b: unknown) => sameValue(a, b);
