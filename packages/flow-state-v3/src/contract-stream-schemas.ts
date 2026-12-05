import { Duration, Option, Predicate, Result, Schedule, Schema, SchemaAST } from "effect";
import { encodeCanonical } from "./core/codec.ts";
import { codecsOf } from "./contract-codecs.ts";
import { ErasedEndingSchema, ServiceKeySchema } from "./contract.ts";
import type { ErasedEnding, Fields, SchemaSpec } from "./contract-types.ts";
import { flowError, invalid, raise, refuseWithCause } from "./error.ts";
import type { Ignore } from "./flow.ts";
import { isMade } from "./made.ts";
import { DurationObject, intakeWithCause, isPlainCallback, safeIsSchema } from "./core/intake.ts";
import type { FeedFailure } from "./core/rows.ts";

// FLOW_STATE_ALLOW_UNKNOWN: ending or Flow.ignore token checked after Schema decoding.
const ErasedEndingOrIgnoreSchema = Schema.declare(
  (_x: unknown): _x is ErasedEnding | Ignore => true,
);

const StreamFailureEndingsSchema = Schema.Record(Schema.String, ErasedEndingOrIgnoreSchema);

const EveryMissedSchema = Schema.Struct({
  Unproven: ErasedEndingSchema,
  Lost: ErasedEndingSchema,
  Reset: ErasedEndingSchema,
});

export const EveryOutcomesSchema = Schema.Struct({
  fills: Schema.Union([Schema.String, Schema.Literal(false)]),
  value: ErasedEndingSchema,
  missed: EveryMissedSchema,
  pages: Schema.optionalKey(Schema.UndefinedOr(ErasedEndingSchema)),
  failure: StreamFailureEndingsSchema,
});

export const LatestOutcomesSchema = Schema.Struct({
  value: Schema.optionalKey(Schema.UndefinedOr(ErasedEndingSchema)),
  failure: Schema.optionalKey(Schema.UndefinedOr(StreamFailureEndingsSchema)),
});

export const FEED_FAILURE_TAGS: ReadonlyArray<FeedFailure["_tag"]> = [
  "Closed",
  "Silent",
  "Flapping",
  "Defect",
  "Interrupted",
];

// FLOW_STATE_ALLOW_UNKNOWN: erased Schema codec type for contract field dictionaries.
type UnknownCodec = Schema.Codec<unknown, unknown>;

// FLOW_STATE_ALLOW_UNKNOWN: backoff base and max durations accept polymorphic Duration.Input validated later.
const UnknownDurationField = Schema.Unknown;

// FLOW_STATE_ALLOW_UNKNOWN: stream schedule/idleTime validated via Schedule.isSchedule or parseDurationMs.
const UnknownRuntimeConfig = Schema.Unknown;

// Backoff schedule struct accepted by stream reconnect configuration.
const BackoffSchema = Schema.Struct({
  base: UnknownDurationField,
  factor: Schema.optionalKey(Schema.UndefinedOr(Schema.Number)),
  max: Schema.optionalKey(Schema.UndefinedOr(UnknownDurationField)),
  attempts: Schema.optionalKey(Schema.UndefinedOr(Schema.Number)),
});

const SchemaSpecSchema = Schema.declare(
  (x: unknown): x is SchemaSpec =>
    safeIsSchema(x) ||
    (Predicate.isReadonlyObject(x) &&
      !Array.isArray(x) &&
      Object.values(x).every((v) => safeIsSchema(v))),
);

const PlainFnSchema = Schema.declare(
  (x: unknown): x is (...args: ReadonlyArray<never>) => unknown => isPlainCallback(x),
);

const WhileFnSchema = Schema.declare(
  // FLOW_STATE_ALLOW_UNKNOWN: error value type varies by stream contract.
  (x: unknown): x is (error: unknown) => boolean => isPlainCallback(x),
);

