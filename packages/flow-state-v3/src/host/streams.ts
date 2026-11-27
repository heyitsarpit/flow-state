import { Deferred, Effect, Option, Pull, Stream } from "effect";
import {
  type CatchUpResult as PureCatchUpResult,
  type FeedSignal,
  isFeedSignal,
  PureFeed,
} from "../contract-streams.ts";
import type { Operation, Values } from "../core/compiled.ts";
import { RuntimeDefaults } from "../core/defaults.ts";
import { StreamBatchItem, type StreamTarget } from "../core/world.ts";
import {
  type MultiplexConfig,
  type MultiplexConnectContext,
  type MultiplexEmit,
  multiplexHub,
  type MultiplexHub,
} from "./owners/multiplex.ts";

export type { MultiplexConfig, MultiplexConnectContext, MultiplexEmit, MultiplexHub };

// oxlint-disable-next-line typescript/no-namespace -- provides Feed.Signal, Feed.CatchUpResult, and Feed.MultiplexHub type exports beside Feed values
export namespace Feed {
  /**
   * Lifecycle signal union emitted by a stream `subscribe` source.
   */
  export type Signal<Pos = never> = FeedSignal<Pos>;

  /**
   * Return union of a stream `catchUp` handler.
   */
  export type CatchUpResult<A, Pos = never> = PureCatchUpResult<A, Pos>;

  /**
   * Scoped hub handle returned by {@link Feed.multiplex}.
   */
  export type MultiplexHub<K, A, E = never, Pos = never> = {
    readonly stream: (key: K) => Stream.Stream<A | FeedSignal<Pos>, E>;
  };
}

/**
 * Signal constructors, catch-up helpers, `Feed.callback`, and scoped `Feed.multiplex` adapters
 * for Flow streams.
 */
export const Feed = {
  ...PureFeed,
  callback: Stream.callback,
  multiplex: multiplexHub,
};

const toSignalBatchItem = (
  // FLOW_STATE_ALLOW_UNKNOWN: signal position type argument erased when building core StreamBatchItem.
  sig: FeedSignal<unknown>,
) =>
  StreamBatchItem.Signal({
    kind: sig._tag,
    head: sig._tag === "Live" && sig.head !== undefined ? Option.some(sig.head) : Option.none(),
    restartAt:
      sig._tag === "Live" && sig.restartAt !== undefined
        ? Option.some(sig.restartAt)
        : Option.none(),
    proof: sig._tag === "Live" && sig.proof !== undefined ? Option.some(sig.proof) : Option.none(),
    reason:
      sig._tag === "Down" && sig.reason !== undefined ? Option.some(sig.reason) : Option.none(),
  });

const pushEveryData = (
  slices: Array<ReadonlyArray<StreamBatchItem>>,
  currentSlice: Array<StreamBatchItem>,
  // FLOW_STATE_ALLOW_UNKNOWN: opaque items buffered before converting to StreamBatchItem slices.
  dataRun: ReadonlyArray<unknown>,
  yieldLimit: number,
) => {
  let slice = currentSlice;

  for (const value of dataRun) {
    if (slice.length >= yieldLimit) {
      slices.push(slice);
      slice = [];
    }

    slice.push(StreamBatchItem.Data({ value }));
  }

  return slice;
};

/**
 * Segments one `Stream.toPull` chunk into bounded `Input.StreamBatch` slices, coalescing
 * contiguous data items for `"latest"` streams and honoring `FeedSignal` boundaries for `"every"`.
 */
