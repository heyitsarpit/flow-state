import { Predicate, Result, Schema } from "effect";
import type { EventEntry } from "./core/compiled.ts";
import { lift, safeIsSchema } from "./core/intake.ts";
import type { Path } from "./compile-names.ts";
import type { Fields } from "./contract.ts";
import { type Finding, invalid } from "./error.ts";
import { payloadOf } from "./events.ts";
import { madeOf } from "./made.ts";

// FLOW_STATE_ALLOW_UNKNOWN: external record fields and thrown causes decoded at fragment entry.
type RawPort = unknown;

// FLOW_STATE_ALLOW_UNKNOWN: top-level port map decoded to string-keyed unknown records before inspecting cards.
const UnknownRecord = Schema.Record(Schema.String, Schema.Unknown);

const decodeRecord = (value: RawPort) => Schema.decodeUnknownResult(UnknownRecord)(value);

// RETURN_TYPE: the Compiled event entry of a port's payload.
const entryOf = (fields: Fields): EventEntry => ({
  ...payloadOf(fields),
  public: false,
  uncertain: false,
});

const liftPortFields = (
  // FLOW_STATE_ALLOW_UNKNOWN: raw fields record captured unread until fragment declaration reads it.
  rawFields: unknown,
  kind: "exit" | "callback" | "guardPort",
  at: Path,
  // FLOW_STATE_ALLOW_UNKNOWN: thrown runtime defect cause kept beside its finding.
  causes: Array<unknown>,
) => {
  const lifted = lift(rawFields, at);

  if (Result.isFailure(lifted)) {
    causes.push(lifted.failure.thrown);

    return Result.fail(lifted.failure.finding);
  }

  if (
    lifted.success.cycles.length > 0 ||
    !Predicate.isObject(lifted.success.value) ||
    Array.isArray(lifted.success.value) ||
    Predicate.isFunction(lifted.success.value)
  )
    return Result.fail(invalid(at, "WrongKind", { about: kind }));

  const badField = Object.entries(lifted.success.value).find(([, schema]) => !safeIsSchema(schema));

  if (badField !== undefined)
    return Result.fail(invalid([...at, badField[0]], "WrongKind", { about: kind }));

  const fields: Fields = Object.fromEntries(
    Object.entries(lifted.success.value).flatMap(([name, schema]) =>
      safeIsSchema(schema) ? [[name, schema]] : [],
    ),
  );

  return Result.succeed(fields);
};

// RETURN_TYPE: recursive optional unwrapping returns uniform port entry and Finding shape.
const portEntryOf = (
  kind: "exit" | "callback" | "guardPort",
  allowOptional: boolean,
  // FLOW_STATE_ALLOW_UNKNOWN: untrusted port card value validated before reading fields.
  port: unknown,
  at: Path,
  // FLOW_STATE_ALLOW_UNKNOWN: thrown runtime defect cause kept beside its finding.
  causes: Array<unknown>,
): Result.Result<{ readonly entry: EventEntry; readonly optional: boolean }, Finding> => {
  // FLOW_STATE_ALLOW_UNKNOWN: raw port fields object stored inside maker internals until read here.
  const baseCard = madeOf<{ readonly fields: unknown }>(kind)(port, at);

  if (Result.isSuccess(baseCard))
    return Result.map(liftPortFields(baseCard.success.internals.fields, kind, at, causes), (f) => ({
      entry: entryOf(f),
      optional: false,
    }));

  if (!allowOptional) return Result.fail(invalid(at, "WrongKind", { about: kind }));

  // FLOW_STATE_ALLOW_UNKNOWN: raw inner optional port marker validated recursively here.
  const optCard = madeOf<{ readonly of: unknown }>("optional")(port, at);

  if (Result.isFailure(optCard)) return Result.fail(invalid(at, "WrongKind", { about: kind }));

  return Result.map(
    portEntryOf(kind, false, optCard.success.internals.of, at, causes),
    (inner) => ({
      entry: inner.entry,
      optional: true,
    }),
  );
};

/**
 * Decodes an unknown fragment record safely into key-value pairs before building tokens.
 */
export const decodeFragmentRecord = decodeRecord;

/**
 * Validates one port dictionary (`exits`, `callbacks`, or `guards`), capturing any findings and thrown causes.
 */
export const portEntriesOf = (
  // FLOW_STATE_ALLOW_UNKNOWN: untrusted port map record decoded via Schema.Record.
  rawPorts: unknown,
  key: "exits" | "callbacks" | "guards",
  kind: "exit" | "callback" | "guardPort",
  allowOptional: boolean,
  findings: Array<Finding>,
  // FLOW_STATE_ALLOW_UNKNOWN: thrown runtime defect cause kept beside its finding.
  causes: Array<unknown>,
) => {
  if (rawPorts === undefined)
    return new Map<string, { readonly entry: EventEntry; readonly optional: boolean }>();

  const record = decodeRecord(rawPorts);

  if (Result.isFailure(record)) {
    findings.push(invalid([key], "WrongKind", { about: kind }));

    return new Map<string, { readonly entry: EventEntry; readonly optional: boolean }>();
  }

  const out = new Map<string, { readonly entry: EventEntry; readonly optional: boolean }>();

  for (const [name, port] of Object.entries(record.success)) {
    const parsed = portEntryOf(kind, allowOptional, port, [key, name], causes);

    if (Result.isFailure(parsed)) findings.push(parsed.failure);
    else out.set(name, parsed.success);
  }

  return out;
};
