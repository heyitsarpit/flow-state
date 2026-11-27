import { Data, Option, Predicate, Struct } from "effect";
import type { Attempt, Concurrency, Operation, Values } from "./compiled.ts";
import { type Lane, Phase, sentBefore } from "./world.ts";

/**
 * A read's row as a snapshot shows it, for a slot's or a placement's entry: `Pending` with no
 * confirmed data, `Ready` with data and no request, `Refreshing` with data and a request, or its
 * last landed ending that was not data (`Failure` with the lookup's typed error `E`, `Defect`,
 * `Interrupted`), which keeps the data it had.
 *
 * **Details**
 *
 * `data` is the confirmed data with each live optimistic value applied in start order, undefined
 * while there is none; `predicted` is true while any optimistic value is live.
 */
// FLOW_STATE_ALLOW_UNKNOWN: default unparameterized ReadRow data and error hold the contract's own types.
export type ReadRow<D = unknown, E = unknown, K = Values> = Data.TaggedEnum<{
  Pending: {
    key: K;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- no confirmed or predicted data yet when Pending
    data: D | undefined;
    predicted: boolean;
  };
  Ready: { key: K; data: D; predicted: boolean };
  Refreshing: { key: K; data: D; predicted: boolean };
  Failure: {
    key: K;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- last confirmed data may still be absent on Failure
    data: D | undefined;
    predicted: boolean;
    error: E;
  };
  Defect: {
    key: K;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- last confirmed data may still be absent on Defect
    data: D | undefined;
    predicted: boolean;
  };
  Interrupted: {
    key: K;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- last confirmed data may still be absent on Interrupted
    data: D | undefined;
    predicted: boolean;
  };
}>;

interface ReadRowType extends Data.TaggedEnum.WithGenerics<3> {
  readonly taggedEnum: ReadRow<this["A"], this["B"], this["C"]>;
}

/**
 * Constructors and matchers for {@link ReadRow}.
 */
export const ReadRow = Data.taggedEnum<ReadRowType>();

/**
 * The connection lifecycle phase exposed on stream snapshot rows.
 */
export type StreamConnection =
  | "Waiting"
  | "Connecting"
  | "Live"
  | "Repairing"
  | "Reconnecting"
  | "Flapping"
  | "Down";

/**
 * The gap timestamp recorded when an active stream encounters an unproven or lost position, or
 * resets a corrupt bookmark.
 */
export type StreamDrop = { readonly at: number };

/**
 * The built-in lifecycle failure modes delivered by a stream's `failure` mapper or shown on its row.
 */
export type FeedFailure = Data.TaggedEnum<{
  Closed: {};
  Silent: {};
  Flapping: {};
  // FLOW_STATE_ALLOW_UNKNOWN: Defect carries the Effect Cause or thrown defect value.
  Defect: { cause: unknown };
  Interrupted: {};
}>;

/**
 * Constructors and matchers for {@link FeedFailure}.
 */
export const FeedFailure = Data.taggedEnum<FeedFailure>();

/**
 * Snapshot row for an `"every"` stream key.
 */
export type EveryStreamRow<E = never, K = Record<never, never>> = {
  readonly kind: "stream";
  readonly key: K;
  readonly connection: StreamConnection;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- public stream row keeps undefined for absent drop
  readonly drop: StreamDrop | undefined;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- public stream row keeps undefined for absent failure
  readonly failure: E | FeedFailure | undefined;
  readonly catchingUp: boolean;
};

/**
 * Snapshot row for a `"latest"` stream key.
 */
export type LatestStreamRow<A = unknown, E = never, K = Record<never, never>> = {
  readonly kind: "stream";
  readonly key: K;
  readonly connection: StreamConnection;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- public stream row keeps undefined for absent drop
  readonly drop: StreamDrop | undefined;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- public stream row keeps undefined for absent failure
  readonly failure: E | FeedFailure | undefined;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- public latest row value is undefined until live data arrives
  readonly value: A | undefined;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- public latest row last is undefined before first value lands
  readonly last: { readonly value: A; readonly at: number } | undefined;
};

/**
 * A stream operation's snapshot row: `"every"` or `"latest"`.
 */
export type StreamRow<A = unknown, E = never, K = Record<never, never>> =
  | EveryStreamRow<E, K>
  | LatestStreamRow<A, E, K>;

/**
 * Any row a snapshot shows: a write lane's, a read's, or a stream's.
 */
export type AnyRow = Row | ReadRow | StreamRow;

/**
 * Whether a row is a write lane's: neither a tagged read row nor a stream row.
 */
// RETURN_TYPE: a type guard, which inference does not write.
export const isWriteRow = <T extends AnyRow>(row: T): row is Exclude<T, ReadRow | StreamRow> =>
  !Predicate.hasProperty(row, "_tag") && !Predicate.hasProperty(row, "kind");