export const StreamConfigSchema = Schema.Struct({
  id: Schema.String,
  input: SchemaSpecSchema,
  output: SchemaSpecSchema,
  key: Schema.Array(Schema.String),
  services: Schema.Array(ServiceKeySchema),
  delivers: Schema.Literals(["every", "latest"]),
  position: Schema.optionalKey(Schema.UndefinedOr(Schema.String)),
  catchUp: Schema.optionalKey(Schema.UndefinedOr(PlainFnSchema)),
  reconnect: Schema.optionalKey(
    Schema.UndefinedOr(
      Schema.Struct({
        while: Schema.optionalKey(Schema.UndefinedOr(WhileFnSchema)),
        schedule: Schema.optionalKey(Schema.UndefinedOr(UnknownRuntimeConfig)),
      }),
    ),
  ),
  idleTime: Schema.optionalKey(Schema.UndefinedOr(UnknownRuntimeConfig)),
  subscribe: PlainFnSchema,
});

const admitMillis = (ms: number, allowInfinity: boolean) => {
  if (allowInfinity) return ms >= 0 && !Number.isNaN(ms) ? Option.some(ms) : Option.none();

  return Number.isFinite(ms) && ms >= 0 ? Option.some(ms) : Option.none();
};

const parseTupleDuration = (
  // FLOW_STATE_ALLOW_UNKNOWN: tuple elements are runtime configuration values checked for numbers.
  x: ReadonlyArray<unknown>,
  allowInfinity: boolean,
) => {
  if (x.length !== 2 || !Predicate.isNumber(x[0]) || !Predicate.isNumber(x[1]))
    return Option.none<number>();

  return Option.flatMap(Duration.fromInput([x[0], x[1]]), (d) =>
    admitMillis(Duration.toMillis(d), allowInfinity),
  );
};

export const parseDurationMs = (
  // FLOW_STATE_ALLOW_UNKNOWN: duration value checked for supported finite/infinite Duration forms.
  x: unknown,
  allowInfinity: boolean,
) => {
  if (Predicate.isNumber(x)) return admitMillis(x, allowInfinity);

  if (Predicate.isBigInt(x)) {
    const num = Number(x);

    return Number.isSafeInteger(num) ? admitMillis(num, allowInfinity) : Option.none<number>();
  }

  if (Predicate.isString(x)) {
    if (allowInfinity && x === "Infinity") return Option.some(Number.POSITIVE_INFINITY);

    return Option.flatMap(Schema.decodeUnknownOption(Schema.DurationFromString)(x), (d) =>
      admitMillis(Duration.toMillis(d), allowInfinity),
    );
  }

  if (Duration.isDuration(x)) return admitMillis(Duration.toMillis(x), allowInfinity);

  if (Array.isArray(x)) return parseTupleDuration(x, allowInfinity);

  return Option.flatMap(
    Schema.decodeUnknownOption(DurationObject)(x, { onExcessProperty: "error" }),
    (obj) =>
      Option.flatMap(Duration.fromInput(obj), (d) =>
        admitMillis(Duration.toMillis(d), allowInfinity),
      ),
  );
};

const EFFECT_GETTER_TAGS: ReadonlySet<string> = new Set([
  "TransformEffect",
  "TransformOptionalEffect",
]);

const hasTagInSet = (
  // FLOW_STATE_ALLOW_UNKNOWN: internal transformation getter checked safely via Predicate.
  node: unknown,
) =>
  Predicate.isObject(node) &&
  Predicate.hasProperty(node, "_tag") &&
  Predicate.isString(node._tag) &&
  EFFECT_GETTER_TAGS.has(node._tag);

const isEffectfulLink = (
  // FLOW_STATE_ALLOW_UNKNOWN: internal SchemaAST encoding transformation inspected safely.
  transformation: unknown,
) => {
  if (!Predicate.isObject(transformation) || !Predicate.hasProperty(transformation, "_tag"))
    return false;

  if (Predicate.isTagged(transformation, "Middleware")) return true;

  return (
    Predicate.isTagged(transformation, "Transformation") &&
    Predicate.hasProperty(transformation, "decode") &&
    Predicate.hasProperty(transformation, "encode") &&
    (hasTagInSet(transformation.decode) || hasTagInSet(transformation.encode))
  );
};

