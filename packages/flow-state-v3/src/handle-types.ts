import type { Option } from "effect";
import type { Attempt, Concurrency, ReadWrite, Values } from "./core/compiled.ts";
import type { AnyRow, EveryStreamRow, LatestStreamRow, ReadRow, WriteRow } from "./core/rows.ts";
import type {
  BoundConcurrency,
  BoundInput,
  BoundKey,
  BoundProgress,
  BoundReadError,
  BoundReadValue,
  BoundStreamDelivers,
  BoundStreamError,
  BoundStreamPosition,
  BoundStreamValue,
} from "./contract.ts";
import type { GuardArg, SelectArg } from "./handles.ts";
import type { Branded } from "./made.ts";
import type { ActionToken, GuardToken } from "./tokens.ts";

type Simplify<T> = { readonly [K in keyof T]: T[K] };

/**
 * A write operation's members, guards and row read (`O.x.get`); `get` reads a snapshot of its own
 * definition, whose operations are `N`.
 */
export type WriteHandle<
  M,
  I,
  K = Values,
  Id extends string = string,
  L extends string = string,
  N extends string = string,
  P = never,
  C extends Concurrency = Concurrency,
  Cx = Values,
> = {
  readonly commit: {
    <Ev>(select: (input: SelectArg<M, Ev>) => I): ActionToken<Ev, Id>;
    <Ev>(
      select: (input: SelectArg<M, Ev>) => I,
      options: CommitOptions<M, Ev>,
    ): ActionToken<Ev, Id>;
  };
  // FLOW_STATE_ALLOW_UNKNOWN: a keyless member reads no event, so it fits a handler of any.
  readonly retry: ActionToken<unknown, Id> &
    (<Ev>(key: (input: SelectArg<M, Ev>) => K) => ActionToken<Ev, Id>);
  // FLOW_STATE_ALLOW_UNKNOWN: as above.
  readonly cancel: ActionToken<unknown, Id> & {
    <Ev>(key: (input: SelectArg<M, Ev>) => K): ActionToken<Ev, Id>;
    <Ev>(
      key: (input: SelectArg<M, Ev>) => K,
      options: CancelOptions<M, Ev, I, K>,
    ): ActionToken<Ev, Id>;
    // FLOW_STATE_ALLOW_UNKNOWN: as above.
    (options: { readonly onDispose: false }): ActionToken<unknown, Id>;
  };
  readonly idle: <Ev>(key: (input: GuardArg<M, Ev, L, Cx>) => K) => GuardToken<Ev, Id>;
  readonly retryable: {
    // FLOW_STATE_ALLOW_UNKNOWN: a keyless guard reads no event, so it fits a handler of any.
    (options: { readonly times: number }): GuardToken<unknown, Id>;
    <Ev>(
      key: (input: GuardArg<M, Ev, L, Cx>) => K,
      options: { readonly times: number },
    ): GuardToken<Ev, Id>;
  };
  readonly get: [keyof K] extends [never]
    ? {
        (
          operations: ReadonlyMap<N, ReadonlyMap<string, AnyRow>>,
        ): Option.Option<WriteRow<I, K, P, C>>;
        (
          operations: ReadonlyMap<N, ReadonlyMap<string, AnyRow>>,
          key: K,
        ): Option.Option<WriteRow<I, K, P, C>>;
      }
    : (
        operations: ReadonlyMap<N, ReadonlyMap<string, AnyRow>>,
        key: K,
      ) => Option.Option<WriteRow<I, K, P, C>>;
};

/**
 * A keyed cancel's option: `attempt`, the one Attempt it may act on, read from the turn's memory
 * and event.
 *
 * **When to use**
 *
 * When the cancel comes from something shown earlier, such as a notice about one Attempt, so a
 * cancel that arrives after that Attempt ended never acts on a newer one.
 *
 * **Details**
 *
 * The cancel acts only when the Attempt heads the lane the key names; otherwise it changes
 * nothing and records `CancelMissed`. `null` names no Attempt.
 */
export type CancelOptions<M, Ev, I, K> = {
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's public word: a handle select that names no Attempt misses
  readonly attempt: (input: SelectArg<M, Ev>) => Attempt<I, K> | null;
};

/**
 * A commit's one option: `optimistic`, the read changes readers see from its start, read from the
 * starting turn's memory and event, each named by `resource.set(key, value)` or
 * `resource.update(key, update)`.
 */
