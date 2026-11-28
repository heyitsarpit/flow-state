import { Context, Duration, type Effect, Option, Predicate, Result, Schema, Struct } from "effect";
import { type Walker, walkerOf } from "./core/boundary.ts";
import { DurationObject, FieldSchema, intakeWithCause, isPlainCallback } from "./core/intake.ts";
import { writeJson } from "./core/codec.ts";
import { attemptSchemaOf } from "./contract-attempt.ts";
import type { Concurrency, ReadWrite, SavedCodec, Values } from "./core/compiled.ts";
import type { OutputSchema, PersistOptions } from "./contract-reads.ts";
import { door, entry } from "./entry.ts";
import { endingOf, jsonStructOf } from "./events.ts";
import { flowError, invalid, raise, refuseWithCause } from "./error.ts";
import { slot } from "./handles.ts";
import { type Container, isMade, made } from "./made.ts";
import type {
  Bound,
  BoundInternals,
  CommitContextOf,
  ErasedEnding,
  ErasedUnknown,
  Fields,
  Idempotency,
  KeyFields,
  ProgressSchema,
  Resource,
  ServiceIds,
  Services,
  StructType,
  Transaction,
} from "./contract-types.ts";

export type {
  Bound,
  BoundConcurrency,
  BoundFields,
  BoundFills,
  BoundInput,
  BoundInternals,
  BoundKey,
  BoundKeyedBy,
  BoundProgress,
  BoundReadError,
  BoundReadValue,
  BoundStreamDelivers,
  BoundStreamError,
  BoundStreamPosition,
  BoundStreamValue,
  CommitContextOf,
  Ending,
  ErasedEnding,
  ErasedUnknown,
  FailureOf,
  FailureTag,
  Fields,
  Idempotency,
  KeyedByOf,
  KeyFields,
  KeyRecord,
  KeySpec,
  MapperContext,
  ProgressSchema,
  RequirementsOf,
  Resource,
  SchemaSpec,
  ServiceIds,
  Services,
  SpecType,
  StreamKeyRecord,
  StructType,
  Transaction,
  UnknownEnding,
  UnknownMapping,
  UnknownRecord,
  ValidFills,
  ValidFillsMark,
  WriteEndings,
  WriteOptions,
} from "./contract-types.ts";

// A read's data mapping by its verb, as the bound read holds it.
const dataOf = (
  endings:
    | { readonly success: ErasedEnding; readonly value?: undefined }
    | { readonly value: ErasedEnding; readonly success?: undefined },
) =>
  endings.value === undefined
    ? { verb: "lookup" as const, success: endings.success }
    : { verb: "subscribe" as const, success: endings.value };

/**
 * The key a bound contract's data mapping is written under: a placed read's `value`, else
 * `success`.
 */
export const dataKeyOf = (bound: Bound) =>
  bound.kind === "stream" || (bound.kind === "read" && bound.verb === "subscribe")
    ? "value"
    : "success";

// A runtime value of `unknown:` that is a plain record rather than a token, mapping, or ignore.
// FLOW_STATE_ALLOW_UNKNOWN: inspecting unannotated runtime outcomes configuration.
export const isUnknownRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  Predicate.isReadonlyObject(value) &&
  !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype &&
  !isMade("ignore")(value) &&
  Option.isNone(endingOf(value));

const unknownEndingsOf = (raw: ErasedUnknown) => {
  if (isMade("ignore")(raw)) return [];

  if (!isUnknownRecord(raw)) return [[["unknown"], raw] as const];

  return Object.entries(raw).flatMap(([tag, e]) =>
    e !== undefined && !isMade("ignore")(e) ? ([[["unknown", tag], e] as const] as const) : [],
  );
};

const streamEndingsOf = (bound: Extract<Bound, { readonly kind: "stream" }>) => {
  const endings: Array<readonly [ReadonlyArray<string>, Container]> = [];

  if (Option.isSome(bound.value)) endings.push([["value"], bound.value.value]);

  if (Option.isSome(bound.pages)) endings.push([["pages"], bound.pages.value]);

  for (const [tag, e] of Object.entries(bound.missed))
    if (!isMade("ignore")(e)) endings.push([["missed", tag], e]);

  for (const [tag, e] of Object.entries(bound.failure))
    if (!isMade("ignore")(e)) endings.push([["failure", tag], e]);

  return endings;
};