/**
 * Whether a row is a stream's row (`EveryStreamRow` or `LatestStreamRow`).
 */
// RETURN_TYPE: a type guard, which inference does not write.
export const isStreamRow = (row: AnyRow): row is StreamRow => Predicate.hasProperty(row, "kind");

type Simplify<T> = { readonly [K in keyof T]: T[K] };

type AttemptField<I, K> = {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- absent when the lane has no head
  readonly attempt?: Attempt<I, K>;
};

type ProgressField<P> = [P] extends [never]
  ? Record<never, never>
  : {
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- absent until commit reports progress
      readonly progress?: P;
    };

/**
 * A typed write lane's row as `O.x.get` or `snapshot.operations.<name>` exposes it: `cancel`
 * carries `pending`, `retryCount`, and `attempt?`; other policies add `uncertain` and `waiting`;
 * `serialize` adds `outstanding`; transactions with a `progress` Schema carry `progress?`.
 */
export type WriteRow<
  I = Values,
  K = Values,
  P = never,
  C extends Concurrency = Concurrency,
> = Simplify<
  (C extends "cancel"
    ? { readonly pending: boolean; readonly retryCount: number }
    : "serialize" extends C
      ? C extends "serialize"
        ? {
            readonly pending: boolean;
            readonly uncertain: boolean;
            readonly waiting: boolean;
            readonly retryCount: number;
            readonly outstanding: number;
          }
        : {
            readonly pending: boolean;
            readonly uncertain: boolean;
            readonly waiting: boolean;
            readonly retryCount: number;
          }
      : {
          readonly pending: boolean;
          readonly uncertain: boolean;
          readonly waiting: boolean;
          readonly retryCount: number;
        }) &
    AttemptField<I, K> &
    ProgressField<P>
>;

/**
 * A write lane's row as erased operations maps carry it: whether a send is pending, whether
 * an unknown holds it, whether commits wait behind it, its re-sends, optional queued count,
 * addressable Attempt, and the last progress its commit reported.
 */
export type Row =
  | {
      readonly pending: boolean;
      readonly retryCount: number;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- absent when the lane has no head
      readonly attempt?: Attempt;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public row: `progress` is absent until the commit reports one
      readonly progress?: Progress;
    }
  | {
      readonly pending: boolean;
      readonly uncertain: boolean;
      readonly waiting: boolean;
      readonly retryCount: number;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- `outstanding` is present only for serialize lanes
      readonly outstanding?: number;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- absent when the lane has no head
      readonly attempt?: Attempt;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public row: `progress` is absent until the commit reports one
      readonly progress?: Progress;
    };

/**
 * A commit's reported progress, as a row shows it.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a progress value has the type its contract's progress Schema decodes.
export type Progress = unknown;

type WriteMeta = Pick<
  Extract<Operation, { readonly _tag: "Write" }>,
  "name" | "keyFields" | "concurrency"
>;

/**
 * The row a lane publishes.
 */
// RETURN_TYPE: the row is the public O.x.get shape.
export const rowOf = (lane: Lane, operation: Option.Option<WriteMeta> = Option.none()): Row => {
  const progress = Option.match(lane.head.progress, {
    onNone: () => ({}),
    onSome: (value) => ({ progress: value }),
  });

  const attempt = Option.match(operation, {
    onNone: () => ({}),
    onSome: (op) => ({
      attempt: {
        id: lane.head.id,
        operation: op.name,
        key: Struct.pick(lane.head.input, op.keyFields),
        input: lane.head.input,
        retryCount: lane.head.retryCount,
        mayHaveApplied: sentBefore(lane.head),
      } satisfies Attempt,
    }),
  });

  const concurrency = Option.map(operation, (op) => op.concurrency);

  if (Option.contains(concurrency, "cancel"))
    return {
      pending: !Phase.$is("Held")(lane.head.phase),
      retryCount: lane.head.retryCount,
      ...attempt,
      ...progress,
    };

  const base = {
    pending: !Phase.$is("Held")(lane.head.phase),
    uncertain: Phase.$is("Held")(lane.head.phase),
    waiting: lane.queue.length > 0,
    retryCount: lane.head.retryCount,
    ...attempt,
    ...progress,
  };

  return Option.contains(concurrency, "serialize")
    ? { ...base, outstanding: lane.queue.length }
    : base;
};

/**
 * The row shown on `snapshot.operations.<op>` for an unkeyed write operation whose lane is idle.
 */
// RETURN_TYPE: matches the erased Row map contract for an idle unkeyed write.
export const idleWriteRow = (operation: Pick<WriteMeta, "concurrency">): Row => {
  if (operation.concurrency === "cancel") return { pending: false, retryCount: 0 };

  const base = {
    pending: false,
    uncertain: false,
    waiting: false,
    retryCount: 0,
  };

  return operation.concurrency === "serialize" ? { ...base, outstanding: 0 } : base;
};
