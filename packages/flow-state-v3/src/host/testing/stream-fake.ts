import {
  Cause,
  type Context,
  Deferred,
  Effect,
  Exit,
  Layer,
  Option,
  Queue,
  Result,
  Schema,
  Stream,
} from "effect";
import type { StreamContract } from "../../contract-stream-types.ts";
import { type CatchUpResult, type LiveOptions, PureFeed } from "../../feed.ts";
import { encodeCanonical } from "../../core/codec.ts";
import type { Operation, Values } from "../../core/compiled.ts";
import { makeFreezer } from "../../core/frozen.ts";
import { pick } from "../../core/tx.ts";
import { flowError, invalid, raise } from "../../error.ts";
import { entry } from "../../entry.ts";
import type { StreamTestHooks } from "../streams.ts";
import type { FakeWorld } from "./fake.ts";
import { fakeFault, invalidCommand, StreamWord } from "./steps.ts";

// FLOW_STATE_ALLOW_UNKNOWN: erased stream item/signal/error payload attached to immutable StreamWord.
type StreamWordPayload =
  | { readonly kind: "emit"; readonly items: ReadonlyArray<unknown> }
  | { readonly kind: "live"; readonly signal: unknown }
  | { readonly kind: "down"; readonly reason: Option.Option<string> }
  | { readonly kind: "fail"; readonly error: unknown }
  | { readonly kind: "catchUpPage"; readonly page: unknown };

const wordPayloads = new WeakMap<StreamWord, StreamWordPayload>();

const withPayload = (word: StreamWord, payload: StreamWordPayload) => {
  wordPayloads.set(word, payload);

  return word;
};

type StreamPosValue<A, Pos extends string> = [Pos] extends [never]
  ? never
  : Pos extends keyof A
    ? A[Pos]
    : never;

type LiveBuilder<K, A, Pos extends string> = {
  (key: K): StreamWord;
  (key: K, options: LiveOptions<StreamPosValue<A, Pos>>): StreamWord;
};

type DownBuilder<K> = {
  (key: K): StreamWord;
  (key: K, reason: string): StreamWord;
};

type LayerBuilder<R> = [R] extends [never]
  ? () => Layer.Layer<never, never, FakeWorld>
  : <Id extends R, Shape>(service: Context.Service<Id, Shape>) => Layer.Layer<Id, never, FakeWorld>;

/**
 * Deterministic fake controller for one {@link StreamContract} in Stories.
 */
export type FakeStreamHandle<A, K, E, R, Pos extends string, HasCatchUp extends boolean> = {
  readonly layer: LayerBuilder<R>;
  readonly emit: (key: K, ...items: readonly [A, ...ReadonlyArray<A>]) => StreamWord;
  readonly live: LiveBuilder<K, A, Pos>;
  readonly ping: (key: K) => StreamWord;
  readonly down: DownBuilder<K>;
  readonly fail: (key: K, error: E | Error) => StreamWord;
  readonly close: (key: K) => StreamWord;
  readonly ignoreAbort: (key: K) => StreamWord;
  readonly catchUpPage: HasCatchUp extends true
    ? (key: K, page: CatchUpResult<A, StreamPosValue<A, Pos>>) => StreamWord
    : (key: K, page: CatchUpResult<A, StreamPosValue<A, Pos>>) => StreamWord;
};

const keyTextOfContract = <
  I,
  A,
  K,
  E,
  R,
  Del extends "every" | "latest",
  Pos extends string,
  C extends boolean,
>(
  contract: StreamContract<I, A, K, E, R, Del, Pos, C>,
  where: string,
  rawKey: K,
) => {
  const lifted = makeFreezer()(rawKey);
  const decoded = Schema.decodeUnknownResult(Schema.Record(Schema.String, Schema.Unknown))(lifted);

  if (Result.isFailure(decoded))
    return raise(
      flowError([invalid([contract.id, where, "key"], "WrongKind", { about: "input" })]),
    );

  const picked = pick(decoded.success, contract.key);

  if (contract.key.some((field) => picked[field] === undefined))
    return raise(
      flowError([invalid([contract.id, where, "key"], "MissingField", { about: "input" })]),
    );

  const canonical = encodeCanonical(picked);

  if (Result.isFailure(canonical))
    return raise(
      flowError([invalid([contract.id, where, "key"], "WrongKind", { about: "input" })]),
    );

  return canonical.success;
};

