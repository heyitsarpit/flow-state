import { Option, Result } from "effect";
import type { Subject } from "./core/checks.ts";
import type { EmitPort, ExitTo, Notify, PayloadInput, Raise, Values } from "./core/compiled.ts";
import type { EmitInternals } from "./emit-tokens.ts";
import { type Compile, foreign, type Path, slotOf } from "./compile-names.ts";
import { invalid } from "./error.ts";
import { checkCallbackArg, slot } from "./handles.ts";
import { type Branded, type Container, madeOf } from "./made.ts";
import { raiseOf } from "./placement.ts";

/**
 * A subroutine's exit as its body names it: `exits.X`, or `exits.X.from(f)`.
 */
export type ExitToken = Branded<"exitTo">;

/**
 * What an exit or callback token keeps for the compile: its port and its payload's mapper, none
 * for a constant empty payload.
 */
export type PortInternals = {
  readonly name: string;
  readonly from: Option.Option<(input: PayloadInput) => Values>;
};

// A port's payload as Compiled holds it, at its place.
const payloadOf = (
  compile: Compile,
  from: Option.Option<(input: never) => Values>,
  at: Path,
  about: Subject,
) => {
  if (Option.isNone(from)) return Option.none();

  const checked = checkCallbackArg(from.value, at, about);

  if (Result.isFailure(checked)) {
    compile.findings.push(...checked.failure.findings);

    if (Option.isSome(checked.failure.thrown)) compile.causes.push(checked.failure.thrown.value);

    return Option.none();
  }

  return Option.some(slot<(input: PayloadInput) => Values>(slotOf(at), from.value));
};

/**
 * The raises an alternative writes, each checked to be one of this definition's slot tokens.
 */
export const raisesOf = (compile: Compile, given: ReadonlyArray<Container>, at: Path) =>
  given.flatMap((element, i) =>
    Option.match(raiseOf(element), {
      onNone: () => {
        compile.findings.push(invalid([...at, i], "WrongKind", { about: "raise" }));

        return [];
      },
      onSome: (raise) => {
        if (raise.owner !== compile.owner) compile.findings.push(foreign([...at, i]));

        return [
          {
            slot: raise.slot,
            event: raise.event,
            payload: payloadOf(compile, raise.from, [...at, i], "raise"),
          } satisfies Raise,
        ];
      },
    }),
  );

/**
 * The callbacks an alternative notifies, each checked to be one of this fragment's ports.
 */
export const notifiesOf = (compile: Compile, given: ReadonlyArray<Container>, at: Path) =>
  given.flatMap((element, i) =>
    Result.match(madeOf<PortInternals>("notify", Option.some(compile.owner))(element, [...at, i]), {
      onFailure: (finding) => {
        compile.findings.push(finding);

        return [];
      },
      onSuccess: ({ internals }) => [
        {
          callback: internals.name,
          payload: payloadOf(compile, internals.from, [...at, i], "notify"),
        } satisfies Notify,
      ],
    }),
  );

/**
 * The emits an alternative tells, each checked to be one of this definition's emit tokens.
 */
export const emitsOf = (compile: Compile, given: ReadonlyArray<Container>, at: Path) =>
  given.flatMap((element, i) =>
    Result.match(madeOf<EmitInternals>("emit", Option.some(compile.owner))(element, [...at, i]), {
      onFailure: (finding) => {
        compile.findings.push(finding);

        return [];
      },
      onSuccess: ({ internals }) => [
        {
          name: internals.name,
          payload: payloadOf(compile, internals.from, [...at, i], "emit"),
        } satisfies EmitPort,
      ],
    }),
  );

/**
 * The callback a `whenAbandoned` element notifies, or none when the element is not a port.
 */
// FLOW_STATE_ALLOW_UNKNOWN: an authored element, recognised as made.
export const notifyOf = (compile: Compile, element: unknown, at: Path) =>
  Option.map(
    Result.getSuccess(madeOf<PortInternals>("notify", Option.some(compile.owner))(element, at)),
    ({ internals }) =>
      ({
        callback: internals.name,
        payload: payloadOf(compile, internals.from, at, "notify"),
      }) satisfies Notify,
  );

/**
 * The exit an alternative takes, by its target: an exit token of this subroutine.
 */
// FLOW_STATE_ALLOW_UNKNOWN: an authored target, recognised as made.
export const exitOf = (compile: Compile, target: unknown, at: Path) =>
  Option.map(
    Result.getSuccess(
      madeOf<PortInternals>("exitTo", Option.some(compile.owner))(target, [...at, "target"]),
    ),
    ({ internals }) =>
      ({
        exit: internals.name,
        payload: payloadOf(compile, internals.from, [...at, "target"], "exitTo"),
      }) satisfies ExitTo,
  );