export type CommitOptions<M, P> = {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: a commit without optimistic changes no read at start
  readonly optimistic?: (input: SelectArg<M, P>) => ReadonlyArray<ReadWrite>;
};

/**
 * A read operation's members: `lookup` asks its slot's entry, `cancel` drops the slot, `refetch`
 * asks the slot's entry again now, `invalidate` and `clear` make every entry a partial key
 * names stale or empty, and `get` reads its row from a snapshot's operations.
 */
export type ReadHandle<
  M,
  I,
  K = Values,
  A = unknown,
  E = unknown,
  Id extends string = string,
  N extends string = string,
> = {
  readonly lookup: <Ev>(select: (input: SelectArg<M, Ev>) => I) => ActionToken<Ev, Id>;
  // FLOW_STATE_ALLOW_UNKNOWN: a keyless member reads no event, so it fits a handler of any.
  readonly cancel: ActionToken<unknown, Id>;
  // FLOW_STATE_ALLOW_UNKNOWN: as above.
  readonly refetch: ActionToken<unknown, Id>;
  readonly invalidate: <Ev>(key: (input: SelectArg<M, Ev>) => Partial<I>) => ActionToken<Ev, Id>;
  readonly clear: <Ev>(key: (input: SelectArg<M, Ev>) => Partial<I>) => ActionToken<Ev, Id>;
  readonly get: [keyof K] extends [never]
    ? (operations: ReadonlyMap<N, ReadonlyMap<string, AnyRow>>) => Option.Option<ReadRow<A, E, K>>
    : (
        operations: ReadonlyMap<N, ReadonlyMap<string, AnyRow>>,
        key: K,
      ) => Option.Option<ReadRow<A, E, K>>;
};

/**
 * A read a state places while it is active, in its `activities`: `O.x.subscribe(select)`.
 */
export type ActivityToken<Id extends string = string> = Branded<"activity"> & {
  readonly operation: string;
  // A phantom type: the definition whose state may place it.
  readonly "~definition"?: Id;
};

/**
 * What a placement's select reads: the committed memory and the context `Cx`.
 */
export type PlacementArg<M, Cx = Values> = { readonly memory: M; readonly context: Cx };

/**
 * A placement's options: `when`, read on the committed memory, places the read only while it
 * holds; `placeholder`, the data shown while a new key has none, from the placement's last key's
 * input and data (none before its first) and the new key's input.
 */
export type SubscribeOptions<I, A, M = Values, Cx = Values> = {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: a placement without `when` is placed while its state is active
  readonly when?: (input: PlacementArg<M, Cx>) => boolean;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: a placement without a placeholder shows nothing while a new key has no data
  readonly placeholder?: (
    input: PlaceholderArg<I, A>,
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's public word: a placeholder may give nothing, as `previous?.data` does before a first key
  ) => A | undefined;
};

/**
 * What a placement's `placeholder` reads: the last key's input and data, absent before the
 * placement's first key had data, and the new key's input.
 */
export type PlaceholderArg<I, A> = {
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's public word: `previous` is absent before a first key, read as `previous?.data`
  readonly previous: { readonly input: I; readonly data: A } | undefined;
  readonly input: I;
};

/**
 * A placed read operation's members: `subscribe` places it in a state's `activities`, keyed by its
 * select; `refetch` asks the placement's entry again now; `invalidate` and `clear` make every entry
 * a partial key names stale or empty; `get` reads its row from a snapshot's operations.
 */
export type PlacedReadHandle<
  M,
  I,
  A,
  K = Values,
  E = unknown,
  Id extends string = string,
  Cx = Values,
  N extends string = string,
> = {
  readonly subscribe: {
    (select: (input: PlacementArg<M, Cx>) => I): ActivityToken<Id>;
    (
      select: (input: PlacementArg<M, Cx>) => I,
      options: SubscribeOptions<I, A, M, Cx>,
    ): ActivityToken<Id>;
    readonly each: {
      (select: (input: PlacementArg<M, Cx>) => ReadonlyArray<I>): ActivityToken<Id>;
      (
        select: (input: PlacementArg<M, Cx>) => ReadonlyArray<I>,
        options: SubscribeOptions<I, A, M, Cx>,
      ): ActivityToken<Id>;
    };
  };
  // FLOW_STATE_ALLOW_UNKNOWN: a keyless member reads no event, so it fits a handler of any.
  readonly refetch: ActionToken<unknown, Id>;
  readonly invalidate: <Ev>(key: (input: SelectArg<M, Ev>) => Partial<I>) => ActionToken<Ev, Id>;
  readonly clear: <Ev>(key: (input: SelectArg<M, Ev>) => Partial<I>) => ActionToken<Ev, Id>;
  readonly get: [keyof K] extends [never]
    ? (operations: ReadonlyMap<N, ReadonlyMap<string, AnyRow>>) => Option.Option<ReadRow<A, E, K>>
    : (
        operations: ReadonlyMap<N, ReadonlyMap<string, AnyRow>>,
        key: K,
      ) => Option.Option<ReadRow<A, E, K>>;
};

