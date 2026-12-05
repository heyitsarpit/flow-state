import type { Context, Duration, Effect, Option, Schema } from "effect";
import type {
  Attempt,
  Commit,
  Concurrency,
  Lookup,
  ReadWrite,
  SavedCodec,
  Values,
} from "./core/compiled.ts";
import type { Exactly } from "./derive.ts";
import type { ReadRow } from "./core/rows.ts";
import type { LookedUp, Placed, ReadEndings } from "./contract-reads.ts";
import type { Flow, Ignore, OutcomeFailure, OutcomeUnknown } from "./flow.ts";
import type { DomainEntry } from "./core/entity-meta.ts";
import type { Branded } from "./made.ts";

/**
 * The services a contract lists: the Context keys its function calls.
 */
// oxlint-disable-next-line lint-bomb/no-explicit-any -- a service key's shape varies by service; only its presence in the setup's Context is checked
export type Services = ReadonlyArray<Context.Key<any, any>>;

/**
 * The services a contract's list names: each key's identifier, so its function may require those
 * and no others.
 */
export type ServiceIds<S extends Services> = IdOf<S[number]>;

// oxlint-disable-next-line lint-bomb/no-explicit-any -- a service key's shape varies by service; only its identifier is read
type IdOf<K> = K extends Context.Key<infer I, any> ? I : never;

/**
 * A record of field Schemas that decode and encode with no services, as every Flow payload, input
 * and memory field does.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a field Schema may have any type; its type is read where the field is used, never erased.
export type Fields = Readonly<Record<string, Schema.Codec<unknown, unknown>>>;

/**
 * A transaction's input: the decoded record of its input fields.
 */
export type StructType<F extends Fields> = Schema.Struct<F>["Type"];

/**
 * The failure tags a commit's error channel declares, unwrapping `Outcome.failure` and dropping
 * `Outcome.unknown`.
 */
export type FailureTag<E> =
  E extends OutcomeUnknown<infer _U>
    ? never
    : E extends OutcomeFailure<infer X>
      ? X extends { readonly _tag: infer T extends string }
        ? T
        : never
      : E extends { readonly _tag: infer T extends string }
        ? T
        : never;

/**
 * Restricts token `VF` marks carried from `definition`'s `operations` callback when narrower than `string`.
 */
export type ValidFillsMark<VF extends string = string> = [string] extends [VF]
  ? Record<never, never>
  : { readonly "~validFills"?: VF };

/**
 * Where one ending goes: an event token (`E.Voided`) or one with a payload mapper
 * (`E.Declined.from(f)`).
 */
export type Ending<
  V = unknown,
  Id extends string = string,
  C = unknown,
  VF extends string = string,
> = Branded<"event" | "mapping"> & {
  readonly ending: { readonly event: string };
  // A phantom type: the value and context its mapper takes, so it maps only an ending of them.
  readonly "~maps"?: (value: V, context: C) => Values;
  // A phantom type: the definition whose event it is, so it maps only onto that definition.
  readonly "~definition"?: Id;
} & ValidFillsMark<VF>;

/**
 * The ending Compiled and a bound contract hold: every `Ending<V>` assigns to it, since its value
 * type is erased there and restored at its mapper.
 */
export type ErasedEnding = Ending<never, string, never>;

/**
 * An unknown ending's target: an uncertain event, taking Flow's {@link Flow.Unknown} by default.
 */
export type UnknownEnding<Id extends string = string, C = unknown, V = Flow.Unknown> = Ending<
  V,
  Id,
  C
> & {
  readonly "~uncertain": true;
};

/**
 * The record form of a write's `unknown:` ending: optional handlers per {@link Flow.Unknown} tag
 * (narrowed to that variant) and a required `otherwise` handler (or `Flow.ignore`).
 */
export type UnknownRecord<Id extends string = string, C = unknown> = {
  readonly [K in Flow.Unknown["_tag"]]?:
    | UnknownEnding<Id, C, Extract<Flow.Unknown, { readonly _tag: K }>>
    | Ignore;
} & {
  readonly otherwise: UnknownEnding<Id, C> | Ignore;
};

/**
 * What a write's `unknown:` field accepts: a single uncertain event/mapping, `Flow.ignore`, or a
 * record per {@link Flow.Unknown} tag with `otherwise`.
 */
