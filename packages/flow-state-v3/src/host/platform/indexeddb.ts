import { Effect, Layer, Option, Predicate, Ref, Result, Schema } from "effect";
import { Store, StorageFailure, StoreScope, type StoreWrite } from "../store.ts";

const RECORDS = "records";

// A request or transaction as the adapter hears it: its events, and its error once one fails.
type Heard<Kind extends string> = {
  readonly addEventListener: (type: Kind, listener: () => void) => void;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the DOM's own field: null until the request fails
  readonly error: DOMException | null;
};

/**
 * A request as the adapter reads it.
 */
type Request<A> = Heard<"success" | "error"> & { readonly result: A };

/**
 * The parts of an IndexedDB transaction the adapter uses.
 */
type Transaction = Heard<"complete" | "abort"> & {
  readonly objectStore: (name: string) => {
    readonly put: (value: string | number, key: IDBValidKey) => Request<IDBValidKey>;
    readonly add: (value: string | number, key: IDBValidKey) => Request<IDBValidKey>;
    readonly delete: (key: IDBValidKey | IDBKeyRange) => Request<undefined>;
    // FLOW_STATE_ALLOW_UNKNOWN: a stored value, decoded by the reader's Schema before use.
    readonly get: (key: IDBValidKey) => Request<unknown>;
    // FLOW_STATE_ALLOW_UNKNOWN: stored values are decoded by the Loaded Schema before use.
    readonly getAll: (query: IDBKeyRange) => Request<ReadonlyArray<unknown>>;
    readonly getAllKeys: (query: IDBKeyRange) => Request<ReadonlyArray<IDBValidKey>>;
  };
  readonly commit: () => void;
};

/**
 * The parts of an IndexedDB connection the adapter uses, so a test can stand in for one.
 */
export type Connection = {
  readonly transaction: (
    name: string,
    mode: IDBTransactionMode,
    options: { readonly durability: "strict" },
  ) => Transaction;
};

/**
 * Where one app's scope keeps its records: each record's key is `[app, scope, key]`.
 */
export type Place = { readonly app: string; readonly scope: string };

const reasons = new Map<string, StorageFailure["reason"]>([
  ["QuotaExceededError", "quota"],
  ["InvalidStateError", "closed"],
  ["AbortError", "aborted"],
  // Only the fence's own add can collide: a later build claimed the scope.
  ["ConstraintError", "fenced"],
]);

// Every reason is a refusal; the error's name decides the reason, kept as evidence.
// FLOW_STATE_ALLOW_UNKNOWN: whatever IndexedDB threw or failed with.
const refusedBy = (error: unknown) =>
  new StorageFailure({
    reason: error instanceof DOMException ? (reasons.get(error.name) ?? "failed") : "failed",
  });

const Loaded = Schema.Struct({
  keys: Schema.Array(Schema.Tuple([Schema.String, Schema.String, Schema.String])),
  values: Schema.Array(Schema.String),
});

const Count = Schema.UndefinedOr(Schema.Number);

type Records = ReturnType<Transaction["objectStore"]>;

// The scope's claim count, and the mark each claim leaves, both outside the records' range: an
// array sorts after every string, so `[app, scope, [..]]` is above every record key.
// RETURN_TYPE: an IndexedDB key, which the literal alone would type as a tuple.
const counterOf = (place: Place): IDBValidKey => [place.app, place.scope, ["claims"]];

// RETURN_TYPE: an IndexedDB key, which the literal alone would type as a tuple.
const claimOf = (place: Place, claim: number): IDBValidKey => [
  place.app,
  place.scope,
  ["claim", claim],
];

// Every record of a scope: arrays sort after strings, so `[app, scope, []]` is above each key.
const rangeOf = (place: Place) =>
  IDBKeyRange.bound([place.app, place.scope], [place.app, place.scope, []]);

