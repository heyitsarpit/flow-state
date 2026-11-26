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
 * Any row a snapshot shows: a write lane's or a read's.
 */
export type AnyRow = Row | ReadRow;

/**
 * Whether a row is a write lane's: a read's row is tagged, a write's is not.
 */
// RETURN_TYPE: a type guard, which inference does not write.
export const isWriteRow = (row: AnyRow): row is Row => !Predicate.hasProperty(row, "_tag");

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
