import { Context, Duration, type Effect, Option, Predicate, Result, Schema } from "effect";
import { DurationObject, FieldSchema, intakeWithCause, isPlainCallback } from "./core/intake.ts";
import { codecsOf, invalidKey } from "./contract-codecs.ts";
import { entityReaderOf } from "./core/entity-snapshot.ts";
import { attemptSchemaOf } from "./contract-attempt.ts";
import type { Concurrency, ReadWrite, SavedCodec, Values } from "./core/compiled.ts";
import type { OutputSchema, PersistOptions } from "./contract-reads.ts";
import { door, entry } from "./entry.ts";
import { endingOf } from "./events.ts";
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
 * Declares a transaction: a server write, named by its input and key. Flow sends it as the key's
 * lane allows, keeps one Attempt id across retries, and reports how it ended: success, failure,
 * not sent, or unknown when the reply never came back.
 *
 * **When to use**
 *
 * For a call that changes something on the server, such as a deposit or a rename. Use `resource`
 * to read data, and `stream` when the server pushes changes.
 *
 * **Details**
 *
 * A transaction is inert until a machine's handler commits it through the operation its
 * definition binds with `.outcomes(...)`. Each commit is an Attempt whose id and input stay the
 * same on every send, so the server can dedupe a retry. Its endings are `success`, `failure` (the
 * server said no), `notSent` (Flow refused before sending, such as `Rejected` on a busy key) and
 * `unknown` (sent, no answer); after `unknown` the lane stays held until the machine retries or
 * cancels.
 *
 * **Gotchas**
 *
 * - An error `commit` does not classify counts as a failure. Map timeouts and dropped connections
 *   to `Outcome.unknown`, since the server may have applied the write.
 * - `guarded: true` needs a domain write on a versioned entity; `flow check` reports
 *   `GuardedWithoutVersion` otherwise.
 *
 * @example A deposit the server dedupes by attempt
 * ```ts
 * import { Effect, Schema } from "effect";
 * import { Outcome, transaction } from "flow-state";
 * import { BankApi } from "./bank-api";
 *
 * export const deposit = transaction({
 *   id: "Bank/deposit",
 *   input: { account: Schema.String, cents: Schema.Number },
 *   key: ["account"],
 *   concurrency: "reject",
 *   services: [BankApi],
 *   commit: (input, { attempt }) =>
 *     BankApi.use((bank) => bank.deposit({ ...input, key: attempt.id })).pipe(
 *       Effect.flatMap((done) => Outcome.success(done)),
 *       Effect.catchTag("Declined", (error) => Outcome.failure(error)),
 *       Effect.catchTag("NoResponse", (error) => Outcome.unknown(error)),
 *     ),
 * });
 * ```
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
    /** Names the write in traces, Stories, `flow check` and error messages; unique in an app. */
    readonly id: string;
    /**
     * The fields the write sends, as Schema fields: `{ account: Schema.String }`. A commit's
     * input is decoded once, when the machine commits it.
     */
    readonly input: F;
    /**
     * The input fields that name what the write changes. Writes with the same key share one lane,
     * where `concurrency` decides what a second one does; writes with different keys run side by
     * side.
     */
    readonly key: Key;
    /**
     * What a second write does while one is in flight on the same key.
     *
     * @example
     * ```ts
     * concurrency: "reject"    // refused with NotSent { Rejected }; the first one stands
     * concurrency: "latest"    // waits behind the first; a newer one replaces it (Superseded)
     * concurrency: "serialize" // waits behind the first, every one sent in order
     * concurrency: "cancel"    // the first is interrupted, and the new one is sent
     * ```
     */
    readonly concurrency: C;
    /**
     * The Effect services `commit` uses, such as an API client: `[BankApi]`. The runtime setup
     * provides them, so a Story can swap in a fake.
     */
    readonly services: S;
    /**
     * What the server dedupes retries by. The default, `"attempt"`, is the Attempt's id, the same
     * on every send of one write; naming input fields instead dedupes by their values.
     */
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: an omitted option takes its default, the Attempt's id
    readonly idempotency?: Idem;
    /**
     * The Schema of what `commit` reports through `progress(p)` while it runs, such as bytes
     * uploaded. Without it, `progress` is not callable.
     */
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: a write without progress reports none
    readonly progress?: ProgressSchema<P>;
    /** The Schema of the server's answer; a domain write reads its records from it. */
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: a write's output Schema, which a domain write reads records from
    readonly output?: OutputSchema<A>;
    /**
     * The server applies the write only to the record version it was predicted over (sent as
     * `basedOn`, for an `If-Match`), so its success proves that version. Needs a domain write that
     * predicts a record of a versioned entity; `false` by default.
     */
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: a guarded write's success proves its base; unguarded by default
    readonly guarded?: boolean;
    /**
     * Runs the write. It gets the decoded input and `{ attempt, progress, basedOn }`, and ends in
     * `Outcome.success`, `Outcome.failure` or `Outcome.unknown`: sent, but no answer came back.
     * Put `attempt.id` on the wire as the idempotency key; it is the same on every retry.
     */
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
 * Declares a resource: a server read that every machine shares, named by its input and key. Flow
 * caches one answer per key, runs at most one request per key at a time, and serves the cached
 * answer while it is fresh.
 *
 * **When to use**
 *
 * For data you fetch and show, such as a balance or search results. Use `stream` when the server
 * pushes changes, and `transaction` when the call changes something on the server.
 *
 * **Details**
 *
 * A resource is inert until a machine reads it through the operation its definition binds with
 * `.outcomes(...)`. Inside `staleTime` a read returns the cached answer; after it, the read asks
 * the server again. Once no machine reads a key, its answer stays for `gcTime`, then is dropped.
 *
 * **Gotchas**
 *
 * - `persist: true` needs `output`: a saved answer is written and read back through it.
 * - Key fields must be required input fields.
 *
 * @example A balance every screen shares
 * ```ts
 * import { Schema } from "effect";
 * import { resource } from "flow-state";
 * import { BankApi } from "./bank-api";
 *
 * export const accountBalance = resource({
 *   id: "Bank/balance",
 *   input: { account: Schema.String },
 *   key: ["account"],
 *   staleTime: "1 minute",
 *   gcTime: "5 minutes",
 *   services: [BankApi],
 *   lookup: (input) => BankApi.use((bank) => bank.balance(input.account)),
 * });
 * ```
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
      /** Names the read in traces, Stories, `flow check` and error messages; unique in an app. */
      readonly id: string;
      /** The fields a read is asked with, as Schema fields: `{ account: Schema.String }`. */
      readonly input: F;
      /**
       * The input fields that name one cached answer. Readers asking with the same key share it
       * and its request; a different key is a separate answer.
       */
      readonly key: Key;
      /**
       * The Effect services `lookup` uses, such as an API client: `[BankApi]`. The runtime setup
       * provides them, so a Story can swap in a fake.
       */
      readonly services: S;
      /**
       * How long an answer counts as fresh, such as `"1 minute"`. A read inside it returns the
       * cached answer without a request; a read after it asks the server again.
       */
      readonly staleTime: Duration.Input;
      /**
       * How long an answer is kept once no machine reads it, such as `"5 minutes"`, so a screen
       * that comes back finds it.
       */
      readonly gcTime: Duration.Input;
      /**
       * Runs the read for one input. Its success is the answer; its typed failures become the
       * failure endings the definition maps.
       */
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
      get: entry(`${safe.id}.get`, (snapshot: Values, input: Values) =>
        Result.match(codecs.keyResultOf(input), {
          onFailure: (field) => raise(invalidKey(safe.id, field)),
          onSuccess: (text) =>
            Option.getOrUndefined(
              Option.flatMap(entityReaderOf(snapshot), (reader) => reader.entry(safe.id, text)),
            ),
        }),
      ),
      // FLOW_STATE_ALLOW_UNKNOWN: key and value validated by the contract's Schema.
      set: entry(`${safe.id}.set`, (key: Values, value: unknown) => ({
        contract: safe.id,
        key,
        keyText: codecs.keyResultOf(key),
        update: () => value,
        replaces: true,
      })),
      update: entry(`${safe.id}.update`, (key: Values, update: (current: Values) => Values) => ({
        contract: safe.id,
        key,
        keyText: codecs.keyResultOf(key),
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
              outputJson: Option.map(Option.fromUndefinedOr(safe.output), Schema.toCodecJson),
              accepts: Option.map(Option.fromUndefinedOr(safe.output), (output) =>
                Schema.is(output),
              ),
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