const childrenOfAst = (ast: SchemaAST.AST) => {
  const links = (ast.encoding ?? []).map((link) => link.to);

  if (SchemaAST.isDeclaration(ast)) return [...links, ...ast.typeParameters];

  if (SchemaAST.isArrays(ast)) return [...links, ...ast.elements, ...ast.rest];

  if (SchemaAST.isObjects(ast))
    return [
      ...links,
      ...ast.propertySignatures.map((p) => p.type),
      ...ast.indexSignatures.flatMap((i) => [i.parameter, i.type]),
    ];

  if (SchemaAST.isUnion(ast)) return [...links, ...ast.types];

  return SchemaAST.isSuspend(ast) ? [...links, ast.thunk()] : links;
};

export const hasEffectfulTransform = (root: SchemaAST.AST) => {
  const seen = new Set<SchemaAST.AST>();
  const stack: Array<SchemaAST.AST> = [root];

  for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
    for (const link of at.encoding ?? []) if (isEffectfulLink(link.transformation)) return true;

    if (!seen.has(at)) {
      seen.add(at);
      stack.push(...childrenOfAst(at));
    }
  }

  return false;
};

// RETURN_TYPE: recursive AST inspection needs explicit boolean return type.
export const hasPositionField = (ast: SchemaAST.AST, field: string): boolean => {
  const typeAst = SchemaAST.toType(ast);

  if (SchemaAST.isObjects(typeAst))
    return typeAst.propertySignatures.some((p) => String(p.name) === field);

  if (SchemaAST.isUnion(typeAst))
    return (
      typeAst.types.length > 0 && typeAst.types.every((branch) => hasPositionField(branch, field))
    );

  return false;
};

// RETURN_TYPE: recursive AST inspection needs explicit boolean return type.
export const hasAnyField = (ast: SchemaAST.AST, field: string): boolean => {
  const typeAst = SchemaAST.toType(ast);

  if (SchemaAST.isObjects(typeAst))
    return typeAst.propertySignatures.some((p) => String(p.name) === field);

  if (SchemaAST.isUnion(typeAst)) return typeAst.types.some((branch) => hasAnyField(branch, field));

  return false;
};

// RETURN_TYPE: recursive position schema extractor handles arbitrary nested unions.
export const extractPositionSchema = (
  ast: SchemaAST.AST,
  field: string,
): Option.Option<UnknownCodec> => {
  const typeAst = SchemaAST.toType(ast);

  if (SchemaAST.isObjects(typeAst)) {
    const prop = typeAst.propertySignatures.find((p) => String(p.name) === field);

    return prop === undefined ? Option.none() : Option.some(Schema.make(prop.type));
  }

  if (SchemaAST.isUnion(typeAst)) {
    const branches: Array<UnknownCodec> = [];

    for (const branch of typeAst.types) {
      const extracted = extractPositionSchema(branch, field);

      if (Option.isNone(extracted)) return Option.none();
      branches.push(extracted.value);
    }

    return branches.length > 0 ? Option.some(Schema.Union(branches)) : Option.none();
  }

  return Option.none();
};

const isFieldsSpec = (spec: SchemaSpec): spec is Fields => !safeIsSchema(spec);

export const specToCodecs = (spec: SchemaSpec, key: ReadonlyArray<string>) => {
  if (isFieldsSpec(spec)) {
    const codecs = codecsOf(spec, key);
    const ast = SchemaAST.toType(codecs.face.input.ast);

    return {
      schema: codecs.face.input,
      json: codecs.face.inputJson,
      ast,
      face: codecs.face,
      textOfKey: codecs.textOfKey,
    };
  }

  const ast = SchemaAST.toType(spec.ast);
  const inputJson = Schema.toCodecJson(spec);
  const rawFields: Record<string, UnknownCodec> = {};

  if (Predicate.hasProperty(spec, "fields") && Predicate.isReadonlyObject(spec.fields)) {
    for (const [k, v] of Object.entries(spec.fields)) if (safeIsSchema(v)) rawFields[k] = v;
  } else if (SchemaAST.isObjects(ast)) {
    for (const prop of ast.propertySignatures)
      rawFields[String(prop.name)] = Schema.make(prop.type);
  }

  const codecs = codecsOf(rawFields, key);

  return {
    schema: spec,
    json: inputJson,
    ast,
    face: { ...codecs.face, inputJson },
    textOfKey: codecs.textOfKey,
  };
};