/**
 * Every ending a bound contract maps, each with its place in the contract's endings: `success` /
 * `value`, each non-ignored `failure` tag, and stream `pages` / `missed` or write `notSent` /
 * `unknown` entries.
 */
export const endingsOf = (bound: Bound) => {
  if (bound.kind === "stream") return streamEndingsOf(bound);

  const endings: Array<readonly [ReadonlyArray<string>, Container]> = [
    [[dataKeyOf(bound)], bound.success],
    ...Object.entries(bound.failure).flatMap(([tag, e]) =>
      isMade("ignore")(e) ? [] : ([[["failure", tag], e] as const] as const),
    ),
  ];

  if (bound.kind !== "write") return endings;

  if (Option.isSome(bound.notSent) && !isMade("ignore")(bound.notSent.value))
    endings.push([["notSent"], bound.notSent.value]);

  endings.push(...unknownEndingsOf(bound.unknown));

  return endings;
};

// A key's text from a value's key fields, by its key's walker: its key fields in name order as
// JSON text, the bytes `JSON.stringify` writes, with no call stack; none when they have no encoded
// form.
export const keyTextBy =
  // FLOW_STATE_ALLOW_UNKNOWN: a key's walker, typed by its key fields.
  (key: Walker<unknown, unknown>, fields: ReadonlyArray<string>) => (value: Values) =>
    Result.getSuccess(Result.flatMap(key.encode(Struct.pick(value, fields)), writeJson));

/**
 * The codecs a bound contract carries: its input, its input as JSON, and its key's text (its key
 * fields in name order, as JSON), with the JSON form that text is written from.
 */
export const codecsOf = <F extends Fields>(fields: F, key: ReadonlyArray<keyof F & string>) => {
  const input = Schema.Struct(fields);
  const keyJson = jsonStructOf(Struct.pick(fields, [...key].toSorted()));

  return {
    face: {
      input,
      inputJson: jsonStructOf(fields),
      keyText: Schema.fromJsonString(keyJson),
      keyJson,
    },
    textOfKey: keyTextBy(walkerOf(keyJson), key),
  };
};

// FLOW_STATE_ALLOW_UNKNOWN: an untrusted service entry checked safely with Context.isKey.
type AnyValue = unknown;

export const ServiceKeySchema = Schema.declare((x: AnyValue): x is Context.Key<never, AnyValue> =>
  Result.getOrElse(
    Result.try(() => Context.isKey(x)),
    () => false,
  ),
);

const isFiniteNonNeg = (d: Duration.Duration) => Duration.isFinite(d) && Duration.toMillis(d) >= 0;

const isNonNegativeDuration = (x: AnyValue): x is Duration.Input => {
  if (Predicate.isNumber(x)) return Number.isFinite(x) && x >= 0;

  if (Predicate.isBigInt(x)) return x >= 0n;

  if (Predicate.isString(x))
    return Option.exists(Schema.decodeUnknownOption(Schema.DurationFromString)(x), isFiniteNonNeg);

  if (Duration.isDuration(x)) return isFiniteNonNeg(x);

  if (Array.isArray(x))
    return (
      x.length === 2 &&
      Predicate.isNumber(x[0]) &&
      Predicate.isNumber(x[1]) &&
      Option.exists(Duration.fromInput([x[0], x[1]]), isFiniteNonNeg)
    );

  return Option.exists(
    Schema.decodeUnknownOption(DurationObject)(x, { onExcessProperty: "error" }),
    (obj) => Option.exists(Duration.fromInput(obj), isFiniteNonNeg),
  );
};

export const NonNegativeDuration = Schema.declare(isNonNegativeDuration);

// FLOW_STATE_ALLOW_UNKNOWN: ending targets validated at compile time; checked via intakeWithCause first.
export const ErasedEndingSchema = Schema.declare((_x: AnyValue): _x is ErasedEnding => true);

