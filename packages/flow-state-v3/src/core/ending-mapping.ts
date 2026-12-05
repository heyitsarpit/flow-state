import { Cause, Option, Predicate } from "effect";
import { type Mapping, Operation } from "./compiled.ts";
import { Origin, type Owed } from "./ledger.ts";
import { SYSTEM_UNKNOWN_TAGS, Unknown } from "./vocabulary.ts";

type SystemUnknown = (typeof SYSTEM_UNKNOWN_TAGS)[number];

const SYSTEM_TAG_BY_NAME: ReadonlyMap<string, SystemUnknown> = new Map(
  SYSTEM_UNKNOWN_TAGS.map((tag) => [tag, tag]),
);

// FLOW_STATE_ALLOW_UNKNOWN: unknown payload schema varies by contract and is matched or stored per ending.
const UNKNOWN_BUILDERS: Readonly<Record<SystemUnknown, (value: unknown) => Unknown>> = {
  StillUnknown: (failure) => Unknown.StillUnknown({ failure }),
  Defect: (value) => Unknown.Defect({ cause: Cause.isCause(value) ? value : Cause.empty }),
  Cancelled: () => Unknown.Cancelled(),
  Restored: () => Unknown.Restored(),
  Interrupted: () => Unknown.Interrupted(),
  StorageFailure: () => Unknown.StorageFailure(),
  Disposed: () => Unknown.Disposed(),
  Abandoned: () => Unknown.Abandoned(),
};

const systemTagOf = (ending: Pick<Owed, "reason" | "origin" | "value">) =>
  Origin.$match(ending.origin, {
    Outcome: () => Option.none<SystemUnknown>(),
    Placeholder: () => Option.none<SystemUnknown>(),
    Decided: () => Option.fromUndefinedOr(SYSTEM_TAG_BY_NAME.get(ending.reason)),
    ReadBack: () =>
      ending.value === undefined ||
      ending.reason === "StillUnknown" ||
      (ending.reason === "StorageFailure" &&
        Predicate.hasProperty(ending.value, "why") &&
        ending.value.why === "StorageFailure")
        ? Option.fromUndefinedOr(SYSTEM_TAG_BY_NAME.get(ending.reason))
        : Option.none<SystemUnknown>(),
  });

const unknownTagOf = (ending: Pick<Owed, "reason" | "origin" | "value">) =>
  Option.getOrElse(systemTagOf(ending), () => "Outcome");

// FLOW_STATE_ALLOW_UNKNOWN: an ending's error or cause payload is carried verbatim inside Unknown.
/**
 * The Flow.Unknown an unknown ending carries: a Flow reason, or the contract's own error.
 */
export const unknownValueOf = (ending: Pick<Owed, "reason" | "origin" | "value">) =>
  Option.match(systemTagOf(ending), {
    onNone: () => Unknown.Outcome({ error: ending.value }),
    onSome: (tag) => UNKNOWN_BUILDERS[tag](ending.value),
  });

/**
 * The value an ending's mapper receives: a Flow.Unknown for an unknown, a Flow.NotSent tagged by
 * why for a NotSent, and the ending's own value otherwise.
 */
export const mappedValueOf = (ending: Pick<Owed, "channel" | "reason" | "origin" | "value">) => {
  if (ending.channel === "unknown") return unknownValueOf(ending);

  return ending.channel === "notSent" ? { _tag: ending.reason } : ending.value;
};

/**
 * The mapping an operation gives an ending: its channel picks the mapper, and an unknown's tag picks
 * its target or `otherwise`. None for an ending the operation leaves unmapped: a bare one, or one
 * mapped to `Flow.ignore`.
 */
// RETURN_TYPE: an Option of the operation's mapping, whichever channel selects it.
export const endingMapping = (
  operation: Operation,
  ending: Pick<Owed, "channel" | "reason" | "origin" | "value">,
): Option.Option<Mapping> => {
  // The channel picks the mapper: a NotSent never reaches a failure tag of the same name.
  const byChannel = {
    success: () =>
      Operation.$match(operation, {
        Write: (w) => w.success,
        Read: (r) => r.success,
        Stream: () => Option.none<Mapping>(),
      }),
    notSent: () =>
      Operation.$match(operation, {
        Write: (w) => w.notSent,
        Read: () => Option.none<Mapping>(),
        Stream: () => Option.none<Mapping>(),
      }),
    failure: () => Option.flatten(Option.fromUndefinedOr(operation.failure.get(ending.reason))),
    unknown: () =>
      Operation.$match(operation, {
        Write: (w) => {
          const matched = w.unknown.tags.get(unknownTagOf(ending));

          return matched !== undefined ? matched : w.unknown.otherwise;
        },
        Read: () => Option.none<Mapping>(),
        Stream: () => Option.none<Mapping>(),
      }),
  } as const satisfies Record<Owed["channel"], () => Option.Option<Mapping>>;

  return byChannel[ending.channel]();
};
