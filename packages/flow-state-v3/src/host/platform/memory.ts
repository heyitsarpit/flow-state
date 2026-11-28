import { Effect, Layer, Option, Ref, Result } from "effect";
import type { StorageReason } from "../../core/catalog.ts";
import { Store, StorageFailure, StoreScope, type StoreWrite } from "../store.ts";

/**
 * One connection to a scope: the claim its load took, none before it loads, and whether it is
 * still open.
 */
export type Connection = { readonly claimed: Option.Option<number>; readonly open: boolean };

/**
 * A scope's records with their claim, the number of the last load or clear, and each connection,
 * by its name: what `save` copies.
 */
export type ScopeSaved = {
  readonly records: ReadonlyMap<string, string>;
  readonly claim: number;
  readonly connections: ReadonlyMap<string, Connection>;
};

/**
 * A scope with no records, claim or connection.
 */
export const emptyScope: ScopeSaved = { records: new Map(), claim: 0, connections: new Map() };

/**
 * One scope of a store in memory: its records, its claim and its connections, each named by its
 * opener. A load claims the scope for its connection; a connection's write and clear are refused
 * `fenced` once a later load or a clear moved the claim on, and `closed` once it closed.
 */
export const makeScope = (from: ScopeSaved = emptyScope) => {
  const records = new Map(from.records);
  const connections = new Map(from.connections);
  let claim = from.claim;

  const connection = (name: string) =>
    connections.get(name) ?? { claimed: Option.none<number>(), open: true };

  // Why a connection may not write or clear now: closed for good, or fenced by a later claim.
  const refusal = (name: string) => {
    const { claimed, open } = connection(name);

    if (!open) return Option.some<StorageReason>("closed");

    return Option.exists(claimed, (c) => c === claim)
      ? Option.none<StorageReason>()
      : Option.some<StorageReason>("fenced");
  };

  const close = (name: string) => {
    connections.set(name, { ...connection(name), open: false });
  };

  return {
    records: () => new Map(records),
    get: (key: string) => Option.fromUndefinedOr(records.get(key)),
    put: (key: string, text: string) => void records.set(key, text),
    remove: (key: string) => void records.delete(key),
    refusal,
    // Claims the scope for a connection and reads it; a closed connection is refused.
    // RETURN_TYPE: the records or the refusal, which each branch alone would type apart.
    claim: (name: string): Result.Result<ReadonlyMap<string, string>, StorageReason> => {
      if (!connection(name).open) return Result.fail("closed");
      claim += 1;
      connections.set(name, { claimed: Option.some(claim), open: true });

      return Result.succeed(new Map(records));
    },
    apply: (writes: ReadonlyArray<StoreWrite>) => {
      for (const w of writes)
        Option.match(w.value, {
          onNone: () => records.delete(w.key),
          onSome: (text) => records.set(w.key, text),
        });
    },
    // Every record removed at once; the claim moves on, so the clearing connection's own later
    // writes are fenced.
    clear: () => {
      records.clear();
      claim += 1;
    },
    close,
    closeAll: () => {
      for (const name of connections.keys()) close(name);
    },
    // RETURN_TYPE: the exported ScopeSaved contract a fork starts from.
    save: (): ScopeSaved => ({
      records: new Map(records),
      claim,
      connections: new Map(connections),
    }),
  };
};

/**
 * A store in this process's memory, as a `Store` Layer.
 *
 * **When to use**
 *
 * In the services of a persisted setup where no durable store exists or is wanted: a server
 * render, a script, a test of your own.
 *
 * **Details**
 *
 * - Each call is one store: every build of that Layer value loads what earlier builds landed, as a
 *   durable store's would, and a second call is another, empty store.
 * - Each app and scope keeps its own records and claim; a load claims the scope, so an earlier
 *   build's later writes are refused `fenced`, and a build's connection closes with its scope.
 *
 * **Gotchas**
 *
 * - Nothing outlives the process: a reload boots empty.
 *
 * @example
 * ```ts
 * import { layerMemory } from "flow-state/persistence"
 *
 * const services = layerMemory()
 * ```
 */
export const layerMemory = () => {
  const scopes = new Map<string, ReturnType<typeof makeScope>>();
  const builds = Ref.makeUnsafe(0);

  return Layer.effect(
    Store,
    Effect.gen(function* () {
      const { app, scope } = yield* StoreScope;
      const key = `${app}\u0000${scope}`;
      const records = scopes.get(key) ?? makeScope();
      scopes.set(key, records);
      const name = String(yield* Ref.updateAndGet(builds, (n) => n + 1));

      yield* Effect.addFinalizer(() => Effect.sync(() => records.close(name)));

      const guarded = (act: () => void) =>
        Effect.suspend(() =>
          Option.match(records.refusal(name), {
            onSome: (reason) => Effect.fail(new StorageFailure({ reason })),
            onNone: () => Effect.sync(act),
          }),
        );

      return Store.of({
        load: Effect.suspend(() =>
          Result.match(records.claim(name), {
            onFailure: (reason) => Effect.fail(new StorageFailure({ reason })),
            onSuccess: Effect.succeed,
          }),
        ),
        write: (batch) => guarded(() => records.apply(batch)),
        clear: guarded(records.clear),
      });
    }),
  );
};