/**
 * Builds deterministic `Fake.stream(contract, config?)` controller and Story word constructors.
 */
// RETURN_TYPE: preserves explicit generic factory signature for `Fake.stream`.
export const makeFakeStream = (
  fakeWorldService: typeof FakeWorld,
): (<I, A, K, E, R, Del extends "every" | "latest", Pos extends string, HasCatchUp extends boolean>(
  contract: StreamContract<I, A, K, E, R, Del, Pos, HasCatchUp>,
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- optional config reserved for test fake overrides
  config?: Record<never, never>,
) => FakeStreamHandle<A, K, E, R, Pos, HasCatchUp>) =>
  entry(
    "Fake.stream",
    <I, A, K, E, R, Del extends "every" | "latest", Pos extends string, HasCatchUp extends boolean>(
      contract: StreamContract<I, A, K, E, R, Del, Pos, HasCatchUp>,
      _config: Record<never, never> = {},
    ) => {
      const keyOf = (where: string, rawKey: K) => keyTextOfContract(contract, where, rawKey);

      const makeDummyService = () =>
        new Proxy(
          {},
          {
            get: () => () => Stream.empty,
          },
        );

      function live(key: K): StreamWord;
      function live(key: K, options: LiveOptions<StreamPosValue<A, Pos>>): StreamWord;
      // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- public overloaded Fake.stream.live allows omitted LiveOptions
      // RETURN_TYPE: overloaded implementation narrows StreamWord return across callers.
      function live(key: K, options: LiveOptions<StreamPosValue<A, Pos>> = {}): StreamWord {
        const kt = keyOf("live", key);

        return withPayload(
          StreamWord.streamLive({ streamId: contract.id, keyText: kt, summary: kt }),
          { kind: "live", signal: PureFeed.live(options) },
        );
      }

      function down(key: K): StreamWord;
      function down(key: K, reason: string): StreamWord;
      // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- public overloaded Fake.stream.down allows omitted reason
      function down(key: K, reason?: string) {
        const kt = keyOf("down", key);

        return withPayload(
          StreamWord.streamDown({ streamId: contract.id, keyText: kt, summary: reason ?? "" }),
          { kind: "down", reason: Option.fromUndefinedOr(reason) },
        );
      }

      const layerDiscard = () =>
        Layer.effectDiscard(
          Effect.map(fakeWorldService, (w) => {
            w.registerStream(contract.id, contract.key);
          }),
        );

      const layerFor = <Id extends R, Shape>(service: Context.Key<Id, Shape>) =>
        Layer.effect(
          service,
          Effect.map(fakeWorldService, (w) => {
            w.registerStream(contract.id, contract.key);

            // SAFETY: StreamHooks intercepts pull/catchUp before any dummy service method runs.
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- opaque service proxy satisfies Shape under hooks
            return makeDummyService() as Shape;
          }),
        );

      // SAFETY: LayerBuilder<R> exposes layerDiscard when R=never and layerFor<R> otherwise.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion, lint-bomb/no-nullish-function-contracts -- conditional builder over R
      const layer = ((service?: Context.Key<R, unknown>) =>
        service === undefined ? layerDiscard() : layerFor(service)) as LayerBuilder<R>;

      return {
        layer,
        emit: entry("Fake.stream.emit", (key: K, ...items: readonly [A, ...ReadonlyArray<A>]) => {
          const kt = keyOf("emit", key);

          return withPayload(
            StreamWord.streamEmit({ streamId: contract.id, keyText: kt, summary: kt }),
            { kind: "emit", items },
          );
        }),
        live: entry("Fake.stream.live", live),
        ping: entry("Fake.stream.ping", (key: K) => {
          const kt = keyOf("ping", key);

          return StreamWord.streamPing({ streamId: contract.id, keyText: kt });
        }),
        down: entry("Fake.stream.down", down),
        fail: entry("Fake.stream.fail", (key: K, error: E | Error) => {
          const kt = keyOf("fail", key);

          return withPayload(
            StreamWord.streamFail({ streamId: contract.id, keyText: kt, summary: String(error) }),
            { kind: "fail", error },
          );
        }),
        close: entry("Fake.stream.close", (key: K) => {
          const kt = keyOf("close", key);

          return StreamWord.streamClose({ streamId: contract.id, keyText: kt });
        }),
        ignoreAbort: entry("Fake.stream.ignoreAbort", (key: K) => {
          const kt = keyOf("ignoreAbort", key);

          return StreamWord.streamIgnoreAbort({ streamId: contract.id, keyText: kt });
        }),
        catchUpPage: entry(
          "Fake.stream.catchUpPage",
          (key: K, page: CatchUpResult<A, StreamPosValue<A, Pos>>) => {
            const kt = keyOf("catchUpPage", key);

            return withPayload(
              StreamWord.streamCatchUpPage({ streamId: contract.id, keyText: kt, summary: kt }),
              { kind: "catchUpPage", page },
            );
          },
        ),
      };
    },
  );

