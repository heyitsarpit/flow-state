import { Predicate, Result } from "effect";
import { isUncertain } from "./config.ts";
import { lift, safeIsSchema } from "./core/intake.ts";
import type { Fields } from "./contract.ts";
import type { EventFields } from "./definition.ts";
import { type Finding, invalid } from "./error.ts";
import { internalsOf, madeMarker, madeOf } from "./made.ts";
import { checkName, reservedField } from "./construction.ts";

// FLOW_STATE_ALLOW_UNKNOWN: thrown runtime defect cause kept whole beside its finding.
type CauseValue = unknown;

const RESERVED_FIELD = "_tag";

const FREE_UNCERTAIN = Symbol("flow-state/uncertain");

type ResolvedEventEntry = {
  readonly safe: Fields;
  readonly resolved: EventFields;
  readonly findings: ReadonlyArray<Finding>;
};

const isPlainEventRecord = (x: CauseValue): x is Readonly<Record<string, CauseValue>> =>
  Predicate.isObject(x) &&
  !Array.isArray(x) &&
  !Predicate.isFunction(x) &&
  !(x instanceof Map || x instanceof Set || Predicate.isDate(x) || Predicate.isRegExp(x));

const eventFieldsOf = (
  fields: EventFields,
  at: ReadonlyArray<string | number>,
  causes: Array<CauseValue>,
) => {
  if (!isUncertain(fields)) return Result.succeed(fields);

  // FLOW_STATE_ALLOW_UNKNOWN: Flow.uncertain stores its raw fields record until definition resolves it.
  const raw = internalsOf<{ readonly fields: unknown }>("uncertain", fields).fields;
  const lifted = lift(raw, at);

  if (Result.isFailure(lifted)) {
    causes.push(lifted.failure.thrown);

    return Result.fail(lifted.failure.finding);
  }

  if (lifted.success.cycles.length > 0 || !isPlainEventRecord(lifted.success.value))
    return Result.fail(invalid(at, "WrongKind", { about: "events" }));

  return Result.succeed(lifted.success.value);
};

// The fields that are Schemas.
// RETURN_TYPE: the Fields a definition's tokens are built from.
const schemasOf = (fields: Readonly<Record<string, CauseValue>>): Fields =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([field, schema]) =>
      safeIsSchema(schema) ? [[field, schema]] : [],
    ),
  );

const eventFieldFindings = (
  resolved: Readonly<Record<string, CauseValue>>,
  key: "events" | "internalEvents",
  name: string,
) =>
  Object.entries(resolved).flatMap(([field, schema]) => {
    const found: Array<Finding> = [];

    if (field === RESERVED_FIELD)
      found.push(reservedField([key, name, field], `${name}'s payload`));

    if (!safeIsSchema(schema))
      found.push(invalid([key, name, field], "WrongKind", { about: "events" }));

    return found;
  });

// A field marked `Flow.private`, as its Schema marked sensitive so exported evidence digests it;
// any other field as given.
const unwrapped = (fields: Readonly<Record<string, CauseValue>>) =>
  Object.fromEntries(
    Object.entries(fields).map(([field, value]) => {
      const inner = Result.match(madeOf<{ readonly field: CauseValue }>("private")(value, []), {
        onSuccess: (card) => card.internals.field,
        onFailure: () => value,
      });

      return [
        field,
        inner !== value && safeIsSchema(inner) ? inner.annotate({ sensitive: true }) : inner,
      ];
    }),
  );

// RETURN_TYPE: explicit entry shape unifies plain and uncertain branches without widening.
const resolveEventEntry = (
  name: string,
  fields: EventFields,
  key: "events" | "internalEvents",
  causes: Array<CauseValue>,
): ResolvedEventEntry => {
  const nameChecks = checkName(name, [key, name]);

  if (!isUncertain(fields)) {
    const plain = unwrapped(fields);
    const entryFindings = eventFieldFindings(plain, key, name);
    const safe: Fields = entryFindings.length === 0 ? schemasOf(plain) : {};
    const resolved: EventFields = safe;

    return { safe, resolved, findings: [...nameChecks, ...entryFindings] };
  }

  const parsed = eventFieldsOf(fields, [key, name], causes);

  if (Result.isFailure(parsed)) {
    const safe: Fields = {};

    const resolved: EventFields = madeMarker<"uncertain", { readonly fields: Fields }>(
      "uncertain",
      FREE_UNCERTAIN,
      { fields: {} },
    );

    return { safe, resolved, findings: [...nameChecks, parsed.failure] };
  }

  const plain = unwrapped(parsed.success);
  const entryFindings = eventFieldFindings(plain, key, name);
  const validFields: Fields = entryFindings.length === 0 ? schemasOf(plain) : {};

  const resolved: EventFields = madeMarker<"uncertain", { readonly fields: Fields }>(
    "uncertain",
    FREE_UNCERTAIN,
    { fields: validFields },
  );

  return { safe: validFields, resolved, findings: [...nameChecks, ...entryFindings] };
};

/**
 * Validates and resolves every `Flow.uncertain` event entry once cleanly before tokens or envelopes are built.
 */
export const resolveEvents = (
  events: Readonly<Record<string, EventFields>>,
  key: "events" | "internalEvents",
  causes: Array<CauseValue>,
) => {
  const resolvedPairs = Object.entries(events).map(
    ([name, fields]) => [name, resolveEventEntry(name, fields, key, causes)] as const,
  );

  return {
    resolved: Object.fromEntries(resolvedPairs.map(([name, entry]) => [name, entry.resolved])),
    safe: Object.fromEntries(resolvedPairs.map(([name, entry]) => [name, entry.safe])),
    findings: resolvedPairs.flatMap(([, entry]) => entry.findings),
  };
};

/**
 * Collects event declaration findings across `events` or `internalEvents`.
 */
export const eventFindings = (
  events: Readonly<Record<string, EventFields>>,
  key: "events" | "internalEvents",
  causes: Array<CauseValue>,
) => resolveEvents(events, key, causes).findings;

/**
 * Flags internal events that duplicate a public event name.
 */
export const publicAndInternal = (
  events: Readonly<Record<string, EventFields>>,
  internal: Readonly<Record<string, EventFields>>,
) =>
  Object.keys(internal)
    .filter((name) => Object.hasOwn(events, name))
    .map((name) =>
      invalid(["internalEvents", name], "DuplicateName", { about: "publicEvent", name }),
    );