// Runs one readwrite transaction with strict durability and answers once IndexedDB does: landed
// only when it completed and every request in it succeeded, since a page frozen into the bfcache
// can fail every request and still complete. `start` makes the first requests and may make more
// from a request's success, through `track`, before it commits; whatever IndexedDB throws, as a
// closing connection does, is a refusal.
const transact = <A>(
  db: Connection,
  start: (
    records: Records,
    track: <R extends Heard<"success" | "error">>(request: R) => R,
    commit: () => void,
  ) => () => Effect.Effect<A, StorageFailure>,
) =>
  Effect.callback<A, StorageFailure>((resume) => {
    let made = 0;
    let succeeded = 0;
    let failed = Option.none<StorageFailure>();

    const track = <R extends Heard<"success" | "error">>(request: R) => {
      made += 1;
      request.addEventListener("success", () => void (succeeded += 1));
      request.addEventListener(
        "error",
        () => void (failed = Option.orElse(failed, () => Option.some(refusedBy(request.error)))),
      );

      return request;
    };

    const opened = Result.try({
      try: () => db.transaction(RECORDS, "readwrite", { durability: "strict" }),
      catch: refusedBy,
    });

    if (Result.isFailure(opened)) return resume(Effect.fail(opened.failure));
    const tx = opened.success;

    // The transaction's answer once its first requests are made; none can complete before then.
    const answer = {
      // RETURN_TYPE: the transaction's own answer, which a die alone would type as never.
      value: (): Effect.Effect<A, StorageFailure> => Effect.die("unanswered"),
    };

    // The transaction's own answers are heard before any request is made or committed.
    tx.addEventListener("complete", () =>
      resume(
        Option.match(failed, {
          onSome: Effect.fail,
          onNone: () =>
            succeeded === made
              ? answer.value()
              : Effect.fail(new StorageFailure({ reason: "aborted" })),
        }),
      ),
    );
    tx.addEventListener("abort", () =>
      resume(Effect.fail(Option.getOrElse(failed, () => refusedBy(tx.error)))),
    );

    const committed = () => {
      const done = Result.try({ try: () => tx.commit(), catch: refusedBy });

      if (Result.isFailure(done)) resume(Effect.fail(done.failure));
    };

    // A commit asked while the first requests are made waits until their answer is in place.
    const asked = { starting: true, commit: false };

    const commit = () => {
      if (asked.starting) asked.commit = true;
      else committed();
    };

    const started = Result.try({
      try: () => start(tx.objectStore(RECORDS), track, commit),
      catch: refusedBy,
    });

    if (Result.isFailure(started)) return resume(Effect.fail(started.failure));
    answer.value = started.success;
    asked.starting = false;

    if (asked.commit) committed();
  });

// The fence a connection's claim leaves: adding the next claim's mark fails with ConstraintError,
// which aborts the whole transaction, once a later build claimed; otherwise the mark is removed in
// the same transaction. No request reads, so a transaction committed at once still fences on a
// frozen page.
const fenced = (
  records: Records,
  place: Place,
  claim: number,
  track: <R extends Heard<"success" | "error">>(request: R) => R,
) => {
  track(records.add(claim + 1, claimOf(place, claim + 1)));
  track(records.delete(claimOf(place, claim + 1)));
};

/**
 * Writes one batch of a scope's records in one transaction committed at once, refused `fenced`
 * once a later build than the claim `claim` loaded.
 */
export const writeBatch = (
  db: Connection,
  place: Place,
  claim: number,
  batch: ReadonlyArray<StoreWrite>,
) =>
  transact(db, (records, track, commit) => {
    fenced(records, place, claim, track);

    for (const w of batch)
      track(
        Option.match(w.value, {
          onNone: () => records.delete([place.app, place.scope, w.key]),
          onSome: (text) => records.put(text, [place.app, place.scope, w.key]),
        }),
      );
    commit();

    return () => Effect.void;
  });

/**
 * Removes every record of a scope in one transaction committed at once, reading none, and leaves
 * the next claim's mark, so the clearing build's own later writes are fenced.
 */
export const clearAll = (db: Connection, place: Place, claim: number) =>
  transact(db, (records, track, commit) => {
    fenced(records, place, claim, track);
    track(records.delete(rangeOf(place)));
    track(records.put(claim + 1, counterOf(place)));
    track(records.put(claim + 1, claimOf(place, claim + 1)));
    commit();

    return () => Effect.void;
  });

/**
 * Claims a scope and reads every record of it in one transaction: the claim count is read, the
 * next claim's mark written, which fences every earlier build, and the records read. Answers the
 * claim and the records.
 */