export type UnknownMapping<Id extends string = string, C = unknown> =
  | UnknownEnding<Id, C>
  | Ignore
  | UnknownRecord<Id, C>;

// FLOW_STATE_ALLOW_UNKNOWN: erased Bound endings omit concrete MapperContext until bound.
type NotSentContext<C> = unknown extends C
  ? unknown
  : { readonly [K in keyof C]: K extends "attempt" ? C[K] | undefined : C[K] };

/**
 * The value one failure tag carries: the commit's error of that tag, `Outcome.failure` unwrapped.
 */
export type FailureOf<E, T extends string> = Extract<
  E extends OutcomeUnknown<infer _U> ? never : E extends OutcomeFailure<infer X> ? X : E,
  { readonly _tag: T }
>;

/**
 * A write's endings mapped onto the declarer's events, by origin: `success` takes the commit's
 * value, `failure` is exhaustive over the commit's own failure tags and nothing else (or
 * `Flow.ignore`), each taking its error; `notSent`, optional, takes Flow's `NotSent` for a commit
 * never sent (or `Flow.ignore`); `unknown` takes a single uncertain target, `Flow.ignore`, or a
 * tag record with required `otherwise`. Every mapper also takes `C`, the call's {@link MapperContext}.
 */
export type WriteEndings<E, A, Id extends string = string, C = unknown> = {
  readonly success: Ending<A, Id, C>;
  readonly failure: { readonly [T in FailureTag<E>]: Ending<FailureOf<E, T>, Id, C> | Ignore };
  readonly notSent?: Ending<Flow.NotSent, Id, NotSentContext<C>> | Ignore;
  readonly unknown: UnknownMapping<Id, C>;
};

/**
 * The erased `unknown:` configuration a Bound write contract carries at runtime.
 */
export type ErasedUnknown =
  | ErasedEnding
  | Ignore
  | ({ readonly [K in Flow.Unknown["_tag"]]?: ErasedEnding | Ignore } & {
      readonly otherwise?: ErasedEnding | Ignore;
    });

/**
 * What every bound contract carries, whichever its kind.
 */
export type BoundFields = {
  readonly contract: string;
  readonly identity: symbol;
  readonly input: Schema.Codec<Values, Values>;
  readonly inputJson: Schema.Codec<Values, Values>;
  readonly key: ReadonlyArray<string>;
  readonly keyText: Schema.Codec<Values, string>;
  readonly keyJson: Schema.Codec<Values, Values>;
  readonly concurrency: Concurrency;
  readonly success: ErasedEnding;
  readonly failure: Readonly<Record<string, ErasedEnding | Ignore>>;
};

/**
 * A contract bound to a definition's events: what `operations` declares under one name, in the
 * shape the compiler reads.
 */
export type Bound<
  K extends "write" | "read" | "stream" = "write" | "read" | "stream",
  R = unknown,
  I = Values,
  Ky = Values,
  Id extends string = string,
  P = unknown,
  C extends Concurrency = Concurrency,
  A = unknown,
  E = unknown,
  Kb = unknown,
  Del extends "every" | "latest" = "every" | "latest",
  Pos extends string = string,
  Fills extends string | false = string | false,
> = (K extends "write"
  ? BoundFields & {
      readonly kind: "write";
      readonly notSent: Option.Option<ErasedEnding | Ignore>;
      readonly unknown: ErasedUnknown;
    }
  : K extends "stream"
    ? Omit<BoundFields, "success"> & {
        readonly kind: "stream";
        readonly delivers: "every" | "latest";
        readonly position: Option.Option<string>;
        readonly fills: Option.Option<string>;
        readonly value: Option.Option<ErasedEnding>;
        readonly pages: Option.Option<ErasedEnding>;
        readonly missed: Readonly<Record<string, ErasedEnding | Ignore>>;
        readonly hasCatchUp: boolean;
        readonly hasReconnect: boolean;
      }
    : BoundFields & { readonly kind: "read"; readonly verb: "lookup" | "subscribe" }) &
  Branded<"bound"> & {
    readonly "~requires"?: R;
    readonly "~input"?: I;
    readonly "~key"?: Ky;
    // A phantom type: the definition whose events its endings map onto.
    readonly "~definition"?: Id;
    // A phantom type: a write contract's progress P and concurrency policy C.
    readonly "~write"?: () => readonly [P, C];
    // A phantom type: a read contract's data A and error E.
    readonly "~read"?: () => readonly [A, E];
    // A phantom type: a write contract's idempotency value type.
    readonly "~keyedBy"?: () => Kb;
    // A phantom type: a stream contract's item A, error E, delivery mode, position field, and fills target.
    readonly "~stream"?: () => readonly [A, E, Del, Pos, Fills];
  };