// FLOW_STATE_ALLOW_UNKNOWN: failure ending map validated against internal events by operationFindings.
export const FailureEndingsSchema = Schema.Record(Schema.String, Schema.Unknown);

// FLOW_STATE_ALLOW_UNKNOWN: commit/lookup/writes callback contracts validated as plain callables.
export const CommitFnSchema = Schema.declare(
  (x: AnyValue): x is Extract<BoundInternals, { readonly kind: "write" | "read" }>["call"] =>
    isPlainCallback(x),
);

const WritesFnSchema = Schema.declare(
  (
    x: AnyValue,
  ): x is Extract<BoundInternals, { readonly kind: "write" }>["writes"] extends Option.Option<
    infer W
  >
    ? W
    : never => isPlainCallback(x),
);

const TransactionConfigSchema = Schema.Struct({
  id: Schema.String,
  input: Schema.Record(Schema.String, FieldSchema),
  key: Schema.Array(Schema.String),
  concurrency: Schema.Literals(["reject", "latest", "serialize", "cancel"]),
  services: Schema.Array(ServiceKeySchema),
  idempotency: Schema.optionalKey(
    Schema.UndefinedOr(Schema.Union([Schema.Literal("attempt"), Schema.Array(Schema.String)])),
  ),
  progress: Schema.optionalKey(Schema.UndefinedOr(FieldSchema)),
  output: Schema.optionalKey(Schema.UndefinedOr(FieldSchema)),
  guarded: Schema.optionalKey(Schema.UndefinedOr(Schema.Boolean)),
  commit: CommitFnSchema,
});

const ResourceConfigSchema = Schema.Struct({
  id: Schema.String,
  input: Schema.Record(Schema.String, FieldSchema),
  key: Schema.Array(Schema.String),
  services: Schema.Array(ServiceKeySchema),
  staleTime: NonNegativeDuration,
  gcTime: NonNegativeDuration,
  lookup: CommitFnSchema,
  persist: Schema.optionalKey(Schema.UndefinedOr(Schema.Boolean)),
  output: Schema.optionalKey(Schema.UndefinedOr(FieldSchema)),
});

const WriteEndingsSchema = Schema.Struct({
  success: ErasedEndingSchema,
  failure: FailureEndingsSchema,
  notSent: Schema.optionalKey(ErasedEndingSchema),
  // FLOW_STATE_ALLOW_UNKNOWN: unknown route can be an ending, ignore marker, or tag-map record.
  unknown: Schema.Unknown,
});

const WriteOptionsSchema = Schema.Struct({
  writes: Schema.optionalKey(Schema.UndefinedOr(WritesFnSchema)),
});

const ReadEndingsSchema = Schema.Union([
  Schema.Struct({
    success: ErasedEndingSchema,
    failure: FailureEndingsSchema,
  }),
  Schema.Struct({
    value: ErasedEndingSchema,
    failure: FailureEndingsSchema,
  }),
]);

type WriteContractConfig = {
  readonly id: string;
  readonly input: Fields;
  readonly key: ReadonlyArray<string>;
  readonly concurrency: Concurrency;
  readonly services: ReadonlyArray<Context.Key<never, AnyValue>>;
  readonly idempotency?: "attempt" | ReadonlyArray<string> | undefined;
  // FLOW_STATE_ALLOW_UNKNOWN: progress FieldSchema holds an erased user schema decoded against FieldSchema.
  readonly progress?: Schema.Codec<unknown, unknown> | undefined;
  readonly commit: (...args: ReadonlyArray<never>) => AnyValue;
};

type ReadContractConfig = {
  readonly id: string;
  readonly input: Fields;
  readonly key: ReadonlyArray<string>;
  readonly services: ReadonlyArray<Context.Key<never, AnyValue>>;
  readonly staleTime: Duration.Input;
  readonly gcTime: Duration.Input;
  readonly lookup: (...args: ReadonlyArray<never>) => AnyValue;
  readonly persist?: boolean | undefined;
  // FLOW_STATE_ALLOW_UNKNOWN: output FieldSchema holds an erased user schema decoded against FieldSchema.
  readonly output?: Schema.Codec<unknown, unknown> | undefined;
};