/**
 * Options passed when placing a stream operation via `O.x.subscribe` or `O.x.subscribe.each`.
 */
export type StreamSubscribeOptions<M = Values, Cx = Values> = {
  readonly when?: (input: PlacementArg<M, Cx>) => boolean;
};

type StreamRowOf<Del extends "every" | "latest", A, E, K> = Del extends "latest"
  ? LatestStreamRow<A, E, K>
  : EveryStreamRow<E, K>;

type BookmarkAtType<A, Pos extends string> = [Pos] extends [never]
  ? never
  : Pos extends keyof A
    ? A[Pos]
    : never;

/**
 * A placed stream operation's handle: `subscribe` and `subscribe.each`, callable + bare token
 * `refetch`, `get` returning `Option<Row>`, and conditional `bookmark` on positioned `"every"` streams.
 */
export type PlacedStreamHandle<
  M,
  I,
  K,
  A,
  E,
  Id extends string = string,
  Cx = Values,
  N extends string = string,
  Del extends "every" | "latest" = "every" | "latest",
  Pos extends string = never,
> = {
  readonly subscribe: {
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- stream placement select may return undefined to stand down
    (select: (input: PlacementArg<M, Cx>) => I | undefined): ActivityToken<Id>;
    (
      // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- stream placement select may return undefined to stand down
      select: (input: PlacementArg<M, Cx>) => I | undefined,
      options: StreamSubscribeOptions<M, Cx>,
    ): ActivityToken<Id>;
    readonly each: {
      (select: (input: PlacementArg<M, Cx>) => ReadonlyArray<I>): ActivityToken<Id>;
      (
        select: (input: PlacementArg<M, Cx>) => ReadonlyArray<I>,
        options: StreamSubscribeOptions<M, Cx>,
      ): ActivityToken<Id>;
    };
  };
  // FLOW_STATE_ALLOW_UNKNOWN: bare token reads no event; keyed form infers handler event payload.
  readonly refetch: ActionToken<unknown, Id> &
    (<Ev>(key: (input: SelectArg<M, Ev>) => K) => ActionToken<Ev, Id>);
  readonly get: [keyof K] extends [never]
    ? (
        operations: ReadonlyMap<N, ReadonlyMap<string, AnyRow>>,
      ) => Option.Option<StreamRowOf<Del, A, E, K>>
    : (
        operations: ReadonlyMap<N, ReadonlyMap<string, AnyRow>>,
        key: K,
      ) => Option.Option<StreamRowOf<Del, A, E, K>>;
} & ([BookmarkAtType<A, Pos>] extends [never]
  ? Record<never, never>
  : {
      readonly bookmark: <Ev>(
        select: (
          input: SelectArg<M, Ev>,
        ) => [keyof K] extends [never]
          ? { readonly at: BookmarkAtType<A, Pos> | undefined }
          : { readonly key: K; readonly at: BookmarkAtType<A, Pos> | undefined },
      ) => ActionToken<Ev, Id>;
    });

export type Handles<O, M, Id extends string, L extends string, Cx = Values> = {
  readonly [
    K in keyof O as K extends `${infer D}:${string}` ? D : K
  ]: K extends `${infer D}:${string}`
    ? {
        readonly [E in keyof O as E extends `${D}:${infer N}` ? N : never]: HandleOf<
          O,
          E,
          M,
          Id,
          L,
          Cx
        >;
      }
    : HandleOf<O, K, M, Id, L, Cx>;
};

/**
 * A domain read's handle: it looks up, places, pages with `more`, and reads its rows.
 */
export type DomainReadHandle<
  M,
  I,
  A,
  K,
  E,
  Id extends string,
  Cx,
  Names extends string,
  P extends string = never,
