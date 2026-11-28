import {
  type Array as Arr,
  Cause,
  Match,
  Option,
  Predicate,
  Result,
  Schema,
  SchemaAST,
  type SchemaIssue,
} from "effect";
import { type Finding, invalid } from "../error.ts";
import { MadeTypeId } from "../made.ts";
import { parserOf, type Walker } from "./boundary.ts";
import { Subject } from "./checks.ts";
import type { Values } from "./compiled.ts";
import { lift, type ReadFailure } from "./lift.ts";

export { lift, type Lifted, type ReadFailure } from "./lift.ts";

// FLOW_STATE_ALLOW_UNKNOWN: an authored or caller value crossing a Flow boundary before it is trusted.
type Value = unknown;

type Path = ReadonlyArray<string | number>;

type Findings = Arr.NonEmptyReadonlyArray<Finding>;

const STRICT: SchemaAST.ParseOptions = { onExcessProperty: "error", errors: "all" };

/**
 * Probes Flow's mark symbol inside Result.try, keeping any thrown trap failure instead of false.
 */
// RETURN_TYPE: explicit Result so callers can distinguish false from a throwing Proxy trap.
export const probeMade = (value: Value): Result.Result<boolean, Value> =>
  Result.try({
    try: () =>
      (Predicate.isObjectOrArray(value) || Predicate.isFunction(value)) && MadeTypeId in value,
    catch: (thrown) => thrown,
  });

/**
 * Probes Flow's mark symbol inside Result.try so Proxy traps throwing on `in` never escape.
 */
export const safeIsMadeAny = (value: Value) => Result.getOrElse(probeMade(value), () => false);

/**
 * Type guard narrowing to a non-made user callback function, catching Proxy traps on `in`.
 */
// RETURN_TYPE: a type guard narrowing to a non-made callback function.
// RETURN_TYPE: a type guard narrowing an untrusted value to a plain callable.
export const isPlainCallback = (
  value: Value,
): value is (...args: ReadonlyArray<never>) => Value => {
  if (!Predicate.isFunction(value)) return false;

  const probed = probeMade(value);

  return Result.isSuccess(probed) && !probed.success;
};

/**
 * Schema accepting only non-made callback functions.
 */
export const PlainFn = Schema.declare(isPlainCallback);

/**
 * Tests `Schema.isSchema` safely inside Result.try so hostile Proxy traps never escape.
 */
// RETURN_TYPE: a type guard narrowing to a Schema codec.
export const safeIsSchema = (value: Value): value is Schema.Codec<Value, Value> =>
  Result.getOrElse(
    Result.try(() => Schema.isSchema(value)),
    () => false,
  );

/**
 * Schema accepting only Effect Schema instances safely.
 */
export const FieldSchema = Schema.declare(safeIsSchema);

/**
 * Schema matching Effect's object form for `Duration.Input`.
 */
export const DurationObject = Schema.Struct({
  weeks: Schema.optionalKey(Schema.UndefinedOr(Schema.Number)),
  days: Schema.optionalKey(Schema.UndefinedOr(Schema.Number)),
  hours: Schema.optionalKey(Schema.UndefinedOr(Schema.Number)),
  minutes: Schema.optionalKey(Schema.UndefinedOr(Schema.Number)),
  seconds: Schema.optionalKey(Schema.UndefinedOr(Schema.Number)),
  milliseconds: Schema.optionalKey(Schema.UndefinedOr(Schema.Number)),
  microseconds: Schema.optionalKey(Schema.UndefinedOr(Schema.Number)),
  nanoseconds: Schema.optionalKey(Schema.UndefinedOr(Schema.Number)),
});

const aboutIn = (
  annotations: Option.Option<{ readonly [key: string]: Value }>,
  inherited: Subject,
) =>
  Option.getOrElse(
    Option.filter(
      Option.map(annotations, (a) => a["about"]),
      Schema.is(Subject),
    ),
    () => inherited,
  );

const aboutOf = (ast: SchemaAST.AST, inherited: Subject) =>
  aboutIn(Option.fromUndefinedOr(SchemaAST.resolve(ast)), inherited);

const wrongKind = (path: Path, about: Subject) => [invalid(path, "WrongKind", { about })];

const segment = (key: PropertyKey) => (Predicate.isNumber(key) ? key : String(key));

const isWhole = (ast: SchemaAST.AST) => SchemaAST.resolve(ast)?.["whole"] === true;

