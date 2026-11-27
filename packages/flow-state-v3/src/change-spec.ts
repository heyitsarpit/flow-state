import { Option, Result, Schema } from "effect";
import { intakeWithCause } from "./core/intake.ts";
import { type Finding, invalid } from "./error.ts";
import { endingOf } from "./events.ts";
import { checkCallbackArg } from "./handles.ts";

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
