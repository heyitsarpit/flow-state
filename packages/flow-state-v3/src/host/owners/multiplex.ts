import {
  Cause,
  Duration,
  Effect,
  Exit,
  Fiber,
  Option,
  Queue,
  type Schema,
  type Scope as ScopeNs,
  Scope,
  Stream,
} from "effect";
import { type FeedSignal, type LiveOptions, PureFeed } from "../../contract-streams.ts";
import { makeCanonicalKeyEncoder } from "../../contract-stream-schemas.ts";

// FLOW_STATE_ALLOW_UNKNOWN: erased value/error channel used where connect lifecycle return type is opaque.
type ErasedEffectValue = unknown;

/**
 * Shared multiplexed stream hub produced by `Feed.multiplex`.
 */
export type MultiplexHub<K, A, E = never, Pos = never> = {
  readonly stream: (key: K) => Stream.Stream<A | FeedSignal<Pos>, E>;
};

/**
 * Emit surface passed to a `Feed.multiplex` connection handler.
 */
export type MultiplexEmit<K, A, E = never, Pos = never> = {
  readonly to: (key: K, item: A) => void;
  readonly live: {
    (signal: LiveOptions<Pos>): void;
    (signal: LiveOptions<Pos>, key: K): void;
  };
  readonly fail: (error: E) => void;
};

/**
 * Context passed to a `Feed.multiplex` `connect` effect.
 */
export type MultiplexConnectContext<K, A, E = never, Pos = never> = {
  readonly activeKeys: () => ReadonlyArray<K>;
  readonly add: (listener: (key: K) => void) => void;
  readonly remove: (listener: (key: K) => void) => void;
  readonly emit: MultiplexEmit<K, A, E, Pos>;
  readonly signal: AbortSignal;
};

/**
 * Key schema accepted by `Feed.multiplex`.
 */
// FLOW_STATE_ALLOW_UNKNOWN: accepts any Schema.Codec encoding subscriber key K with zero service requirements.
export type MultiplexKeySchema<K> =
  // FLOW_STATE_ALLOW_UNKNOWN: encoded representation varies by Schema.Codec key declaration.
  | Schema.Codec<K, unknown>
  // FLOW_STATE_ALLOW_UNKNOWN: field-level Schema map keyed by subscriber fields.
  | { readonly [P in keyof K]: Schema.Codec<K[P], unknown> };

type MultiplexConnectFn<K, A, E, Pos, R> = (
  context: MultiplexConnectContext<K, A, E, Pos>,
) => Effect.Effect<ErasedEffectValue, ErasedEffectValue, R | ScopeNs.Scope>;

/**
 * Configuration passed to `Feed.multiplex`.
 */
export type MultiplexConfig<K, A, E = never, Pos = never, R = never> = {
  readonly key: MultiplexKeySchema<K>;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted linger defaults to 0 ms immediate teardown
  readonly linger?: number;
  readonly connect: MultiplexConnectFn<K, A, E, Pos, R>;
};

type KeyBucket<K, A, E, Pos> = {
  readonly key: K;
  readonly queues: Set<Queue.Queue<A | FeedSignal<Pos>, E | Cause.Done>>;
};

const providedConnect = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  // SAFETY: Effect Scope/environment is provided directly from the enclosing multiplex epoch Scope.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Scope requirements are fulfilled by epochScope
  effect as Effect.Effect<A, E, Exclude<R, ScopeNs.Scope>>;

type HubState = {
  epoch: number;
  lingerSeq: number;
  failedInEpoch: boolean;
  epochScope: Option.Option<Scope.Closeable>;
  epochAbort: Option.Option<AbortController>;
  lingerFiber: Option.Option<Fiber.Fiber<void>>;
};

/**
 * Builds a scoped multiplexed subscriber hub running inside `src/host/owners/`.
 */
