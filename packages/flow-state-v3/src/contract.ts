import { Context, Duration, type Effect, Option, Predicate, Result, Schema, Struct } from "effect";
import { type Walker, walkerOf } from "./core/boundary.ts";
import { DurationObject, FieldSchema, intakeWithCause, PlainFn } from "./core/intake.ts";
import { writeJson } from "./core/codec.ts";
import type { Attempt, Concurrency, ReadWrite, SavedCodec, Values } from "./core/compiled.ts";
import type { PersistOptions, ReadEndings } from "./contract-reads.ts";
import { entry } from "./entry.ts";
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
  KeyedByOf,
  KeyFields,
  KeyRecord,
  MapperContext,
  ProgressSchema,
  Resource,
  ServiceIds,
  Services,
  StructType,
  Transaction,
  WriteEndings,
  WriteOptions,
} from "./contract-types.ts";

export type {
  Bound,
  BoundConcurrency,
  BoundFields,
  BoundInput,
  BoundInternals,
  BoundKey,
  BoundKeyedBy,
  BoundProgress,
  BoundReadError,
  BoundReadValue,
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
  MapperContext,
  ProgressSchema,
  RequirementsOf,
  Resource,
  ServiceIds,
  Services,
  StructType,
  Transaction,
  UnknownEnding,
  UnknownMapping,
  UnknownRecord,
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
  bound.kind === "read" && bound.verb === "subscribe" ? "value" : "success";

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

/**
 * Every ending a bound contract maps, each with its place in the contract's endings: `success`,
 * each non-ignored `failure` tag, and a write's non-ignored `notSent` and `unknown` entries.
 */
export const endingsOf = (bound: Bound) => {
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
const keyTextBy =
  // FLOW_STATE_ALLOW_UNKNOWN: a key's walker, typed by its key fields.
  (key: Walker<unknown, unknown>, fields: ReadonlyArray<string>) => (value: Values) =>
    Result.getSuccess(Result.flatMap(key.encode(Struct.pick(value, fields)), writeJson));

/**
 * The codecs a bound contract carries: its input, its input as JSON, and its key's text (its key
 * fields in name order, as JSON), with the JSON form that text is written from.
 */
const codecsOf = <F extends Fields>(fields: F, key: ReadonlyArray<keyof F & string>) => {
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

const ServiceKeySchema = Schema.declare((x: AnyValue): x is Context.Key<never, AnyValue> =>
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

const NonNegativeDuration = Schema.declare(isNonNegativeDuration);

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
  commit: PlainFn,
});

const ResourceConfigSchema = Schema.Struct({
  id: Schema.String,
  input: Schema.Record(Schema.String, FieldSchema),
  key: Schema.Array(Schema.String),
  services: Schema.Array(ServiceKeySchema),
  staleTime: NonNegativeDuration,
  gcTime: NonNegativeDuration,
  lookup: PlainFn,
  persist: Schema.optionalKey(Schema.UndefinedOr(Schema.Boolean)),
  output: Schema.optionalKey(Schema.UndefinedOr(FieldSchema)),
});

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
export const transaction = entry(
  "transaction",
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
    readonly commit: (
      input: StructType<F>,
      context: CommitContextOf<F, Key, P>,
    ) => Effect.Effect<A, E, R>;
  }): Transaction<F, A, E, R, Key, P, C, Idem> => {
    const parsed = intakeWithCause(TransactionConfigSchema, config, [], "contract");

    if (Result.isFailure(parsed))
      return refuseWithCause(parsed.failure.findings, parsed.failure.thrown);

    const safe = parsed.success.value;
    const identity = Symbol(safe.id);
    const codecs = codecsOf(safe.input, safe.key);

    const contract: Transaction<F, A, E, R, Key, P, C, Idem> = made(
      "contract",
      identity,
      {
        kind: "transaction",
        id: safe.id,
        input: Schema.Struct(config.input),
        key: config.key,
        concurrency: config.concurrency,
        services: config.services,
        idempotency: config.idempotency ?? "attempt",
        commit: entry(`${safe.id}.commit`, config.commit),
        outcomes: entry(
          `${safe.id}.outcomes`,
          // RETURN_TYPE: the bound contract carries its declarer's phantom types.
          <Id extends string>(
            endings: WriteEndings<
              E,
              A,
              Id,
              MapperContext<
                StructType<F>,
                KeyRecord<F, Key>,
                Attempt<StructType<F>, KeyRecord<F, Key>>,
                P
              >
            >,
            options: WriteOptions<A, StructType<F>> = {},
          ): Bound<
            "write",
            R,
            StructType<F>,
            KeyRecord<F, Key>,
            Id,
            P,
            C,
            never,
            never,
            KeyedByOf<F, Idem>
          > =>
            made(
              "bound",
              identity,
              {
                kind: "write",
                contract: safe.id,
                identity,
                ...codecs.face,
                key: config.key,
                concurrency: config.concurrency,
                success: endings.success,
                failure: endings.failure,
                notSent: Option.fromUndefinedOr(endings.notSent),
                unknown: endings.unknown,
              },
              {
                kind: "write",
                call: config.commit,
                idempotency: config.idempotency ?? "attempt",
                writes: Option.fromUndefinedOr(options.writes),
                textOfKey: codecs.textOfKey,
                services: config.services,
              } satisfies BoundInternals,
            ),
        ),
      },
      {},
    );

    return contract;
  },
);