type ActiveFakeStream = {
  // FLOW_STATE_ALLOW_UNKNOWN: heterogeneous queue receives fake items and FeedSignals.
  readonly queue: Queue.Queue<unknown, unknown>;
};

/**
 * Per-run fake stream state machine wired into `FakeWorld` and Story tabs via `StreamHooks`.
 */
export const makeStreamFakeWorld = (makeLost: () => unknown) => {
  const registered = new Map<string, ReadonlyArray<string>>();
  const activeCalls = new Map<string, Set<ActiveFakeStream>>();
  // Every session a placement has opened, live or not.
  const opened = new Set<string>();
  const armedHoldAbort = new Set<string>();
  const releasingGates = new Map<string, Array<Deferred.Deferred<void>>>();
  // FLOW_STATE_ALLOW_UNKNOWN: pending catchUp deferred waiters resolved by Fake.stream.catchUpPage.
  const pendingCatchUps = new Map<string, Array<Deferred.Deferred<unknown, unknown>>>();
  // FLOW_STATE_ALLOW_UNKNOWN: queued catchUp pages if supplied prior to RunCatchUp command.
  const queuedCatchUpPages = new Map<string, Array<unknown>>();
  let offline = false;

  const sessionKey = (streamId: string, keyText: string) => `${streamId}\u0000${keyText}`;

  const opSessionKey = (op: Extract<Operation, { readonly _tag: "Stream" }>, input: Values) => {
    const keyFields = registered.get(op.contract) ?? op.keyFields;
    const text = Result.getOrElse(encodeCanonical(pick(input, keyFields)), () => "{}");

    return sessionKey(op.contract, text);
  };

  const failPendingCatchUps = (sKey: string) => {
    const waiting = pendingCatchUps.get(sKey);

    if (waiting === undefined) return;

    pendingCatchUps.delete(sKey);

    for (const d of waiting) Deferred.doneUnsafe(d, Exit.fail(makeLost()));
  };

  const hooks: StreamTestHooks = {
    pull: (op, input) => {
      if (!registered.has(op.contract)) return Option.none();

      if (offline) return Option.some(Stream.fail(makeLost()));

      const sKey = opSessionKey(op, input);

      const stream = Stream.callback<unknown, unknown>((queue) =>
        Effect.gen(function* () {
          if (offline) {
            Queue.failCauseUnsafe(queue, Cause.fail(makeLost()));

            return;
          }

          const entry: ActiveFakeStream = { queue };
          const set = activeCalls.get(sKey) ?? new Set<ActiveFakeStream>();
          set.add(entry);
          activeCalls.set(sKey, set);
          opened.add(sKey);

          yield* Effect.addFinalizer(() =>
            Effect.gen(function* () {
              const current = activeCalls.get(sKey);

              if (current !== undefined) {
                current.delete(entry);

                if (current.size === 0) activeCalls.delete(sKey);
              }

              if (!armedHoldAbort.has(sKey)) return;

              armedHoldAbort.delete(sKey);
              const gate = Deferred.makeUnsafe<void>();
              const list = releasingGates.get(sKey) ?? [];
              list.push(gate);
              releasingGates.set(sKey, list);
              yield* Effect.uninterruptible(Deferred.await(gate));
            }),
          );
        }),
      );

      return Option.some(stream);
    },
    catchUp: (op, input) => {
      if (!registered.has(op.contract)) return Option.none();

      if (offline) return Option.some(Effect.fail(makeLost()));

      const sKey = opSessionKey(op, input);
      const queued = queuedCatchUpPages.get(sKey);

      if (queued !== undefined && queued.length > 0) {
        const page = queued.shift()!;

        if (queued.length === 0) queuedCatchUpPages.delete(sKey);

        return Option.some(Effect.succeed(page));
      }

      const d = Deferred.makeUnsafe<unknown, unknown>();
      const waiting = pendingCatchUps.get(sKey) ?? [];
      waiting.push(d);
      pendingCatchUps.set(sKey, waiting);

      return Option.some(
        Deferred.await(d).pipe(
          Effect.onInterrupt(() =>
            Effect.sync(() => {
              const list = pendingCatchUps.get(sKey);

              if (list === undefined) return;

              const idx = list.indexOf(d);

              if (idx >= 0) list.splice(idx, 1);

              if (list.length === 0) pendingCatchUps.delete(sKey);
            }),
          ),
        ),
      );
    },
  };

  // The open connections a word that pushes to a session acts on: none is a broken Story, a
  // session no placement opened UnplacedStream and one whose connections all ended NoConnection.
  const connectionsOf = (word: StreamWord, sKey: string) => {
    const active = activeCalls.get(sKey);

    if (active !== undefined && active.size > 0) return active;

    const named = `${word.streamId} ${word.keyText}`;

    return opened.has(sKey)
      ? invalidCommand("NoConnection", `stream ${named} has no open connection`)
      : fakeFault("UnplacedStream", `no placement opened stream ${named}`);
  };

  const applyWord = (word: StreamWord) => {
    const sKey = sessionKey(word.streamId, word.keyText);
    const payload = wordPayloads.get(word);

    StreamWord.$match(word, {
      streamEmit: () => {
        const active = connectionsOf(word, sKey);

        if (payload === undefined || payload.kind !== "emit") return;

        for (const call of active)
          for (const item of payload.items) Queue.offerUnsafe(call.queue, item);
      },
      streamLive: () => {
        const active = connectionsOf(word, sKey);

        if (payload === undefined || payload.kind !== "live") return;

        for (const call of active) Queue.offerUnsafe(call.queue, payload.signal);
      },
      streamPing: () => {
        const active = connectionsOf(word, sKey);

        for (const call of active) Queue.offerUnsafe(call.queue, PureFeed.ping);
      },
      streamDown: () => {
        const active = connectionsOf(word, sKey);

        const reason =
          payload !== undefined && payload.kind === "down" ? payload.reason : Option.none();

        const sig = Option.match(reason, {
          onNone: () => PureFeed.down(),
          onSome: (r) => PureFeed.down(r),
        });

        for (const call of active) Queue.offerUnsafe(call.queue, sig);
      },
      streamFail: () => {
        const active = connectionsOf(word, sKey);

        if (payload === undefined || payload.kind !== "fail") return;

        activeCalls.delete(sKey);

        for (const call of active) Queue.failCauseUnsafe(call.queue, Cause.fail(payload.error));
      },
      streamClose: () => {
        armedHoldAbort.delete(sKey);
        const gates = releasingGates.get(sKey);

        if (gates !== undefined) {
          releasingGates.delete(sKey);

          for (const gate of gates) Deferred.doneUnsafe(gate, Exit.void);
        }
      },
      streamCatchUpPage: () => {
        if (payload === undefined || payload.kind !== "catchUpPage") return;

        const waiting = pendingCatchUps.get(sKey);

        if (waiting !== undefined && waiting.length > 0) {
          const d = waiting.shift()!;

          if (waiting.length === 0) pendingCatchUps.delete(sKey);

          Deferred.doneUnsafe(d, Exit.succeed(payload.page));

          return;
        }

        const q = queuedCatchUpPages.get(sKey) ?? [];
        q.push(payload.page);
        queuedCatchUpPages.set(sKey, q);
      },
      streamIgnoreAbort: () => {
        armedHoldAbort.add(sKey);
      },
    });
  };

  return {
    registerStream: (contractId: string, keyFields: ReadonlyArray<string>) => {
      if (!registered.has(contractId)) registered.set(contractId, keyFields);
    },
    setOffline: (nextOffline: boolean) => {
      offline = nextOffline;

      if (!nextOffline) return;

      for (const [sKey, active] of Array.from(activeCalls)) {
        activeCalls.delete(sKey);

        for (const call of active) Queue.failCauseUnsafe(call.queue, Cause.fail(makeLost()));
      }

      for (const sKey of Array.from(pendingCatchUps.keys())) failPendingCatchUps(sKey);
    },
    word: applyWord,
    hooks,
  };
};