/**
 * The decoded input a bound contract takes, as its handles' selects return it.
 */
export type BoundInput<B> = B extends { readonly "~input"?: infer I }
  ? Exclude<I, undefined>
  : never;

/**
 * The key fields of a bound contract's input, as its handles' key callbacks return them.
 */
export type BoundKey<B> = B extends { readonly "~key"?: infer Ky } ? Exclude<Ky, undefined> : never;

/**
 * The progress type a bound write contract declares (`never` when undeclared).
 */
export type BoundProgress<B> = B extends { readonly "~write"?: infer W }
  ? NonNullable<W> extends () => readonly [infer P, Concurrency]
    ? P
    : never
  : never;

/**
 * The concurrency policy a bound write contract declares.
 */
export type BoundConcurrency<B> = B extends { readonly "~write"?: infer W }
  ? NonNullable<W> extends () => readonly [unknown, infer C extends Concurrency]
    ? C
    : Concurrency
  : Concurrency;

/**
 * The idempotency key value type a bound write contract keys by (`Attempt["id"]` or input field values).
 */
// FLOW_STATE_ALLOW_UNKNOWN: erased Bound has no declared idempotency key type.
export type BoundKeyedBy<B> = B extends { readonly "~keyedBy"?: infer Kb }
  ? NonNullable<Kb> extends () => infer T
    ? T
    : unknown
  : unknown;

/**
 * The data type a bound read contract returns.
 */
// FLOW_STATE_ALLOW_UNKNOWN: erased Bound has no declared read data type.
export type BoundReadValue<B> = B extends { readonly "~read"?: infer R }
  ? NonNullable<R> extends () => readonly [infer A, unknown]
    ? A
    : unknown
  : unknown;

/**
 * The error type a bound read contract can fail with (`never` when infallible).
 */
// FLOW_STATE_ALLOW_UNKNOWN: erased Bound has no declared read error type.
export type BoundReadError<B> = B extends { readonly "~read"?: infer R }
  ? NonNullable<R> extends () => readonly [unknown, infer E]
    ? E
    : unknown
  : unknown;

/**
 * The item type a bound stream contract emits.
 */
// FLOW_STATE_ALLOW_UNKNOWN: erased Bound has no declared stream item type.
export type BoundStreamValue<B> = B extends { readonly "~stream"?: infer S }
  ? NonNullable<S> extends () => readonly [infer A, unknown, "every" | "latest", string, unknown]
    ? A
    : unknown
  : unknown;

/**
 * The custom error union a bound stream contract can fail with (`never` when infallible).
 */
export type BoundStreamError<B> = B extends { readonly "~stream"?: infer S }
  ? NonNullable<S> extends () => readonly [unknown, infer E, "every" | "latest", string, unknown]
    ? E
    : never
  : never;

/**
 * The delivery mode (`"every"` | `"latest"`) of a bound stream contract.
 */
export type BoundStreamDelivers<B> = B extends { readonly "~stream"?: infer S }
  ? NonNullable<S> extends () => readonly [unknown, unknown, infer D, string, unknown]
    ? D
    : "every" | "latest"
  : "every" | "latest";

/**
 * The memory field name a bound stream fills (`false` when undeclared).
 */
export type BoundFills<B> = B extends { readonly "~stream"?: infer S }
  ? NonNullable<S> extends () => readonly [unknown, unknown, "every" | "latest", string, infer F]
    ? F
    : false
  : false;

/**
 * The position field name (`string` or `never`) of a bound stream contract.
 */
export type BoundStreamPosition<B> = B extends { readonly "~stream"?: infer S }
  ? NonNullable<S> extends () => readonly [unknown, unknown, "every" | "latest", infer Pos, unknown]
    ? Pos
    : never
  : never;

/**
 * The `fills` memory field name (`string | false`) of a bound stream contract.
 */
export type BoundStreamFills<B> = B extends { readonly "~stream"?: infer S }
  ? NonNullable<S> extends () => readonly [unknown, unknown, "every" | "latest", string, infer F]
    ? F
    : string | false
  : string | false;