// RETURN_TYPE: recursive: the findings of one issue tree, in the decoder's walk order.
const findingsOf = (issue: SchemaIssue.Issue, path: Path, about: Subject): ReadonlyArray<Finding> =>
  Match.valueTags(issue, {
    Pointer: (pointer) => findingsOf(pointer.issue, [...path, ...pointer.path.map(segment)], about),
    Composite: (all) =>
      isWhole(all.ast)
        ? wrongKind(path, aboutOf(all.ast, about))
        : all.issues.flatMap((inner) => findingsOf(inner, path, aboutOf(all.ast, about))),
    AnyOf: (any) =>
      isWhole(any.ast)
        ? wrongKind(path, aboutOf(any.ast, about))
        : oneOf(any, path, aboutOf(any.ast, about)),
    Encoding: (encoding) => findingsOf(encoding.issue, path, aboutOf(encoding.ast, about)),
    MissingKey: () => [invalid(path, "MissingField", { about })],
    UnexpectedKey: () => [invalid(path, "UnknownField", { about })],
    InvalidType: (wrong) => wrongKind(path, aboutOf(wrong.ast, about)),
    Filter: (filter) =>
      findingsOf(
        filter.issue,
        path,
        aboutIn(Option.fromUndefinedOr(filter.filter.annotations), about),
      ),
    InvalidValue: () => wrongKind(path, about),
    Forbidden: () => wrongKind(path, about),
    OneOf: () => wrongKind(path, about),
  });

// RETURN_TYPE: recursive through findingsOf.
const oneOf = (issue: SchemaIssue.AnyOf, path: Path, about: Subject): ReadonlyArray<Finding> => {
  const [only, ...more] = issue.issues.filter((inner) => !Predicate.isTagged(inner, "InvalidType"));

  return only === undefined || more.length > 0
    ? wrongKind(path, about)
    : findingsOf(only, path, about);
};

const isPrefixOrSame = (prefix: Path, path: Path) =>
  prefix.length <= path.length && prefix.every((seg, i) => seg === path[i]);

/**
 * Why an {@link intake} refusal failed: every finding in walk order, any thrown getter/trap value,
 * and the safe lifted copy when lifting succeeded.
 */
export type IntakeFailure = {
  readonly findings: Findings;
  // FLOW_STATE_ALLOW_UNKNOWN: what reading a getter or Proxy trap threw, kept whole.
  readonly thrown: Option.Option<Value>;
  // FLOW_STATE_ALLOW_UNKNOWN: the safe copy produced by lift when reads did not throw, for callers that also report UnknownField beside body walks.
  readonly lifted: Option.Option<Value>;
};

/**
 * Lifts an outside value safely once and decodes it completely through `walkerOf`'s parser,
 * returning its findings and any thrown defect value without ever throwing on caller input.
 */
// RETURN_TYPE: the Schema's decoded type alongside its lifted value, or its IntakeFailure.
export const intakeWithCause = <S extends Schema.Constraint>(
  schema: S,
  input: Value,
  at: Path = [],
  about: Subject = "configuration",
  parseOptions: SchemaAST.ParseOptions = STRICT,
): Result.Result<{ readonly value: S["Type"]; readonly lifted: Value }, IntakeFailure> => {
  const lifted = lift(input, at);

  if (Result.isFailure(lifted))
    return Result.fail({
      findings: [lifted.failure.finding],
      thrown: Option.some(lifted.failure.thrown),
      lifted: Option.none(),
    });

  const { value: copy, cycles } = lifted.success;
  const cycleFindings = cycles.map((cyclePath) => invalid(cyclePath, "WrongKind", { about }));
  const decoded = parserOf(schema, parseOptions)(copy);

  if (Result.isSuccess(decoded)) {
    const [firstCycle, ...moreCycles] = cycleFindings;

    return firstCycle === undefined
      ? Result.succeed({ value: decoded.success, lifted: copy })
      : Result.fail({
          findings: [firstCycle, ...moreCycles],
          thrown: Option.none(),
          lifted: Option.some(copy),
        });
  }

  const issue = Cause.findError(decoded.failure);

  if (Result.isSuccess(issue)) {
    const schemaFindings = findingsOf(issue.success, at, about).filter(
      (f) => !cycles.some((c) => isPrefixOrSame(c, f.path)),
    );

    const [first, ...rest] = [...cycleFindings, ...schemaFindings];

    if (first !== undefined)
      return Result.fail({
        findings: [first, ...rest],
        thrown: Option.none(),
        lifted: Option.some(copy),
      });
  }

  const defect = Cause.findDefect(decoded.failure);

  if (Result.isSuccess(defect) && defect.success === "cycle") {
    const firstCycle = cycleFindings[0];

    return Result.fail({
      findings:
        firstCycle !== undefined
          ? [firstCycle, ...cycleFindings.slice(1)]
          : [invalid(at, "WrongKind", { about })],
      thrown: Option.none(),
      lifted: Option.some(copy),
    });
  }

  const [firstCycle, ...moreCycles] = cycleFindings;

  if (firstCycle !== undefined)
    return Result.fail({
      findings: [firstCycle, ...moreCycles],
      thrown: Option.none(),
      lifted: Option.some(copy),
    });

  return Result.fail({
    findings: [{ code: "Defect", path: at, details: { reason: "ReadThrew" } }],
    thrown: Result.getSuccess(defect),
    lifted: Option.none(),
  });
};