> = PlacedReadHandle<M, I, A, K, E, Id, Cx, Names> &
  Pick<ReadHandle<M, I, K, A, E, Id, Names>, "lookup"> & {
    readonly more: <Ev>(
      select: (input: SelectArg<M, Ev>) => { readonly [F in Exclude<keyof K, P>]: K[F] },
    ) => ActionToken<Ev, Id>;
  };

/**
 * A domain write's handle: a write handle whose `commit` takes no options, since the domain's
 * `predicts` shows the write's change (CallSiteOptimisticOnDomain).
 */
export type DomainWriteHandle<H, M, I, Id extends string> = Omit<H, "commit"> & {
  readonly commit: <Ev>(select: (input: SelectArg<M, Ev>) => I) => ActionToken<Ev, Id>;
};

type HandleOf<O, K extends keyof O, M, Id extends string, L extends string, Cx> = O[K] extends {
  readonly "~domain"?: "read";
  readonly "~value"?: infer V;
  readonly "~paged"?: () => infer P extends string;
}
  ? DomainReadHandle<
      M,
      BoundInput<O[K]>,
      NonNullable<V> extends () => readonly [infer A] ? A : BoundReadValue<O[K]>,
      BoundKey<O[K]>,
      BoundReadError<O[K]>,
      Id,
      Cx,
      keyof O & string,
      P
    >
  : O[K] extends { readonly kind: "write" }
    ? "~domain" extends keyof O[K]
      ? DomainWriteHandle<
          WriteHandle<
            M,
            BoundInput<O[K]>,
            BoundKey<O[K]>,
            Id,
            L,
            keyof O & string,
            BoundProgress<O[K]>,
            BoundConcurrency<O[K]>,
            Cx
          >,
          M,
          BoundInput<O[K]>,
          Id
        >
      : WriteHandle<
          M,
          BoundInput<O[K]>,
          BoundKey<O[K]>,
          Id,
          L,
          keyof O & string,
          BoundProgress<O[K]>,
          BoundConcurrency<O[K]>,
          Cx
        >
    : O[K] extends { readonly kind: "stream" }
      ? PlacedStreamHandle<
          M,
          BoundInput<O[K]>,
          BoundKey<O[K]>,
          BoundStreamValue<O[K]>,
          BoundStreamError<O[K]>,
          Id,
          Cx,
          keyof O & string,
          BoundStreamDelivers<O[K]>,
          BoundStreamPosition<O[K]>
        >
      : O[K] extends { readonly "~verb"?: "subscribe"; readonly "~value"?: infer V }
        ? PlacedReadHandle<
            M,
            BoundInput<O[K]>,
            NonNullable<V> extends () => readonly [infer A] ? A : BoundReadValue<O[K]>,
            BoundKey<O[K]>,
            BoundReadError<O[K]>,
            Id,
            Cx,
            keyof O & string
          >
        : ReadHandle<
            M,
            BoundInput<O[K]>,
            BoundKey<O[K]>,
            BoundReadValue<O[K]>,
            BoundReadError<O[K]>,
            Id,
            keyof O & string
          >;

type SnapshotOperation<B> = B extends { readonly kind: "write" }
  ? [keyof BoundKey<B>] extends [never]
    ? WriteRow<BoundInput<B>, BoundKey<B>, BoundProgress<B>, BoundConcurrency<B>>
    : ReadonlyArray<
        Simplify<
          WriteRow<BoundInput<B>, BoundKey<B>, BoundProgress<B>, BoundConcurrency<B>> & {
            readonly key: BoundKey<B>;
          }
        >
      >
  : B extends { readonly kind: "stream" }
    ? [keyof BoundKey<B>] extends [never]
      ? | StreamRowOf<BoundStreamDelivers<B>, BoundStreamValue<B>, BoundStreamError<B>, BoundKey<B>>
        | undefined
      : ReadonlyArray<
          StreamRowOf<BoundStreamDelivers<B>, BoundStreamValue<B>, BoundStreamError<B>, BoundKey<B>>
        >
    : [keyof BoundKey<B>] extends [never]
      ? ReadRow<BoundReadValue<B>, BoundReadError<B>, BoundKey<B>> | undefined
      : ReadonlyArray<ReadRow<BoundReadValue<B>, BoundReadError<B>, BoundKey<B>>>;

/**
 * A typed snapshot's direct operations view (`snapshot.operations.<name>`): keyed operations as
 * row lists, unkeyed writes as their row, and unkeyed reads as their row or `undefined`.
 */
export type SnapshotOperations<O> = {
  readonly [K in keyof O]: SnapshotOperation<O[K]>;
};
