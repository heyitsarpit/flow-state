import { Data, Option, Predicate, Result } from "effect";
import type { BodyFunction } from "./compile-body.ts";
import type { Compiled } from "./core/compiled.ts";
import type { DefinitionInternals } from "./declaration-of.ts";
import { type Finding, flowError, flowErrorOf, raise } from "./error.ts";
import { type Container, internalsOf, madeOf } from "./made.ts";
import type { PlacementInternals } from "./placement.ts";

type Findings = readonly [Finding, ...Array<Finding>];

/**
 * A machine's construction: `Built` with its Compiled; `Refused` with its body's findings and what
 * the body threw, if it threw; `Blocked` with its definition's findings, so its body never ran.
 */
export type Construction = Data.TaggedEnum<{
  Built: { compiled: Compiled };
  Refused: {
    findings: Findings;
    // FLOW_STATE_ALLOW_UNKNOWN: what an author's callback threw, kept whole as the cause.
    cause: Option.Option<unknown>;
  };
  Blocked: { findings: Findings };
}>;

/**
 * Constructors and matchers for {@link Construction}.
 */
export const Construction = Data.taggedEnum<Construction>();

/**
 * What a machine keeps for the core under the internals key, off its public face: its
 * construction, and the body and optional rules builder it was built from, so it can be built
 * again from the same source.
 */
export type MachineInternals = {
  readonly construction: Construction;
  readonly body: BodyFunction;
  // FLOW_STATE_ALLOW_UNKNOWN: raw `.rules(...)` callback or shared build kept for `rebuilt`.
  readonly rulesBuild: Option.Option<unknown>;
};

/**
 * A construction with each finding of its body placed by `place`: a machine's at its id. A Blocked
 * construction's findings are its definition's, already at the definition's id.
 */
export const placed = (construction: Construction, place: (finding: Finding) => Finding) => {
  // RETURN_TYPE: a non-empty list stays non-empty.
  const each = (findings: Findings): Findings => [
    place(findings[0]),
    ...findings.slice(1).map(place),
  ];

  return Construction.$match(construction, {
    Built: () => construction,
    Refused: ({ findings, cause }) => Construction.Refused({ findings: each(findings), cause }),
    Blocked: () => construction,
  });
};

/**
 * A construction's Compiled, or one FlowError with every finding it holds.
 */
export const builtOrRaise = (construction: Construction) =>
  Construction.$match(construction, {
    Built: ({ compiled }) => compiled,
    Refused: ({ findings, cause }) =>
      Option.match(cause, {
        onNone: () => raise(flowError(findings)),
        onSome: (thrown) => raise(flowErrorOf(findings, thrown)),
      }),
    Blocked: ({ findings }) => raise(flowError(findings)),
  });

const constructionOf = (machine: Container) =>
  internalsOf<MachineInternals>("machine", machine).construction;

/**
 * Every finding of a machine's or a definition's construction, each at its id; none for a built
 * machine, a definition with no finding, or any other value.
 */
// RETURN_TYPE: a built machine's none and the others' tuples read as one list.
export const findingsOf = (
  // FLOW_STATE_ALLOW_UNKNOWN: a value a module exports, read as made.
  value: unknown,
): ReadonlyArray<Finding> => {
  if (!Predicate.isObject(value)) return [];

  return Result.match(madeOf<MachineInternals>("machine")(value, []), {
    onSuccess: (card) =>
      Construction.$match(card.internals.construction, {
        Built: () => [],
        Refused: ({ findings }) => findings,
        Blocked: ({ findings }) => findings,
      }),
    onFailure: () =>
      Result.match(madeOf<DefinitionInternals>("definition")(value, []), {
        onSuccess: (card) => card.internals.findings,
        onFailure: () =>
          Result.match(
            madeOf<{ readonly findings: ReadonlyArray<Finding> }>("fragment")(value, []),
            {
              onSuccess: (card) => card.internals.findings,
              onFailure: () =>
                Result.match(madeOf<PlacementInternals>("placement")(value, []), {
                  onSuccess: (card) => card.internals.findings,
                  onFailure: () => [],
                }),
            },
          ),
      }),
  });
};

/**
 * The Compiled of a machine Flow made: for code past the door that read it as a machine. A machine
 * that is not built raises one FlowError with every finding of its construction.
 */
export const compiledOf = (machine: Container) => builtOrRaise(constructionOf(machine));

/**
 * The Compiled of a value when it is a built machine Flow made; none for any other value.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a value a callback returned as a machine, read as made.
export const compiledOption = (value: unknown) =>
  Option.flatMap(Result.getSuccess(madeOf<MachineInternals>("machine")(value, [])), (card) =>
    Construction.$is("Built")(card.internals.construction)
      ? Option.some(card.internals.construction.compiled)
      : Option.none(),
  );