// RETURN_TYPE: preserves explicit generic signature over K, A, E, Pos, and Exclude<R, Scope.Scope>.
export const multiplexHub = <K = never, A = never, E = never, Pos = never, R = never>(
  config: MultiplexConfig<K, A, E, Pos, R>,
): Effect.Effect<MultiplexHub<K, A, E, Pos>, never, ScopeNs.Scope | Exclude<R, ScopeNs.Scope>> =>
  Effect.gen(function* () {
    const hubScope = yield* Effect.scope;
    const hubContext = yield* Effect.context<Exclude<R, ScopeNs.Scope>>();
    const lingerMs = Math.max(0, config.linger ?? 0);
    const encodeKey = makeCanonicalKeyEncoder(config.key);

    const subscribers = new Map<string, KeyBucket<K, A, E, Pos>>();
    const addListeners = new Set<(key: K) => void>();
    const removeListeners = new Set<(key: K) => void>();

    const state: HubState = {
      epoch: 0,
      lingerSeq: 0,
      failedInEpoch: false,
      epochScope: Option.none(),
      epochAbort: Option.none(),
      lingerFiber: Option.none(),
    };

    const bumpLinger = () => {
      state.lingerSeq += 1;
      const fiber = state.lingerFiber;
      state.lingerFiber = Option.none();

      return fiber;
    };

    const cancelLinger = () =>
      Effect.suspend(() => {
        const fiber = bumpLinger();

        return Option.isSome(fiber) ? Fiber.interrupt(fiber.value) : Effect.void;
      });

    const resetEpochState = () => {
      state.epoch += 1;
      addListeners.clear();
      removeListeners.clear();
      const scopeToClose = state.epochScope;
      const abort = state.epochAbort;
      state.epochScope = Option.none();
      state.epochAbort = Option.none();

      return { scopeToClose, abort };
    };

    const closeEpoch = Effect.suspend(() => {
      const { scopeToClose, abort } = resetEpochState();

      if (Option.isSome(abort)) abort.value.abort();

      return Option.isSome(scopeToClose) ? Scope.close(scopeToClose.value, Exit.void) : Effect.void;
    });

    const failSubscribers = (error: E) => {
      const queues = [...subscribers.values()].flatMap((b) => [...b.queues]);

      for (const q of queues) Queue.failCauseUnsafe(q, Cause.fail(error));
    };

    const failCauseSubscribers = (cause: Cause.Cause<E>) => {
      const queues = [...subscribers.values()].flatMap((b) => [...b.queues]);

      for (const q of queues) Queue.failCauseUnsafe(q, cause);
    };

    yield* Scope.addFinalizer(
      hubScope,
      Effect.suspend(() =>
        Effect.gen(function* () {
          yield* cancelLinger();
          const queues = [...subscribers.values()].flatMap((b) => [...b.queues]);
          subscribers.clear();

          for (const q of queues) Queue.endUnsafe(q);
          yield* closeEpoch;
        }),
      ),
    );

    // RETURN_TYPE: builds overloaded live signal emitter for a hub epoch.
    function emitLive(myEpoch: number): MultiplexEmit<K, A, E, Pos>["live"] {
      function live(signalOpts: LiveOptions<Pos>): void;
      function live(signalOpts: LiveOptions<Pos>, key: K): void;
      // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- key is omitted when broadcasting live proof across all keys
      function live(signalOpts: LiveOptions<Pos>, key?: K) {
        if (myEpoch !== state.epoch) return;

        const sig = PureFeed.live(signalOpts);

        if (key !== undefined) {
          const bucket = subscribers.get(encodeKey(key));

          if (bucket === undefined) return;

          for (const q of bucket.queues) Queue.offerUnsafe(q, sig);

          return;
        }

        for (const bucket of subscribers.values())
          for (const q of bucket.queues) Queue.offerUnsafe(q, sig);
      }

      return live;
    }

    const markFailedInEpoch = () => {
      state.failedInEpoch = true;
      state.lingerSeq += 1;
      state.epoch += 1;
      addListeners.clear();
      removeListeners.clear();
    };

    // RETURN_TYPE: preserves explicit MultiplexEmit<K, A, E, Pos> parameter types on to/live/fail.
    const emitForEpoch = (myEpoch: number): MultiplexEmit<K, A, E, Pos> => ({
      to: (key, item) => {
        if (myEpoch !== state.epoch) return;

        const bucket = subscribers.get(encodeKey(key));

        if (bucket === undefined) return;

        for (const q of bucket.queues) Queue.offerUnsafe(q, item);
      },
      live: emitLive(myEpoch),
      fail: (error) => {
        if (myEpoch !== state.epoch) return;

        markFailedInEpoch();

        if (Option.isSome(state.epochAbort)) state.epochAbort.value.abort();

        failSubscribers(error);
      },
    });

    const openEpoch = () => {
      state.epoch += 1;
      const myEpoch = state.epoch;
      state.failedInEpoch = false;
      addListeners.clear();
      removeListeners.clear();

      const ctrl = new AbortController();
      const nextScope = Scope.forkUnsafe(hubScope, "parallel");
      state.epochScope = Option.some(nextScope);
      state.epochAbort = Option.some(ctrl);

      return { myEpoch, ctrl, nextScope };
    };

    const startEpoch = () =>
      Effect.suspend(() => {
        const { myEpoch, ctrl, nextScope } = openEpoch();

        const connectEffect = providedConnect(
          config.connect({
            activeKeys: () => [...subscribers.values()].map((b) => b.key),
            add: (listener) => {
              if (myEpoch === state.epoch) addListeners.add(listener);
            },
            remove: (listener) => {
              if (myEpoch === state.epoch) removeListeners.add(listener);
            },
            emit: emitForEpoch(myEpoch),
            signal: ctrl.signal,
          }),
        ).pipe(
          Scope.provide(nextScope),
          Effect.catchCause((cause) =>
            Effect.sync(() => {
              if (myEpoch !== state.epoch) return;

              markFailedInEpoch();
              // SAFETY: connect failures terminate subscriber queues directly via the Cause channel.
              // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- subscribers receive E on failure Cause
              failCauseSubscribers(cause as Cause.Cause<E>);
            }),
          ),
        );

        return Effect.forkIn(connectEffect, nextScope, { startImmediately: true }).pipe(
          Effect.provideContext(hubContext),
          Effect.asVoid,
        );
      });

    const reserveLingerSeq = () => {
      const seq = state.lingerSeq + 1;
      state.lingerSeq = seq;

      return seq;
    };

    const scheduleLingerClose = () =>
      Effect.suspend(() => {
        const myLinger = reserveLingerSeq();

        const timer = Effect.sleep(Duration.millis(lingerMs)).pipe(
          Effect.andThen(
            Effect.suspend(() =>
              myLinger === state.lingerSeq && subscribers.size === 0 ? closeEpoch : Effect.void,
            ),
          ),
          Effect.forkIn(hubScope),
          Effect.provideContext(hubContext),
        );

        return Effect.map(timer, (fiber) =>
          Effect.sync(() => {
            state.lingerFiber = Option.some(fiber);
          }),
        ).pipe(Effect.flatten);
      });

    const registerSubscriber = (
      key: K,
      keyText: string,
      queue: Queue.Queue<A | FeedSignal<Pos>, E | Cause.Done>,
    ) => {
      const existing = subscribers.get(keyText);
      const wasFirstForKey = existing === undefined;

      if (existing === undefined) subscribers.set(keyText, { key, queues: new Set([queue]) });
      else existing.queues.add(queue);

      return { wasFirstForKey };
    };

    const unregisterSubscriber = (
      keyText: string,
      queue: Queue.Queue<A | FeedSignal<Pos>, E | Cause.Done>,
    ) => {
      const bucket = subscribers.get(keyText);

      if (bucket === undefined) return { closedLast: false };

      bucket.queues.delete(queue);

      if (bucket.queues.size === 0) {
        subscribers.delete(keyText);

        if (!state.failedInEpoch) for (const listener of removeListeners) listener(bucket.key);
      }

      return { closedLast: subscribers.size === 0 };
    };

    const hub: MultiplexHub<K, A, E, Pos> = {
      stream: (key) =>
        Stream.callback<A | FeedSignal<Pos>, E>((queue) =>
          Effect.gen(function* () {
            const keyText = encodeKey(key);
            const { wasFirstForKey } = registerSubscriber(key, keyText, queue);

            yield* cancelLinger();

            const isStaleEpoch = state.failedInEpoch || Option.isNone(state.epochScope);

            if (state.failedInEpoch && Option.isSome(state.epochScope)) yield* closeEpoch;

            if (isStaleEpoch) yield* startEpoch();
            else if (wasFirstForKey) for (const listener of addListeners) listener(key);

            yield* Effect.addFinalizer(() =>
              Effect.gen(function* () {
                const { closedLast } = unregisterSubscriber(keyText, queue);

                if (!closedLast) return;

                if (state.failedInEpoch || lingerMs <= 0) yield* closeEpoch;
                else yield* scheduleLingerClose();
              }),
            );
          }),
        ),
    };

    return hub;
  });