/**
 * What an ending's mapper reads beside the value: the call's input `I`, its Attempt `A` (absent for
 * a read or declined commit), its commit's progress `P | undefined` (or `undefined` when undeclared),
 * and its picked key record `K`, each typed from the contract.
 *
 * **Details**
 *
 * For a bound contract `B`, `MapperContext<BoundInput<B>, BoundKey<B>>`.
 */
export type MapperContext<I, K, A = Attempt<I, K>, P = never> = {
  readonly input: I;
  readonly attempt: A;
  readonly progress: [P] extends [never] ? undefined : P | undefined;
  readonly key: K;
};

type RequiredKeyOf<T> = {
  readonly [P in keyof T]-?: Record<never, never> extends Pick<T, P> ? never : P;
}[keyof T];

/**
 * The fields a contract's key may name: its input's required fields.
 */
export type KeyFields<F extends Fields> = ReadonlyArray<RequiredKeyOf<StructType<F>> & string>;

/**
 * An accepted input or output specification on a stream contract: a service-free Schema or field map.
 */
// oxlint-disable-next-line lint-bomb/no-explicit-any -- Schema.Codec is invariant in Type/Encoded across arbitrary service-free stream Schemas
export type SchemaSpec = Schema.Codec<any, any> | Fields;

/**
 * The decoded runtime value type of a {@link SchemaSpec}.
 */
export type SpecType<Spec extends SchemaSpec> =
  Spec extends Schema.Codec<
    infer A,
    // oxlint-disable-next-line lint-bomb/no-explicit-any -- encoded wire shape of an arbitrary service-free Schema
    any
  >
    ? A
    : Spec extends Fields
      ? StructType<Spec>
      : never;

/**
 * The key field tuple allowed for a stream input specification (empty tuple `[]` for non-object or
 * empty inputs, otherwise required non-optional fields).
 */
export type KeySpec<In extends SchemaSpec> = ReadonlyArray<RequiredKeyOf<SpecType<In>> & string>;

type SimplifyRecord<T> = { readonly [K in keyof T]: T[K] };

/**
 * The picked key record of a stream contract given its decoded input type `InType` and key field tuple.
 */
export type StreamKeyRecord<InType, Key extends ReadonlyArray<string>> = [Key[number]] extends [
  never,
]
  ? Record<never, never>
  : SimplifyRecord<Pick<InType, Key[number] & keyof InType>>;

type IsValidFillsType<T> = [T] extends [never]
  ? false
  : T extends ReadonlyArray<unknown>
    ? true
    : T extends number
      ? true
      : T extends
            | boolean
            | string
            | symbol
            | bigint
            | null
            | undefined
            // FLOW_STATE_ALLOW_UNKNOWN: exclude function values from valid fills memory field types.
            | ((...args: ReadonlyArray<never>) => unknown)
        ? false
        : T extends Readonly<Record<string, unknown>>
          ? true
          : false;

/**
 * The names of a definition's memory fields eligible for `"every"` `fills` tracking (array,
 * record, or numeric counters).
 */
export type ValidFills<Mem> = {
  readonly [K in keyof Mem & string]: IsValidFillsType<Exclude<Mem[K], undefined>> extends true
    ? K
    : never;
}[keyof Mem & string];

/**
 * A key as a record: the input's key fields and their values.
 */
export type KeyRecord<F extends Fields, Key extends ReadonlyArray<string>> = Pick<
  StructType<F>,
  Key[number] & keyof StructType<F>
>;

/**
 * Any actor's snapshot, as a passive read takes it: the store revision it was published at.
 */
export type SnapshotOfAny = { readonly state: string };

/**
 * The Schema of a write's Attempt: its id, operation, key, input, re-sends and whether an earlier
 * send may have applied, decoded with the write's own input and key Schemas.
 */
export type AttemptSchema<F extends Fields, Key extends ReadonlyArray<string>> = Schema.Struct<{
  readonly id: Schema.brand<Schema.String, "flow-state/AttemptId">;
  readonly operation: Schema.String;
  readonly key: Schema.Struct<Pick<F, Key[number] & keyof F>>;
  readonly input: Schema.Struct<F>;
  readonly retryCount: Schema.Number;
  readonly mayHaveApplied: Schema.Boolean;
}>;