/**
 * Declares a transaction: a server write with its key, concurrency and commit.
 *
 * **When to use**
 *
 * In a `*.contracts.ts` file, once per server write; a definition maps its endings with
 * `operations`.
 *
 * **Details**
 *
 * The commit puts `attempt.id` on the wire as the idempotency key; every send of one Attempt
 * carries the same id and input.
 */
export const transaction = door<
  // RETURN_TYPE: the exported Transaction contract keeps F, A, E and R for outcomes, handles and the setup's services.
  <
    const F extends Fields,
    const Key extends KeyFields<F>,
    A,
    E,
    const S extends Services,
    R extends ServiceIds<S>,
    P = never,
    const C extends Concurrency = Concurrency,
    const Idem extends Idempotency<F> = "attempt",
  >(config: {
    readonly id: string;
    readonly input: F;
    readonly key: Key;
    readonly concurrency: C;
    readonly services: S;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: an omitted option takes its default, the Attempt's id
    readonly idempotency?: Idem;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: a write without progress reports none
    readonly progress?: ProgressSchema<P>;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: a write's output Schema, which a domain write reads records from
    readonly output?: OutputSchema<A>;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: a guarded write's success proves its base; unguarded by default
    readonly guarded?: boolean;
    readonly commit: (
      input: StructType<F>,
      context: CommitContextOf<F, Key, P>,
    ) => Effect.Effect<A, E, R>;
  }) => Transaction<F, A, E, R, Key, P, C, Idem>
>("transaction", (config: WriteContractConfig) => {
  const parsed = intakeWithCause(TransactionConfigSchema, config, [], "contract");

  if (Result.isFailure(parsed))
    return refuseWithCause(parsed.failure.findings, parsed.failure.thrown);

  const safe = parsed.success.value;
  const identity = Symbol(safe.id);
  const codecs = codecsOf(safe.input, safe.key);

  return made(
    "contract",
    identity,
    {
      kind: "transaction",
      id: safe.id,
      input: Schema.Struct(safe.input),
      key: safe.key,
      concurrency: safe.concurrency,
      services: safe.services,
      idempotency: safe.idempotency ?? "attempt",
      guarded: safe.guarded ?? false,
      Attempt: attemptSchemaOf(safe.input, safe.key),
      commit: entry(`${safe.id}.commit`, safe.commit),
      outcomes: entry(
        `${safe.id}.outcomes`,
        // FLOW_STATE_ALLOW_UNKNOWN: endings and options passed once, validated via intakeWithCause.
        (endings: unknown, options: unknown = {}) => {
          const safeEndings = intakeWithCause(WriteEndingsSchema, endings, ["outcomes"], "ending");

          if (Result.isFailure(safeEndings))
            return refuseWithCause(safeEndings.failure.findings, safeEndings.failure.thrown);

          const safeOptions = intakeWithCause(WriteOptionsSchema, options, ["outcomes"], "ending");

          if (Result.isFailure(safeOptions))
            return refuseWithCause(safeOptions.failure.findings, safeOptions.failure.thrown);

          const parsedEndings = safeEndings.success.value;
          const parsedOptions = safeOptions.success.value;

          return made(
            "bound",
            identity,
            {
              kind: "write",
              contract: safe.id,
              identity,
              ...codecs.face,
              key: safe.key,
              concurrency: safe.concurrency,
              success: parsedEndings.success,
              failure: parsedEndings.failure,
              notSent: Option.fromUndefinedOr(parsedEndings.notSent),
              unknown: parsedEndings.unknown,
            },
            {
              kind: "write",
              call: safe.commit,
              idempotency: safe.idempotency ?? "attempt",
              writes: Option.fromUndefinedOr(parsedOptions.writes),
              textOfKey: codecs.textOfKey,
              services: safe.services,
              domain: Option.none(),
            } satisfies BoundInternals,
          );
        },
      ),
    },
    {},
  );
});