export const makeCanonicalKeyEncoder = (spec: SchemaSpec) => {
  const { json } = specToCodecs(spec, []);

  return (
    // FLOW_STATE_ALLOW_UNKNOWN: external subscriber key encoded via contract Schema before canonicalizing.
    key: unknown,
  ) =>
    Result.getOrThrow(
      Result.flatMap(Schema.encodeUnknownResult(json)(key), (encoded) => encodeCanonical(encoded)),
    );
};

const checkBackoffFactorAndAttempts = (id: string, b: Schema.Schema.Type<typeof BackoffSchema>) => {
  if (b.factor !== undefined && (!Number.isFinite(b.factor) || b.factor <= 0))
    return raise(
      flowError([
        invalid([id, "reconnect", "schedule", "factor"], "WrongKind", { about: "delay" }),
      ]),
    );

  if (b.attempts !== undefined && (!Number.isInteger(b.attempts) || b.attempts < 0))
    return raise(
      flowError([
        invalid([id, "reconnect", "schedule", "attempts"], "WrongKind", { about: "delay" }),
      ]),
    );
};

// FLOW_STATE_ALLOW_UNKNOWN: internal normalized schedule payload compiled in compiled-parts.ts.
type UnknownScheduleOption = Option.Option<unknown>;

export const validateBackoffOrSchedule = (
  id: string,
  // FLOW_STATE_ALLOW_UNKNOWN: raw schedule validated against Schedule or BackoffSchema.
  rawSchedule: unknown,
) => {
  if (rawSchedule === undefined) {
    const empty: UnknownScheduleOption = Option.none();

    return empty;
  }

  if (Schedule.isSchedule(rawSchedule)) {
    const someSchedule: UnknownScheduleOption = Option.some(rawSchedule);

    return someSchedule;
  }

  const parsed = intakeWithCause(
    BackoffSchema,
    rawSchedule,
    [id, "reconnect", "schedule"],
    "configuration",
  );

  if (Result.isFailure(parsed))
    return refuseWithCause(parsed.failure.findings, parsed.failure.thrown);

  const b = parsed.success.value;
  const baseMs = parseDurationMs(b.base, false);

  if (Option.isNone(baseMs))
    return raise(flowError([invalid([id, "reconnect", "schedule", "base"], "DelayOutOfRange")]));

  const maxMs =
    b.max === undefined ? Option.some(Number.POSITIVE_INFINITY) : parseDurationMs(b.max, false);

  if (Option.isNone(maxMs))
    return raise(flowError([invalid([id, "reconnect", "schedule", "max"], "DelayOutOfRange")]));

  checkBackoffFactorAndAttempts(id, b);

  return Option.some({
    baseMs: baseMs.value,
    factor: b.factor ?? 2,
    maxMs: maxMs.value,
    attempts: Option.fromUndefinedOr(b.attempts),
  });
};

const checkEveryFailureEndings = (
  failure: Schema.Schema.Type<typeof EveryOutcomesSchema>["failure"],
) => {
  for (const tag of FEED_FAILURE_TAGS)
    if (failure[tag] === undefined)
      return raise(
        flowError([invalid(["outcomes", "failure", tag], "MissingField", { about: "ending" })]),
      );

  for (const [tag, target] of Object.entries(failure))
    if (isMade("ignore")(target))
      return raise(
        flowError([invalid(["outcomes", "failure", tag], "WrongKind", { about: "ending" })]),
      );
};

export const checkEveryOutcomes = (
  e: Schema.Schema.Type<typeof EveryOutcomesSchema>,
  hasCatchUp: boolean,
) => {
  if (e.pages !== undefined && !hasCatchUp)
    return raise(flowError([invalid(["outcomes", "pages"], "UnknownField", { about: "ending" })]));

  if (isMade("ignore")(e.value))
    return raise(flowError([invalid(["outcomes", "value"], "WrongKind", { about: "ending" })]));

  if (e.pages !== undefined && isMade("ignore")(e.pages))
    return raise(flowError([invalid(["outcomes", "pages"], "WrongKind", { about: "ending" })]));

  for (const tag of ["Unproven", "Lost", "Reset"] as const)
    if (isMade("ignore")(e.missed[tag]))
      return raise(
        flowError([invalid(["outcomes", "missed", tag], "WrongKind", { about: "ending" })]),
      );

  checkEveryFailureEndings(e.failure);
};