export const loadAll = (db: Connection, place: Place) =>
  transact(db, (records, track, commit) => {
    const claim = { taken: 0 };

    const read = {
      keys: Option.none<Request<ReadonlyArray<IDBValidKey>>>(),
      // FLOW_STATE_ALLOW_UNKNOWN: stored values are decoded by the Loaded Schema before use.
      values: Option.none<Request<ReadonlyArray<unknown>>>(),
    };

    const count = track(records.get(counterOf(place)));

    count.addEventListener("success", () => {
      claim.taken =
        Option.getOrElse(
          Option.flatMap(Schema.decodeUnknownOption(Count)(count.result), Option.fromUndefinedOr),
          () => 0,
        ) + 1;
      track(records.put(claim.taken, counterOf(place)));
      track(records.put(claim.taken, claimOf(place, claim.taken)));
      read.keys = Option.some(track(records.getAllKeys(rangeOf(place))));
      read.values = Option.some(track(records.getAll(rangeOf(place))));
      commit();
    });

    return () =>
      Schema.decodeUnknownEffect(Loaded)({
        keys: Option.getOrUndefined(Option.map(read.keys, (r) => r.result)),
        values: Option.getOrUndefined(Option.map(read.values, (r) => r.result)),
      }).pipe(
        Effect.filterOrFail(
          (loaded) => loaded.keys.length === loaded.values.length,
          () => new StorageFailure({ reason: "failed" }),
        ),
        Effect.mapError((error) =>
          error instanceof StorageFailure ? error : new StorageFailure({ reason: "failed" }),
        ),
        Effect.map((loaded) => ({
          claim: claim.taken,
          records: new Map(
            loaded.keys.flatMap(([, , key], n) =>
              Option.toArray(
                Option.map(
                  Option.fromUndefinedOr(loaded.values[n]),
                  (text) => [key, text] as const,
                ),
              ),
            ),
          ),
        })),
      );
  });

// Opens the database, creating its one object store on first use; a connection another open
// wants to upgrade or delete closes itself, so its later writes are refused, not stuck.
const open = (name: string) =>
  Effect.callback<IDBDatabase, StorageFailure>((resume) => {
    if (!Predicate.hasProperty(globalThis, "indexedDB"))
      return resume(Effect.fail(new StorageFailure({ reason: "failed" })));

    const started = Result.try({ try: () => globalThis.indexedDB.open(name, 1), catch: refusedBy });

    if (Result.isFailure(started)) return resume(Effect.fail(started.failure));

    const opening = started.success;
    opening.onupgradeneeded = () => void opening.result.createObjectStore(RECORDS);
    opening.onerror = () => resume(Effect.fail(refusedBy(opening.error)));
    opening.onsuccess = () => {
      const db = opening.result;
      db.onversionchange = () => db.close();
      resume(Effect.succeed(db));
    };
  });

/**
 * The scope's records in the page's IndexedDB, as a `Store` Layer.
 *
 * **When to use**
 *
 * In the services of a persisted setup that runs in a browser.
 *
 * **Details**
 *
 * - `database` defaults to `flow-state/<app id>`, so apps sharing an origin never collide; every
 *   scope of the app keeps its records apart in it.
 * - The connection opens when the Layer is built and closes when the Runtime releases its services.
 *   A page where IndexedDB cannot open still builds: its load is refused, so the Runtime runs
 *   without persistence and reports StorageFailure.
 * - A load claims the scope in one readwrite transaction: it reads the claim count, marks the next
 *   claim, and reads every record. Every earlier build's later write and clear then fail with the
 *   mark's ConstraintError, refused `fenced`.
 * - Each batch, and a clear, is one readwrite transaction with strict durability, committed at
 *   once and reading nothing, so a frozen page's batch never waits on the page; it lands only if
 *   every write in it succeeded. A clear deletes the scope's records in one range.
 *
 * **Gotchas**
 *
 * - Safari can lose the last batch when a page closes or enters the back-forward cache; the
 *   capture interval bounds what is lost.
 */
export const layerIndexedDb = (
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts -- the Plan's public option: an omitted database is named after the app
  options: { readonly database?: string } = {},
) =>
  Layer.effect(
    Store,
    Effect.gen(function* () {
      const place = yield* StoreScope;

      const connection = yield* Effect.result(
        Effect.acquireRelease(open(options.database ?? `flow-state/${place.app}`), (db) =>
          Effect.sync(() => db.close()),
        ),
      );

      // The claim this build's load took; none before it loads.
      const claimed = yield* Ref.make(Option.none<number>());

      const withConnection = <A>(use: (db: Connection) => Effect.Effect<A, StorageFailure>) =>
        Result.match(connection, { onFailure: Effect.fail, onSuccess: use });

      const claimedBy = <A>(
        use: (db: Connection, claim: number) => Effect.Effect<A, StorageFailure>,
      ) =>
        withConnection((db) =>
          Effect.flatMap(Ref.get(claimed), (current) =>
            Option.match(current, {
              onNone: () => Effect.fail(new StorageFailure({ reason: "fenced" })),
              onSome: (claim) => use(db, claim),
            }),
          ),
        );

      return Store.of({
        load: withConnection((db) =>
          Effect.flatMap(loadAll(db, place), (loaded) =>
            Effect.as(Ref.set(claimed, Option.some(loaded.claim)), loaded.records),
          ),
        ),
        write: (batch) => claimedBy((db, claim) => writeBatch(db, place, claim, batch)),
        clear: claimedBy((db, claim) => clearAll(db, place, claim)),
      });
    }),
  );