/**
 * The services an operations record's contracts require: the union of each bound contract's
 * Effect requirement.
 */
export type RequirementsOf<O> = Exclude<
  { readonly [K in keyof O]: O[K] extends { readonly "~requires"?: infer R } ? R : never }[keyof O],
  undefined
>;

/**
 * What a bound contract keeps for the core: its call, its key's text from a value's key fields,
 * and the services its call needs, which the boot checks the Runtime provides.
 */
export type BoundInternals = (
  | {
      readonly kind: "write";
      readonly call: (...args: ReadonlyArray<never>) => ReturnType<Commit>;
      readonly idempotency: "attempt" | ReadonlyArray<string>;
      readonly writes: Option.Option<(...args: ReadonlyArray<never>) => ReadonlyArray<ReadWrite>>;
    }
  | {
      readonly kind: "read";
      readonly call: (...args: ReadonlyArray<never>) => ReturnType<Lookup>;
      readonly staleTime: number;
      readonly gcTime: number;
      // How a persisted read's saved data is written and read back; none when it is not saved.
      readonly saved: Option.Option<SavedCodec>;
      // Its declared output Schema as JSON, which a payload carries its data by; none without one.
      // FLOW_STATE_ALLOW_UNKNOWN: a read's data is the lookup's own value.
      readonly outputJson: Option.Option<Schema.Codec<unknown, unknown>>;
      // Whether its output Schema accepts a value a write gives it; none when it declares none.
      // FLOW_STATE_ALLOW_UNKNOWN: a written value is checked here, before it is trusted.
      readonly accepts: Option.Option<(data: unknown) => boolean>;
    }
  | {
      readonly kind: "stream";
      // FLOW_STATE_ALLOW_UNKNOWN: erased stream subscribe callback invoked synchronously at host open.
      readonly subscribe: (...args: ReadonlyArray<never>) => unknown;
      // FLOW_STATE_ALLOW_UNKNOWN: erased catchUp callback invoked on gap repair when declared.
      readonly catchUp: Option.Option<(...args: ReadonlyArray<never>) => unknown>;
      // FLOW_STATE_ALLOW_UNKNOWN: optional reconnect error predicate checked on stream failure.
      readonly reconnectWhile: Option.Option<(error: unknown) => boolean>;
      // FLOW_STATE_ALLOW_UNKNOWN: normalized internal reconnect schedule compiled into ReconnectSchedule.
      readonly reconnectSchedule: Option.Option<unknown>;
      readonly idleTimeMs: Option.Option<number>;
      // FLOW_STATE_ALLOW_UNKNOWN: erased JSON codec for persisted stream output values.
      readonly outputJson: Schema.Codec<unknown, unknown>;
      readonly outputCodec: SavedCodec;
      readonly positionCodec: Option.Option<SavedCodec>;
      readonly requiresVersion: boolean;
      readonly delivers: "every" | "latest";
      readonly position: Option.Option<string>;
    }
) & {
  readonly textOfKey: (value: Values) => Option.Option<string>;
  readonly services: Services;
  // What the operation means for entity records, when a domain bound it.
  readonly domain: Option.Option<DomainEntry>;
};

/**
 * A server write's idempotency value type from its contract fields and idempotency option.
 */
export type KeyedByOf<F extends Fields, Idem> =
  Idem extends ReadonlyArray<infer K extends keyof F & string>
    ? K extends keyof StructType<F>
      ? StructType<F>[K]
      : never
    : Attempt["id"];

/**
 * A write operation's options: `writes`, the read changes its success makes, from its answer and
 * input, each named by `resource.set(key, value)` or `resource.update(key, update)`.
 */
export type WriteOptions<A, I> = {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: an operation without writes changes no read on success
  readonly writes?: (success: { readonly value: A; readonly input: I }) => ReadonlyArray<ReadWrite>;
};

/**
 * A write's progress Schema: what its commit reports with `progress(p)`, of type `P`.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a progress Schema's encoded side is never read; its type P is.
export type ProgressSchema<P> = Schema.Codec<P, unknown>;

/**
 * What the server keys a write by: the Attempt's id, or the input fields that name it.
 */
export type Idempotency<F extends Fields> = "attempt" | ReadonlyArray<keyof F & string>;

/**
 * What a commit receives beside its input: its Attempt, and `progress(p)` to report how far it got
 * in the type its contract's `progress` Schema declares (`never`, so not callable, without one).
 */