/**
 * Declares a resource: a server read with its key and lookup.
 *
 * **When to use**
 *
 * In a `*.contracts.ts` file, once per server read; a definition maps its endings with
 * `operations`.
 */
export const resource = entry(
  "resource",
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
  ): Resource<F, A, E, R, Key> => {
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

    const contract: Resource<F, A, E, R, Key> = made(
      "contract",
      identity,
      {
        kind: "resource",
        id: safe.id,
        input: Schema.Struct(config.input),
        key: config.key,
        services: config.services,
        staleTime: config.staleTime,
        gcTime: config.gcTime,
        lookup: entry(`${safe.id}.lookup`, config.lookup),
        set: entry(`${safe.id}.set`, (key: KeyRecord<F, Key>, value: A) => ({
          contract: safe.id,
          key,
          keyText: codecs.textOfKey(key),
          update: () => value,
          replaces: true,
        })),
        update: entry(
          `${safe.id}.update`,
          (key: KeyRecord<F, Key>, update: (current: Readonly<A>) => A) => ({
            contract: safe.id,
            key,
            keyText: codecs.textOfKey(key),
            update: slot<ReadWrite["update"]>(`${safe.id}.update`, update).run,
            replaces: false,
          }),
        ),
        outcomes: entry(
          `${safe.id}.outcomes`,
          // RETURN_TYPE: the bound contract carries its declarer's phantom types.
          <Id extends string>(
            // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- reads have no Attempt; attempt on MapperContext is undefined
            endings: ReadEndings<
              E,
              A,
              Id,
              MapperContext<StructType<F>, KeyRecord<F, Key>, undefined>
            >,
          ): Bound<"read", R, StructType<F>, KeyRecord<F, Key>, Id, never, Concurrency, A, E> =>
            made(
              "bound",
              identity,
              {
                kind: "read",
                contract: safe.id,
                identity,
                ...codecs.face,
                key: config.key,
                concurrency: "reject",
                ...dataOf(endings),
                failure: endings.failure,
              },
              {
                kind: "read",
                call: config.lookup,
                staleTime: Duration.toMillis(config.staleTime),
                gcTime: Duration.toMillis(config.gcTime),
                saved,
                textOfKey: codecs.textOfKey,
                services: config.services,
              } satisfies BoundInternals,
            ),
        ),
      },
      {},
    );

    return contract;
  },
);
