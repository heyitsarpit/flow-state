import type { Duration, Effect, Option, Schedule, Schema, Stream } from "effect";
import type { Values } from "./core/compiled.ts";
import type { FeedFailure } from "./core/rows.ts";
import type {
  Bound,
  Ending,
  FailureOf,
  FailureTag,
  KeySpec,
  SchemaSpec,
  ServiceIds,
  Services,
  SpecType,
  StreamKeyRecord,
} from "./contract-types.ts";
import type { BoundFills, ValidFills } from "./contract.ts";
import type { Ignore } from "./flow.ts";
import type { CatchUpResult, FeedSignal } from "./feed.ts";

/**
 * Exponential backoff descriptor accepted by stream `reconnect.schedule`.
 */
export type ReconnectBackoff = {
  readonly base: Duration.Input;
  readonly factor?: number;
  readonly max?: Duration.Input;
  readonly attempts?: number;
};

/**
 * Schedule accepted by stream `reconnect.schedule`: exponential backoff parameters or an Effect
 * `Schedule`.
 */
export type ReconnectScheduleSpec =
  | ReconnectBackoff
  // oxlint-disable-next-line lint-bomb/no-explicit-any -- Schedule output and input channels are invariant in Effect v4 and ignored by reconnect stepping
  | Schedule.Schedule<any>;

/**
 * Stream reconnect policy paired with `idleTime`.
 */
export type ReconnectConfig<E> = {
  readonly while?: (error: E) => boolean;
  readonly schedule?: ReconnectScheduleSpec;
};

/**
 * Context passed to stream outcome mappers: resolved actor `input` and picked `key`.
 */
export type StreamContext<I, K> = {
  readonly input: I;
  readonly key: K;
};

type FailureEventType<E, T extends string> =
  T extends FailureTag<E> ? FailureOf<E, T> : Extract<FeedFailure, { readonly _tag: T }>;

/**
 * Stream contract returned by {@link stream}. Bind it inside a definition's `operations` via
 * `.outcomes(...)`.
 */
export type StreamContract<
  I,
  A,
  K,
  E,
  R,
  Del extends "every" | "latest",
  Pos extends string,
  HasCatchUp extends boolean,
> = {
  readonly kind: "stream";
  readonly id: string;
  readonly input: Schema.Codec<I, Values>;
  // FLOW_STATE_ALLOW_UNKNOWN: Schema encoded representation varies by contract output schema.
  readonly output: Schema.Codec<A, unknown>;
  readonly key: ReadonlyArray<string>;
  readonly services: Services;
  readonly delivers: Del;
  readonly position: Option.Option<Pos>;
  readonly outcomes: Del extends "every"
    ? <
        Id extends string = string,
        VF extends string = string,
        F extends NoInfer<VF> | false = false,
      >(
        endings: {
          readonly fills: F;
          readonly value: Ending<A, Id, StreamContext<I, K>, VF>;
          readonly missed: {
            readonly Unproven: Ending<Record<never, never>, Id, StreamContext<I, K>, VF>;
            readonly Lost: Ending<Record<never, never>, Id, StreamContext<I, K>, VF>;
            readonly Reset: Ending<Record<never, never>, Id, StreamContext<I, K>, VF>;
          };
          readonly failure: {
            readonly [T in FailureTag<E> | FeedFailure["_tag"]]: Ending<
              FailureEventType<E, T>,
              Id,
              StreamContext<I, K>,
              VF
            >;
          };
        } & (HasCatchUp extends true
          ? { readonly pages?: Ending<ReadonlyArray<A>, Id, StreamContext<I, K>, VF> }
          : { readonly pages?: never }),
      ) => Bound<"stream", R, I, K, Id, never, "reject", A, E, never, Del, Pos, F>
    : <Id extends string = string>(endings: {
        readonly value?: Ending<A, Id, StreamContext<I, K>>;
        readonly failure?: {
          readonly [T in FailureTag<E> | FeedFailure["_tag"]]?:
            | Ending<FailureEventType<E, T>, Id, StreamContext<I, K>>
            | Ignore;
        };
        readonly fills?: never;
        readonly missed?: never;
        readonly pages?: never;
      }) => Bound<"stream", R, I, K, Id, never, "reject", A, E, never, "latest", never, false>;
};

// Reconnect & idleTime must be provided together or omitted together while preserving single-path contextual inference on `while`.
type ReconnectPair<E> = {
  /**
   * Reopens a dropped feed: `while` says which failures to retry, `schedule` the backoff. Without
   * it a drop is final. Comes with `idleTime`.
   */
  readonly reconnect?: ReconnectConfig<NoInfer<E>>;
  /**
   * How long a feed may stay silent before it counts as dropped, such as `"30 seconds"`; a server
   * keeps it alive with `Feed.ping`. Comes with `reconnect`.
   */
  readonly idleTime?: Duration.Input;
} & (
  | {
      // FLOW_STATE_ALLOW_UNKNOWN: presence-only guard so ReconnectConfig<NoInfer<E>> stays the sole inference source for while.
      readonly reconnect: unknown;
      readonly idleTime: Duration.Input;
    }
  | {
      readonly reconnect?: undefined;
      readonly idleTime?: undefined;
    }
);

type StreamFlatConfig<
  In extends SchemaSpec,
  Out extends SchemaSpec,
  Key extends ReadonlyArray<string>,
  S extends Services,
  Del extends "every" | "latest",
  Pos extends string,
  SubE,
  Extra,