export type CommitContextOf<F extends Fields, Key extends ReadonlyArray<string>, P> = {
  readonly attempt: Attempt<StructType<F>, KeyRecord<F, Key>>;
  readonly progress: (value: P) => void;
  // The version a domain write's one record was predicted over, for the server's If-Match; none
  // for a write with no prediction or a record with no version.
  readonly basedOn: Option.Option<number>;
};

/**
 * A server write, declared once: inert until a machine commits it.
 */
export type Transaction<
  F extends Fields = Fields,
  A = never,
  E = never,
  R = never,
  Key extends ReadonlyArray<string> = ReadonlyArray<keyof F & string>,
  P = never,
  C extends Concurrency = Concurrency,
  Idem extends Idempotency<F> = "attempt",
> = {
  readonly kind: "transaction";
  readonly id: string;
  readonly guarded: boolean;
  readonly input: Schema.Struct<F>;
  readonly key: Key;
  readonly concurrency: C;
  readonly services: Services;
  readonly idempotency: Idempotency<F>;
  /**
   * The Schema of this write's Attempt: what memory, an event or saved data holds to name one
   * Attempt, as a cancel's `attempt` option reads it.
   */
  readonly Attempt: AttemptSchema<F, Key>;
  readonly commit: (
    input: StructType<F>,
    context: CommitContextOf<F, Key, P>,
  ) => Effect.Effect<A, E, R>;
  readonly outcomes: {
    <Id extends string = string>(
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
    >;
    <Id extends string = string>(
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
      options: WriteOptions<A, StructType<F>>,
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
    >;
  };
};

/**
 * A server read, declared once: inert until a machine looks it up.
 */
export type Resource<
  F extends Fields = Fields,
  A = never,
  E = never,
  R = never,
  Key extends ReadonlyArray<string> = ReadonlyArray<keyof F & string>,
> = {
  readonly kind: "resource";
  readonly id: string;
  readonly input: Schema.Struct<F>;
  readonly key: Key;
  readonly services: Services;
  readonly staleTime: Duration.Input;
  readonly gcTime: Duration.Input;
  readonly lookup: (input: StructType<F>) => Effect.Effect<A, E, R>;
  /**
   * Reads this resource's entry for an input as a snapshot's store held it: the row `O.x.get`
   * would show, or `undefined` when that store had no entry for the key.
   *
   * **When to use**
   *
   * In a view, to show data another actor read, without placing or asking anything.
   *
   * **Gotchas**
   *
   * - It creates, holds, refreshes and starts nothing; an input whose key has no valid form throws.
   */
  readonly get: (
    snapshot: SnapshotOfAny,
    input: StructType<F>,
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's read: undefined for a key the snapshot's store has no entry for
  ) => ReadRow<A, E, KeyRecord<F, Key>> | undefined;
  readonly outcomes: <
    Id extends string = string,
    const X extends ReadEndings<
      E,
      A,
      Id,
      MapperContext<StructType<F>, KeyRecord<F, Key>, undefined>
    > = ReadEndings<E, A, Id, MapperContext<StructType<F>, KeyRecord<F, Key>, undefined>>,
  >(
    endings: X,
  ) => Bound<"read", R, StructType<F>, KeyRecord<F, Key>, Id, never, Concurrency, A, E> &
    (X extends { readonly value: unknown } ? Placed<A> : LookedUp);
  /**
   * A change of this read's entry at a key that replaces its data, for a commit's `optimistic` or
   * an operation's `writes`, as `Ref.set` replaces a Ref's value.
   *
   * **Gotchas**
   *
   * - The key holds exactly the read's key fields.
   */
  readonly set: <const K extends KeyRecord<F, Key>>(
    key: K & Exactly<K, KeyRecord<F, Key>>,
    value: A,
  ) => ReadWrite;
  /**
   * A change of this read's entry at a key that derives its data from the current data, as
   * `Ref.update` does: the update returns the new data and never changes the current.
   *
   * **Gotchas**
   *
   * - The key holds exactly the read's key fields.
   * - An update never declines: it returns the new data whatever the current is.
   */
  readonly update: <const K extends KeyRecord<F, Key>>(
    key: K & Exactly<K, KeyRecord<F, Key>>,
    update: (current: Readonly<A>) => A,
  ) => ReadWrite;
};
