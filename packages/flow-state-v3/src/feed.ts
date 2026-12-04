import { Data, Predicate } from "effect";

/**
 * Non-enumerable brand symbol marking {@link FeedSignal} objects so user domain items never
 * collide with stream control signals.
 */
export const FeedSignalId: unique symbol = Symbol.for("flow-state/FeedSignal");

type FeedSignalBody<Pos = never> = Data.TaggedEnum<{
  Live: { proof?: string; head?: Pos; restartAt?: Pos };
  Ping: Record<never, never>;
  Down: { reason?: string };
}>;

interface FeedSignalType extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: FeedSignalBody<this["A"]>;
}

/**
 * Constructors and matchers for {@link FeedSignal}.
 */
export const FeedSignalTag = Data.taggedEnum<FeedSignalType>();

/**
 * Control signal emitted by a stream `subscribe` feed: live proof/head/restart cursor notification,
 * keepalive ping, or clean server-initiated shutdown.
 */
export type FeedSignal<Pos = never> = FeedSignalBody<Pos> & {
  readonly [FeedSignalId]?: true;
};

/**
 * Non-enumerable brand symbol marking {@link CatchUpResult} page objects returned by `Feed.more`,
 * `Feed.done`, and `Feed.gone`.
 */
export const CatchUpResultId: unique symbol = Symbol.for("flow-state/CatchUpResult");

type CatchUpResultBody<A, Pos = never> = Data.TaggedEnum<{
  More: { items: ReadonlyArray<A>; next: string; through?: Pos };
  Done: { items: ReadonlyArray<A>; proof?: string; through?: Pos };
  Gone: { reason: string; items?: ReadonlyArray<A>; through?: Pos };
}>;

interface CatchUpResultType extends Data.TaggedEnum.WithGenerics<2> {
  readonly taggedEnum: CatchUpResultBody<this["A"], this["B"]>;
}

const CatchUpTag = Data.taggedEnum<CatchUpResultType>();

/**
 * Shared catch-up page union carried by both root `CatchUpResult` and `Feed.CatchUpResult`.
 */
export type FeedCatchUpResult<A, Pos = never> = CatchUpResultBody<A, Pos> & {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- non-enumerable symbol marker present on Feed constructors
  readonly [CatchUpResultId]?: true;
};

/**
 * Page result returned by a positioned `"every"` stream's `catchUp` effect.
 */
export type CatchUpResult<A, Pos = never> = FeedCatchUpResult<A, Pos>;

// RETURN_TYPE: intersects CatchUpResultId symbol brand onto TaggedEnum body without cast.
const markCatchUp = <A, Pos>(value: CatchUpResultBody<A, Pos>): CatchUpResult<A, Pos> => {
  Object.defineProperty(value, CatchUpResultId, {
    value: true,
    enumerable: false,
    configurable: false,
    writable: false,
  });

  return value;
};

/**
 * Options passed to `Feed.live(...)`.
 */
export type LiveOptions<Pos = never> = {
  readonly proof?: string;
  readonly head?: Pos;
  readonly restartAt?: Pos;
};

// RETURN_TYPE: intersects FeedSignalId symbol brand onto TaggedEnum body without cast.
const markSignal = <Pos>(value: FeedSignalBody<Pos>): FeedSignal<Pos> => {
  Object.defineProperty(value, FeedSignalId, {
    value: true,
    enumerable: false,
    configurable: false,
    writable: false,
  });

  return value;
};

// FLOW_STATE_ALLOW_UNKNOWN: signal position type argument stays erased until handled by consumer.
type UnknownFeedSignal = FeedSignal<unknown>;

/**
 * Type guard checking whether a value pulled from a stream is a {@link FeedSignal}.
 */
// RETURN_TYPE: explicit type guard narrows unknown stream items to FeedSignal.
export const isFeedSignal = (
  // FLOW_STATE_ALLOW_UNKNOWN: item pulled from user Stream.
  value: unknown,
): value is UnknownFeedSignal => Predicate.isObject(value) && Object.hasOwn(value, FeedSignalId);

const PING_SIGNAL: FeedSignal = markSignal(FeedSignalTag.Ping());

type LiveDraft<Pos> = { proof?: string; head?: Pos; restartAt?: Pos };

type DoneDraft<A, Pos> = { items: ReadonlyArray<A>; proof?: string; through?: Pos };

type GoneDraft<A, Pos> = { reason: string; items?: ReadonlyArray<A>; through?: Pos };

function feedDown(): FeedSignal;
function feedDown(reason: string): FeedSignal;
// oxlint-disable-next-line lint-bomb/no-nullish-function-contracts lint-bomb/prefer-inferred-return-types -- implementation overload matches both public feedDown signatures
function feedDown(reason?: string): FeedSignal {
  return markSignal(reason === undefined ? FeedSignalTag.Down({}) : FeedSignalTag.Down({ reason }));
}

/**
 * Pure feed signal and catch-up page constructors.
 */
export const PureFeed = {
  /**
   * Emits a live connection signal (`proof`, `head`, or `restartAt`) from a `subscribe` stream.
   */
  live: <Pos = never>(options: LiveOptions<Pos> = {}) => {
    const body: LiveDraft<Pos> = {};

    if (options.proof !== undefined) body.proof = options.proof;

    if (options.head !== undefined) body.head = options.head;

    if (options.restartAt !== undefined) body.restartAt = options.restartAt;

    return markSignal(FeedSignalTag.Live<Pos>(body));
  },
  /**
   * Emits a heartbeat keepalive signal while in `Connecting` or `Live`/`Repairing`, resetting the
   * stream idle timer without proving cursor currency or altering `drop`.
   */
  ping: PING_SIGNAL,
  /**
   * Emits a clean server-initiated down signal inside a `subscribe` stream before ending.
   */
  down: feedDown,
  /**
   * Returns an intermediate `catchUp` page with another cursor token (`next`) and items.
   */
  more: <A = never, Pos = never>(result: {
    readonly items: ReadonlyArray<A>;
    readonly next: string;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- public optional cursor watermark accepts undefined
    readonly through?: Pos | undefined;
  }) =>
    markCatchUp(
      result.through === undefined
        ? CatchUpTag.More<A, Pos>({ items: result.items, next: result.next })
        : CatchUpTag.More<A, Pos>({
            items: result.items,
            next: result.next,
            through: result.through,
          }),
    ),
  /**
   * Returns the final `catchUp` page with final items, optional `proof`, and `through` position.
   */
  done: <A = never, Pos = never>(result: {
    readonly items: ReadonlyArray<A>;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- public optional proof accepts undefined
    readonly proof?: string | undefined;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- public optional cursor watermark accepts undefined
    readonly through?: Pos | undefined;
  }) => {
    const body: DoneDraft<A, Pos> = { items: result.items };

    if (result.proof !== undefined) body.proof = result.proof;

    if (result.through !== undefined) body.through = result.through;

    return markCatchUp(CatchUpTag.Done<A, Pos>(body));
  },
  /**
   * Signals that retained catch-up history before `through` is gone, emitting `missed.Lost` along
   * with any retained trailing `items`.
   */
  gone: <A = never, Pos = never>(result: {
    readonly reason: string;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- public optional trailing items accept undefined
    readonly items?: ReadonlyArray<A> | undefined;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- public optional cursor watermark accepts undefined
    readonly through?: Pos | undefined;
  }) => {
    const body: GoneDraft<A, Pos> = { reason: result.reason };

    if (result.items !== undefined) body.items = result.items;

    if (result.through !== undefined) body.through = result.through;

    return markCatchUp(CatchUpTag.Gone<A, Pos>(body));
  },
} as const;