> = {
  /** Names the stream in traces, Stories, `flow check` and error messages; unique in an app. */
  readonly id: string;
  /** The fields a subscription is opened with, as Schema fields: `{ account: Schema.String }`. */
  readonly input: In;
  /** The Schema of one value the feed delivers; every value is decoded by it. */
  readonly output: Out;
  /**
   * The input fields that name one feed. A machine holds one subscription per key; to share one
   * socket between machines, use `Feed.multiplex`.
   */
  readonly key: Key & KeySpec<NoInfer<In>>;
  /**
   * The Effect services `subscribe` uses, such as a socket client: `[BankApi]`. The runtime
   * setup provides them, so a Story can swap in a fake.
   */
  readonly services: S;
  /**
   * What a subscriber gets: `"latest"` delivers the current value, so values that arrive together
   * coalesce to the newest; `"every"` delivers each value in order, and with `position` and
   * `catchUp` none is lost across a reconnect.
   */
  readonly delivers: Del;
  /**
   * Opens the feed: an Effect `Stream` of `output` values, or `Feed` signals (`Feed.live`,
   * `Feed.ping`, `Feed.down`). It gets the input and `{ from, attempt }`: the last position seen,
   * to resume after, and which connection attempt this is.
   */
  readonly subscribe: (
    input: SpecType<In>,
    cursor: {
      readonly from:
        | ([Pos] extends [never] ? never : SpecType<Out>[keyof SpecType<Out> & Pos])
        | undefined;
      readonly attempt: number;
    },
  ) => Stream.Stream<
    | SpecType<Out>
    | FeedSignal<[Pos] extends [never] ? never : SpecType<Out>[keyof SpecType<Out> & Pos]>,
    SubE,
    ServiceIds<S>
  >;
} & Extra;

export type StreamOverloads = {
  <
    const In extends SchemaSpec,
    const Out extends SchemaSpec,
    const Key extends ReadonlyArray<string>,
    const S extends Services,
    const Pos extends string,
    SubE,
    CatchUpE,
  >(
    config: StreamFlatConfig<
      In,
      Out,
      Key,
      S,
      "every",
      Pos,
      SubE,
      {
        /**
         * The `output` field that orders the feed, such as a sequence number. Flow keeps the last one
         * seen, and a reconnect resumes after it. `"every"` only.
         */
        readonly position: Pos & (keyof SpecType<NoInfer<Out>> & string);
        /**
         * Fetches what was missed after a reconnect, one page at a time from the last `position`,
         * before live values resume. Returns `Feed.more`, `Feed.done` or `Feed.gone`. Needs
         * `position`.
         */
        readonly catchUp: (
          input: SpecType<In>,
          cursor: {
            readonly from: SpecType<Out>[keyof SpecType<Out> & Pos] | undefined;
            readonly next: string | undefined;
          },
        ) => Effect.Effect<
          CatchUpResult<SpecType<Out>, SpecType<Out>[keyof SpecType<Out> & Pos]>,
          CatchUpE,
          ServiceIds<S>
        >;
      } & ReconnectPair<SubE | CatchUpE>
    >,
  ): StreamContract<
    SpecType<In>,
    SpecType<Out>,
    StreamKeyRecord<SpecType<In>, Key>,
    SubE | CatchUpE,
    ServiceIds<S>,
    "every",
    Pos,
    true
  >;
  <
    const In extends SchemaSpec,
    const Out extends SchemaSpec,
    const Key extends ReadonlyArray<string>,
    const S extends Services,
    const Pos extends string = never,
    SubE = never,
  >(
    config: StreamFlatConfig<
      In,
      Out,
      Key,
      S,
      "every",
      Pos,
      SubE,
      {
        readonly position?: Pos & (keyof SpecType<NoInfer<Out>> & string);
        readonly catchUp?: undefined;
      } & ReconnectPair<SubE>
    >,
  ): StreamContract<
    SpecType<In>,
    SpecType<Out>,
    StreamKeyRecord<SpecType<In>, Key>,
    SubE,
    ServiceIds<S>,
    "every",
    Pos,
    false
  >;
  <
    const In extends SchemaSpec,
    const Out extends SchemaSpec,
    const Key extends ReadonlyArray<string>,
    const S extends Services,
    SubE = never,
  >(
    config: StreamFlatConfig<
      In,
      Out,
      Key,
      S,
      "latest",
      never,
      SubE,
      {
        readonly position?: undefined;
        readonly catchUp?: undefined;
      } & ReconnectPair<SubE>
    >,
  ): StreamContract<
    SpecType<In>,
    SpecType<Out>,
    StreamKeyRecord<SpecType<In>, Key>,
    SubE,
    ServiceIds<S>,
    "latest",
    never,
    false
  >;
};

type StreamFillsCheck<O, Mem> = {
  readonly [K in keyof O]: O[K] extends { readonly kind: "stream" }
    ? BoundFills<O[K]> extends ValidFills<Mem> | false
      ? O[K]
      : never
    : O[K];
};

/**
 * A definition's check of its stream operations' `fills`: each must name a memory field it may
 * fill, or the definition's `operations` is refused at compile time.
 */
export type DefinitionFillsCheck<O, Mem> = [
  {
    readonly [K in keyof O]: O[K] extends { readonly kind: "stream" }
      ? BoundFills<O[K]> extends ValidFills<Mem> | false
        ? never
        : K
      : never;
  }[keyof O],
] extends [never]
  ? Record<never, never>
  : { readonly operations: (tokens: never) => StreamFillsCheck<O, Mem> };