// RETURN_TYPE: explicit readonly array array matches bounded StreamBatch partition contract.
export const splitPullChunk = (
  // FLOW_STATE_ALLOW_UNKNOWN: heterogeneous pulled stream chunk of data items and FeedSignals.
  chunk: ReadonlyArray<unknown>,
  delivers: "every" | "latest",
  yieldLimit = RuntimeDefaults.streamBatchYield,
): ReadonlyArray<ReadonlyArray<StreamBatchItem>> => {
  const slices: Array<ReadonlyArray<StreamBatchItem>> = [];
  let currentSlice: Array<StreamBatchItem> = [];
  // FLOW_STATE_ALLOW_UNKNOWN: contiguous data items accumulated between FeedSignals.
  let dataRun: Array<unknown> = [];

  const flushData = () => {
    if (dataRun.length === 0) return;

    if (delivers === "latest") {
      if (currentSlice.length >= yieldLimit) {
        slices.push(currentSlice);
        currentSlice = [];
      }

      currentSlice.push(StreamBatchItem.Data({ value: dataRun[dataRun.length - 1] }));
    } else currentSlice = pushEveryData(slices, currentSlice, dataRun, yieldLimit);

    dataRun = [];
  };

  for (const item of chunk) {
    if (!isFeedSignal(item)) {
      dataRun.push(item);
      continue;
    }

    flushData();

    if (currentSlice.length > 0) {
      slices.push(currentSlice);
      currentSlice = [];
    }

    currentSlice.push(toSignalBatchItem(item));

    if (item._tag === "Down") {
      slices.push(currentSlice);
      currentSlice = [];
    }
  }

  flushData();

  if (currentSlice.length > 0) slices.push(currentSlice);

  return slices;
};

/**
 * Effect executing one active `OpenStream` subscription via `Stream.toPull` with per-slice
 * `Deferred` demand backpressure until `AckStreamPull` resolves after `sliceEnd()` publication.
 */
export const streamPullEffect = (
  op: Extract<Operation, { readonly _tag: "Stream" }>,
  input: Values,
  // FLOW_STATE_ALLOW_UNKNOWN: decoded cursor position typed by the stream contract schema.
  from: Option.Option<unknown>,
  attempt: number,
  submitBatch: (items: ReadonlyArray<StreamBatchItem>, ack: Deferred.Deferred<void>) => void,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const pull = yield* Stream.toPull(
        op.subscribe.run(input, { from: Option.getOrUndefined(from), attempt }),
      );

      const stepPull = Pull.matchEffect(pull, {
        onDone: () => Effect.succeed(false),
        onFailure: (cause) => Effect.failCause(cause),
        onSuccess: (chunk) =>
          Effect.gen(function* () {
            const batches = splitPullChunk(chunk, op.delivers);

            for (const batch of batches) {
              const ack = Deferred.makeUnsafe<void>();
              submitBatch(batch, ack);
              yield* Deferred.await(ack);
            }

            return true;
          }),
      });

      while (yield* stepPull) {
        // continues pulling until stream ends, fails, or fiber is interrupted
      }
    }),
  );

/**
 * Effect executing one `RunCatchUp` page fetch against a stream operation's `catchUp` handler.
 */
export const streamCatchUpEffect = (
  op: Extract<Operation, { readonly _tag: "Stream" }>,
  input: Values,
  // FLOW_STATE_ALLOW_UNKNOWN: decoded cursor position typed by the stream contract schema.
  from: Option.Option<unknown>,
  next: Option.Option<string>,
) =>
  Effect.suspend(() => {
    if (Option.isNone(op.catchUp))
      return Effect.die(new Error(`stream ${op.contract} lacks catchUp`));

    return op.catchUp.value.run(input, {
      from: Option.getOrUndefined(from),
      next: Option.getOrUndefined(next),
    });
  });

/**
 * Callbacks bound to one active Entity Store `StoreListen` session.
 */
// FLOW_STATE_ALLOW_UNKNOWN: store listener callback receives validated batch items decoded in core.
export type StoreListenerCallbacks<A = unknown> = {
  readonly onBatch: (items: ReadonlyArray<A>) => void;
  readonly onGap: (reason: string) => void;
};

/**
 * Registry contract shared between `driver.ts` and `openStoreListen`.
 */
export type StoreListenHost = {
  readonly openStoreListen: (options: {
    readonly target: Extract<StreamTarget, { readonly _tag: "StoreListen" }>;
    // FLOW_STATE_ALLOW_UNKNOWN: validated StreamContract object inspected at driver boundary.
    readonly stream: unknown;
    readonly input: Values;
    readonly callbacks: StoreListenerCallbacks;
  }) => { readonly stop: () => Effect.Effect<void> };
};
