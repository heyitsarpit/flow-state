import { Option, Result, Schema } from "effect";
import type { Compile } from "./compile-names.ts";
import { intakeWithCause } from "./core/intake.ts";
import { type Finding, invalid } from "./error.ts";
import { endingOf } from "./events.ts";
import { checkCallbackArg } from "./handles.ts";
import { madeOf } from "./made.ts";

/**
 * What a reaction keeps for the core: the raw change spec captured unread at builder time.
 */
export type ChangeInternals = {
  readonly slot: string;
  // FLOW_STATE_ALLOW_UNKNOWN: authored change spec captured unread at builder time; read safely during compilation.
  readonly spec: unknown;
};

/**
 * Result of decoding one `C.slot.change` / `P.prop.change` entry before target handler validation.
 */
export type DecodedReaction = {
  readonly slot: string;
  readonly at: ReadonlyArray<string | number>;
  readonly foreign: boolean;
  readonly when: Option.Option<UntrustedValue>;
  readonly event: Option.Option<UntrustedValue>;
  readonly findings: ReadonlyArray<Finding>;
  readonly causes: ReadonlyArray<UntrustedValue>;
};

// FLOW_STATE_ALLOW_UNKNOWN: raw authored change spec and thrown defect causes decoded once at reaction compile.
type UntrustedValue = unknown;

// FLOW_STATE_ALLOW_UNKNOWN: a ChangeSpec field, decoded and verified cleanly inside decodeChangeSpec.
const AnySpecField = Schema.Unknown;

const ChangeSpecSchema = Schema.Struct({
  when: Schema.optionalKey(Schema.UndefinedOr(AnySpecField)),
  event: Schema.optionalKey(AnySpecField),
});

const collectChangeCallback = (
  // FLOW_STATE_ALLOW_UNKNOWN: callback or mapper arg verified via checkCallbackArg.
  candidate: unknown,
  at: ReadonlyArray<string | number>,
  about: "reactionWhen" | "reactionEvent",
  found: Array<Finding>,
) => {
  const checked = checkCallbackArg(candidate, at, about);

  if (Result.isSuccess(checked)) return Option.none();

  if (Option.isSome(checked.failure.thrown)) {
    found.push(...checked.failure.findings);

    return checked.failure.thrown;
  }

  found.push(invalid(at, "WrongKind", { about }));

  return Option.none();
};

/**
 * Decodes one `C.slot.change` / `props.X.change` spec once, checking `when` and `event` callbacks cleanly.
 */
export const decodeChangeSpec = (
  // FLOW_STATE_ALLOW_UNKNOWN: captured unread by change builder; validated safely once here.
  spec: unknown,
  at: ReadonlyArray<string | number>,
) =>
  Result.match(intakeWithCause(ChangeSpecSchema, spec, at, "change"), {
    onFailure: ({ findings, thrown }) =>
      Result.fail({
        findings: Option.isSome(thrown)
          ? findings
          : ([invalid(at, "WrongKind", { about: "change" })] as const),
        thrown,
      }),
    onSuccess: ({ value }) => {
      const found: Array<Finding> = [];
      let thrown: Option.Option<UntrustedValue> = Option.none();

      if (value.when !== undefined)
        thrown = collectChangeCallback(value.when, [...at, "when"], "reactionWhen", found);

      const ending = endingOf(value.event);

      if (Option.isNone(ending))
        found.push(invalid([...at, "event"], "WrongKind", { about: "reactionEvent" }));
      else if (Option.isSome(ending.value.from)) {
        const fromThrown = collectChangeCallback(
          ending.value.from.value,
          [...at, "event"],
          "reactionEvent",
          found,
        );

        if (Option.isNone(thrown)) thrown = fromThrown;
      }

      const [first, ...rest] = found;

      if (first !== undefined) return Result.fail({ findings: [first, ...rest] as const, thrown });

      return Result.succeed({ when: Option.fromUndefinedOr(value.when), event: value.event });
    },
  });

/**
 * Decodes each reaction's spec at most once so getters are never re-read or silently dropped.
 */
// RETURN_TYPE: explicit DecodedReaction element unifies foreign and decoded branches cleanly.
export const decodeReactions = (
  reactions: ReadonlyArray<UntrustedValue>,
  key: "onContext" | "onProps",
  owner: symbol,
): ReadonlyArray<DecodedReaction> =>
  reactions.map((change, i) => {
    const at = [key, i];

    return Result.match(madeOf<ChangeInternals>("change", Option.some(owner))(change, at), {
      onFailure: () => ({
        slot: "",
        at,
        foreign: true,
        when: Option.none(),
        event: Option.none(),
        findings: [],
        causes: [],
      }),
      onSuccess: ({ internals: { slot: slotName, spec } }) =>
        Result.match(decodeChangeSpec(spec, at), {
          onSuccess: ({ when, event }) => ({
            slot: slotName,
            at,
            foreign: false,
            when,
            event: Option.some(event),
            findings: [],
            causes: [],
          }),
          onFailure: ({ findings, thrown }) => ({
            slot: slotName,
            at,
            foreign: false,
            when: Option.none(),
            event: Option.none(),
            findings,
            causes: Option.toArray(thrown),
          }),
        }),
    });
  });

/**
 * Collects findings for `onContext` / `onProps` reactions: foreign change tokens, foreign events,
 * unhandled events, or duplicate `(slot, event)` reactions.
 */
export const reactionFindings = (
  compile: Compile,
  reactions: ReadonlyArray<DecodedReaction>,
  handles: (tag: string) => boolean,
) => {
  const named = new Set<string>();

  return reactions.flatMap((reaction) => {
    if (reaction.foreign) return [invalid(reaction.at, "ForeignToken", { about: "change" })];

    if (Option.isNone(reaction.event)) return [];

    const ending = endingOf(reaction.event.value);

    if (Option.isNone(ending)) return [];

    const tag = ending.value.event;
    const name = `${reaction.slot}.${tag}`;
    const twice = named.has(name);

    named.add(name);

    if (!compile.sends.has(ending.value.token))
      return [invalid([...reaction.at, "event"], "ForeignToken")];

    if (!handles(tag))
      return [invalid([...reaction.at, "event"], "ReactionUnhandled", { name: tag })];

    if (twice)
      return [invalid(reaction.at, "DuplicateReaction", { name: reaction.slot, other: tag })];

    return [];
  });
};
