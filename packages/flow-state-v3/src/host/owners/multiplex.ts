import {
  Cause,
  Duration,
  Effect,
  Option,
  Queue,
  RcRef,
  type Schema,
  type Scope as ScopeNs,
  Scope,
  Stream,
} from "effect";
import { type FeedSignal, type LiveOptions, PureFeed } from "../../feed.ts";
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
) => Effect.Effect<ErasedEffectValue, E, R | ScopeNs.Scope>;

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

// One connection of the hub: its key listeners, whether its first subscriber has come, and whether it is open.
type Connection<K> = {
  readonly addListeners: Set<(key: K) => void>;
  readonly removeListeners: Set<(key: K) => void>;
  fresh: boolean;
  open: boolean;
};

// RETURN_TYPE: preserves explicit generic signature over K, A, E, Pos, and Exclude<R, Scope.Scope>.
export const multiplexHub = <K = never, A = never, E = never, Pos = never, R = never>(
  config: MultiplexConfig<K, A, E, Pos, R>,
): Effect.Effect<MultiplexHub<K, A, E, Pos>, never, ScopeNs.Scope | Exclude<R, ScopeNs.Scope>> =>
  Effect.gen(function* () {
    const hubScope = yield* Effect.scope;
    const lingerMs = Math.max(0, config.linger ?? 0);
    const encodeKey = makeCanonicalKeyEncoder(config.key);

    const subscribers = new Map<string, KeyBucket<K, A, E, Pos>>();

    const failCauseSubscribers = (cause: Cause.Cause<E>) => {
      const queues = [...subscribers.values()].flatMap((b) => [...b.queues]);

      for (const q of queues) Queue.failCauseUnsafe(q, cause);
    };

    const offerTo = (keyText: string, item: A | FeedSignal<Pos>) => {
      const bucket = subscribers.get(keyText);

      if (bucket !== undefined) for (const q of bucket.queues) Queue.offerUnsafe(q, item);
    };

    // RETURN_TYPE: builds overloaded live signal emitter for one connection.
    function emitLive(conn: Connection<K>): MultiplexEmit<K, A, E, Pos>["live"] {
      function live(signalOpts: LiveOptions<Pos>): void;
      function live(signalOpts: LiveOptions<Pos>, key: K): void;
      // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- key is omitted when broadcasting live proof across all keys
      function live(signalOpts: LiveOptions<Pos>, key?: K) {
        if (!conn.open || failed.has(conn)) return;

        const sig = PureFeed.live(signalOpts);

        if (key !== undefined) offerTo(encodeKey(key), sig);
        else for (const keyText of subscribers.keys()) offerTo(keyText, sig);
      }

      return live;
    }

    const failed = new WeakSet<Connection<K>>();

    const failConnection = (conn: Connection<K>, ctrl: AbortController, cause: Cause.Cause<E>) => {
      if (!conn.open || failed.has(conn)) return;

      failed.add(conn);
      ctrl.abort();
      failCauseSubscribers(cause);
    };

    // The one connection all keys share: opened by the first subscriber, closed once the last
    // has gone for `linger`, and replaced when a subscriber finds it failed.
    const connection = yield* RcRef.make({
      acquire: Effect.gen(function* () {
        const scope = yield* Effect.scope;
        const ctrl = new AbortController();

        const conn: Connection<K> = {
          addListeners: new Set(),
          removeListeners: new Set(),
          fresh: true,
          open: true,
        };

        yield* Scope.addFinalizer(
          scope,
          Effect.sync(() => {
            conn.open = false;
            ctrl.abort();
          }),
        );

        yield* config
          .connect({
            activeKeys: () => [...subscribers.values()].map((b) => b.key),
            add: (listener) => void conn.addListeners.add(listener),
            remove: (listener) => void conn.removeListeners.add(listener),
            emit: {
              to: (key, item) => {
                if (conn.open && !failed.has(conn)) offerTo(encodeKey(key), item);
              },
              live: emitLive(conn),
              fail: (error) => failConnection(conn, ctrl, Cause.fail(error)),
            },
            signal: ctrl.signal,
          })
          .pipe(
            Scope.provide(scope),
            Effect.catchCause((cause) => Effect.sync(() => failConnection(conn, ctrl, cause))),
            Effect.forkIn(scope, { startImmediately: true }),
          );

        return conn;
      }),
      idleTimeToLive: lingerMs > 0 ? Duration.millis(lingerMs) : undefined,
    });

    yield* Scope.addFinalizer(
      hubScope,
      Effect.sync(() => {
        const queues = [...subscribers.values()].flatMap((b) => [...b.queues]);
        subscribers.clear();

        for (const q of queues) Queue.endUnsafe(q);
      }),
    );

    const registerSubscriber = (
      key: K,
      keyText: string,
      queue: Queue.Queue<A | FeedSignal<Pos>, E | Cause.Done>,
    ) => {
      const existing = subscribers.get(keyText);

      if (existing === undefined) subscribers.set(keyText, { key, queues: new Set([queue]) });
      else existing.queues.add(queue);

      return existing === undefined;
    };

    const unregisterSubscriber = (
      conn: Option.Option<Connection<K>>,
      keyText: string,
      queue: Queue.Queue<A | FeedSignal<Pos>, E | Cause.Done>,
    ) => {
      const bucket = subscribers.get(keyText);

      if (bucket === undefined) return;

      bucket.queues.delete(queue);

      if (bucket.queues.size > 0) return;
      subscribers.delete(keyText);

      const live = Option.filter(conn, (c) => c.open && !failed.has(c));

      if (Option.isSome(live))
        for (const listener of live.value.removeListeners) listener(bucket.key);
    };

    // A failed connection is dropped from the cache once, so its last release closes it at once
    // (no linger) and the next subscriber opens a fresh one.
    const replaced = new WeakSet<Connection<K>>();

    const replace = (conn: Connection<K>) =>
      Effect.suspend(() => {
        if (!failed.has(conn) || replaced.has(conn)) return Effect.void;
        replaced.add(conn);

        return RcRef.invalidate(connection);
      });

    const liveConnection = Effect.flatMap(RcRef.get(connection), (conn) =>
      failed.has(conn)
        ? Effect.andThen(replace(conn), RcRef.get(connection))
        : Effect.succeed(conn),
    );

    const hub: MultiplexHub<K, A, E, Pos> = {
      stream: (key) =>
        Stream.callback<A | FeedSignal<Pos>, E>((queue) =>
          Effect.gen(function* () {
            const keyText = encodeKey(key);
            const firstForKey = registerSubscriber(key, keyText, queue);
            const held = { conn: Option.none<Connection<K>>() };

            yield* Effect.addFinalizer(() =>
              Effect.sync(() => unregisterSubscriber(held.conn, keyText, queue)),
            );

            const conn = yield* liveConnection;
            held.conn = Option.some(conn);

            if (conn.fresh) conn.fresh = false;
            else if (firstForKey) for (const listener of conn.addListeners) listener(key);

            yield* Effect.addFinalizer(() => replace(conn));
          }),
        ),
    };

    return hub;
  });