/**
 * Reads an outside value safely once and decodes it through its Schema (`walkerOf`'s explicit
 * stack parser), returning either the decoded value or every finding in walk order.
 */
// RETURN_TYPE: the explicit Result<Type, NonEmptyReadonlyArray<Finding>> contract for boundary intake.
export const intake = <S extends Schema.Constraint>(
  schema: S,
  input: Value,
  at: Path = [],
  about: Subject = "configuration",
  parseOptions: SchemaAST.ParseOptions = STRICT,
): Result.Result<S["Type"], Findings> =>
  Result.mapBoth(intakeWithCause(schema, input, at, about, parseOptions), {
    onSuccess: ({ value }) => value,
    onFailure: ({ findings }) => findings,
  });

const recordCopy = (walk: Walker<Values, Values>, names: ReadonlyArray<string>, copy: Value) => {
  if (!(Predicate.isObject(copy) && !Predicate.isFunction(copy) && !Array.isArray(copy)))
    return Option.none<Values>();

  if (!walk.is(copy)) return Option.none<Values>();

  const allowed = new Set(names);

  return Option.some<Values>(
    Object.fromEntries(Object.entries(copy).filter(([name]) => allowed.has(name))),
  );
};

/**
 * Lifts a sent payload once and narrows it to the Schema's own declared fields when it passes;
 * reads nothing twice and never throws on a throwing getter or Proxy trap.
 */
export const admitted = (
  walk: Walker<Values, Values>,
  names: ReadonlyArray<string>,
  given: Value,
) => {
  const lifted = lift(given);

  if (Result.isFailure(lifted) || lifted.success.cycles.length > 0) return Option.none<Values>();

  return recordCopy(walk, names, lifted.success.value);
};

/**
 * Like {@link admitted}, preserving any defect from reading `given` and keeping the safe lifted
 * copy when validation refuses fields so callers never read `given` a second time.
 */
// RETURN_TYPE: the payload validation failure preserves its optional ReadFailure and safe lifted copy.
export const admitAt = (
  walk: Walker<Values, Values>,
  names: ReadonlyArray<string>,
  given: Value,
  at: Path = [],
): Result.Result<
  Values,
  { readonly defect: Option.Option<ReadFailure>; readonly lifted: Value }
> => {
  const lifted = lift(given, at);

  if (Result.isFailure(lifted))
    return Result.fail({ defect: Option.some(lifted.failure), lifted: {} });

  if (lifted.success.cycles.length > 0)
    return Result.fail({ defect: Option.none(), lifted: lifted.success.value });

  return Option.match(recordCopy(walk, names, lifted.success.value), {
    onSome: Result.succeed,
    onNone: () => Result.fail({ defect: Option.none(), lifted: lifted.success.value }),
  });
};

/**
 * Reads only the top-level own enumerable fields of an outside object once safely without walking
 * or cloning nested values that must keep their instance identity.
 */
// RETURN_TYPE: explicit Result carrying the shallow field map or Defect/WrongKind with optional thrown value.
export const readShallowFields = (
  given: Value,
  at: Path = [],
): Result.Result<
  ReadonlyMap<string, Value>,
  { readonly finding: Finding; readonly thrown: Option.Option<Value> }
> => {
  if (
    given === null ||
    !Predicate.isObject(given) ||
    Array.isArray(given) ||
    given instanceof Map ||
    given instanceof Set
  )
    return Result.fail({
      finding: invalid(at, "WrongKind", { about: "configuration" }),
      thrown: Option.none(),
    });

  const keys = Result.try({ try: () => Object.keys(given), catch: (thrown) => thrown });

  if (Result.isFailure(keys))
    return Result.fail({
      finding: { code: "Defect", path: at, details: { reason: "ReadThrew" } },
      thrown: Option.some(keys.failure),
    });

  const entries = new Map<string, Value>();

  for (const field of keys.success) {
    const read = Result.try({
      try: () => given[field],
      catch: (thrown) => thrown,
    });

    if (Result.isFailure(read))
      return Result.fail({
        finding: { code: "Defect", path: [...at, field], details: { reason: "ReadThrew" } },
        thrown: Option.some(read.failure),
      });

    entries.set(field, read.success);
  }

  return Result.succeed(entries);
};