/**
 * Declares a resource: a server read with its key and lookup.
 *
 * **When to use**
 *
 * In a `*.contracts.ts` file, once per server read; a definition maps its endings with
 * `operations`.
 */
export const resource = door<
  // RETURN_TYPE: the exported Resource contract keeps F, A, E and R for outcomes, handles and the setup's services.
  <
    const F extends Fields,
    const Key extends KeyFields<F>,
    A,
    E,
    const S extends Services,
    R extends ServiceIds<S>,
  >(
    config: {
      readonly id: string;
      readonly input: F;
      readonly key: Key;
      readonly services: S;
      readonly staleTime: Duration.Input;
      readonly gcTime: Duration.Input;
      readonly lookup: (input: StructType<F>) => Effect.Effect<A, E, R>;
    } & PersistOptions<A>,
  ) => Resource<F, A, E, R, Key>
>("resource", (config: ReadContractConfig) => {
  const parsed = intakeWithCause(ResourceConfigSchema, config, [], "contract");

  if (Result.isFailure(parsed))
    return refuseWithCause(parsed.failure.findings, parsed.failure.thrown);

  const safe = parsed.success.value;
  const identity = Symbol(safe.id);
  const codecs = codecsOf(safe.input, safe.key);

  // The types refuse it; an untyped caller is refused here, at construction.
  if (safe.persist === true && !Predicate.isNotUndefined(safe.output))
    raise(flowError([invalid([safe.id, "output"], "PersistWithoutOutput", { name: safe.id })]));

  const saved = Option.map(
    Option.filter(Option.fromUndefinedOr(safe.output), () => safe.persist === true),
    (output) => {
      const json = Schema.toCodecJson(output);

      return {
        encode: (data) => Schema.encodeUnknownResult(json)(data),
        decode: (value) => Schema.decodeUnknownResult(json)(value),
      } satisfies SavedCodec;
    },
  );

  return made(
    "contract",
    identity,
    {
      kind: "resource",
      id: safe.id,
      input: Schema.Struct(safe.input),
      key: safe.key,
      services: safe.services,
      staleTime: safe.staleTime,
      gcTime: safe.gcTime,
      lookup: entry(`${safe.id}.lookup`, safe.lookup),
      get: entry(`${safe.id}.get`, (_snapshot: Values, _input: Values) => undefined),
      // FLOW_STATE_ALLOW_UNKNOWN: key and value validated by the contract's Schema.
      set: entry(`${safe.id}.set`, (key: Values, value: unknown) => ({
        contract: safe.id,
        key,
        keyText: codecs.textOfKey(key),
        update: () => value,
        replaces: true,
      })),
      update: entry(`${safe.id}.update`, (key: Values, update: (current: Values) => Values) => ({
        contract: safe.id,
        key,
        keyText: codecs.textOfKey(key),
        update: slot<ReadWrite["update"]>(`${safe.id}.update`, update).run,
        replaces: false,
      })),
      outcomes: entry(
        `${safe.id}.outcomes`,
        // FLOW_STATE_ALLOW_UNKNOWN: endings passed once, validated via intakeWithCause.
        (endings: unknown) => {
          const safeEndings = intakeWithCause(ReadEndingsSchema, endings, ["outcomes"], "ending");

          if (Result.isFailure(safeEndings))
            return refuseWithCause(safeEndings.failure.findings, safeEndings.failure.thrown);

          const parsedEndings = safeEndings.success.value;

          return made(
            "bound",
            identity,
            {
              kind: "read",
              contract: safe.id,
              identity,
              ...codecs.face,
              key: safe.key,
              concurrency: "reject",
              ...dataOf(parsedEndings),
              failure: parsedEndings.failure,
            },
            {
              kind: "read",
              call: safe.lookup,
              staleTime: Duration.toMillis(safe.staleTime),
              gcTime: Duration.toMillis(safe.gcTime),
              saved,
              textOfKey: codecs.textOfKey,
              services: safe.services,
              domain: Option.none(),
            } satisfies BoundInternals,
          );
        },
      ),
    },
    {},
  );
});
