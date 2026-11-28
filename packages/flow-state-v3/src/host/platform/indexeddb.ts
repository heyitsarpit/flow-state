import {
  Data,
  Deferred,
  Effect,
  Layer,
  MutableRef,
  Option,
  Predicate,
  Result,
  Schema,
} from "effect";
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
  readonly abort: () => void;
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

/**
 * The order a build answers its calls in: each answer is given only once every call the build
 * issued before it has its answer, though IndexedDB may complete them out of order.
 */
export const answerInOrder = () => {
  const waiting: Array<{ given: Option.Option<() => void> }> = [];

  // A place in line for a call issued now, whose answer is not yet given.
  const enter = () => {
    const slot = { given: Option.none<() => void>() };

    waiting.push(slot);

    return slot;
  };

  const flush = () => {
    let head = waiting[0];

    while (head !== undefined && Option.isSome(head.given)) {
      waiting.shift();
      head.given.value();
      head = waiting[0];
    }
  };

  return {
    // A call issued now: `start` makes it and gives its answer once, by `answer`.
    issue: <A>(start: (answer: (effect: Effect.Effect<A, StorageFailure>) => void) => void) =>
      Effect.callback<A, StorageFailure>((resume) => {
        const slot = enter();

        start((effect) => {
          if (Option.isSome(slot.given)) return;
          slot.given = Option.some(() => resume(effect));
          flush();
        });

        // An interrupted caller leaves its place: the answer still comes, in its turn.
        return Effect.void;
      }),
  };
};

type Answers = ReturnType<typeof answerInOrder>;

// A call refused at once, answered in its turn.
const refused = (answers: Answers, reason: StorageFailure["reason"]) =>
  answers.issue<never>((answer) => answer(Effect.fail(new StorageFailure({ reason }))));

// Runs one readwrite transaction with strict durability and answers once IndexedDB does: landed
// only when it completed and every request in it succeeded, since a page frozen into the bfcache
// can fail every request and still complete; that answer is `aborted`. `start` makes the first
// requests and may make more from a request's success, through `track` and inside `making`,
// before it commits. A throw while the requests are made aborts the transaction before the
// refusal, so no part of it lands; whatever IndexedDB throws, as a closing connection does, is a
// refusal by its name.
const transact = <A>(
  answers: Answers,
  db: Connection,
  start: (
    records: Records,
    tools: {
      readonly track: <R extends Heard<"success" | "error">>(request: R) => R;
      readonly making: (body: () => void) => () => void;
      readonly commit: () => void;
    },
  ) => () => Effect.Effect<A, StorageFailure>,
) =>
  answers.issue<A>((answer) => {
    const counts = { made: 0, succeeded: 0 };
    let failed = Option.none<StorageFailure>();

    const track = <R extends Heard<"success" | "error">>(request: R) => {
      counts.made += 1;
      request.addEventListener("success", () => void (counts.succeeded += 1));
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

    if (Result.isFailure(opened)) return answer(Effect.fail(opened.failure));
    const tx = opened.success;

    // The transaction's answer once its first requests are made; none can complete before then.
    const result = {
      // RETURN_TYPE: the transaction's own answer, which a die alone would type as never.
      value: (): Effect.Effect<A, StorageFailure> => Effect.die("unanswered"),
    };

    // The transaction's own answers are heard before any request is made or committed.
    tx.addEventListener("complete", () =>
      answer(
        Option.isNone(failed) && counts.succeeded === counts.made
          ? result.value()
          : Effect.fail(new StorageFailure({ reason: "aborted" })),
      ),
    );
    tx.addEventListener("abort", () =>
      answer(Effect.fail(Option.getOrElse(failed, () => refusedBy(tx.error)))),
    );

    // Aborted, so nothing made so far lands, then refused by what was thrown.
    const abandon = (error: StorageFailure) => {
      failed = Option.some(error);
      Result.try({ try: () => tx.abort(), catch: refusedBy });
      answer(Effect.fail(error));
    };

    const making = (body: () => void) => () => {
      const done = Result.try({ try: body, catch: refusedBy });

      if (Result.isFailure(done)) abandon(done.failure);
    };

    // A commit asked while the first requests are made waits until their answer is in place.
    const asked = { starting: true, commit: false };

    const committed = making(() => tx.commit());

    const commit = () => {
      if (asked.starting) asked.commit = true;
      else committed();
    };

    const started = Result.try({
      try: () => start(tx.objectStore(RECORDS), { track, making, commit }),
      catch: refusedBy,
    });

    if (Result.isFailure(started)) return abandon(started.failure);
    result.value = started.success;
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
 * once a later build than the claim `claim` loaded; answered in its turn of `answers`.
 */
export const writeBatch = (
  answers: Answers,
  db: Connection,
  place: Place,
  claim: number,
  batch: ReadonlyArray<StoreWrite>,
) =>
  transact(answers, db, (records, { track, commit }) => {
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
export const clearAll = (answers: Answers, db: Connection, place: Place, claim: number) =>
  transact(answers, db, (records, { track, commit }) => {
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
export const loadAll = (answers: Answers, db: Connection, place: Place) =>
  transact(answers, db, (records, { track, making, commit }) => {
    const claim = { taken: 0 };

    const read = {
      keys: Option.none<Request<ReadonlyArray<IDBValidKey>>>(),
      // FLOW_STATE_ALLOW_UNKNOWN: stored values are decoded by the Loaded Schema before use.
      values: Option.none<Request<ReadonlyArray<unknown>>>(),
    };

    const count = track(records.get(counterOf(place)));

    count.addEventListener(
      "success",
      making(() => {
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
      }),
    );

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

/**
 * The parts of an open IndexedDB database the adapter uses beside its transactions.
 */
type Database = Connection & Pick<IDBDatabase, "close" | "onversionchange" | "onclose">;

// One build's connection (Host S18): unopened until its load, opening while the open waits
// (blocked, perhaps, by another connection), open with the claim its load took, unavailable when
// the open failed, and closed for good.
type Link = Data.TaggedEnum<{
  Unopened: {};
  Opening: { opened: Deferred.Deferred<Database, StorageFailure> };
  Open: { db: Database; claim: Option.Option<number> };
  Unavailable: {};
  Closed: {};
}>;

const Link = Data.taggedEnum<Link>();

// Whether the build's connection is still `db`, open.
const connectedTo = (link: MutableRef.MutableRef<Link>, db: Database) =>
  Link.$match(MutableRef.get(link), {
    Unopened: () => false,
    Opening: () => false,
    Open: (open) => open.db === db,
    Unavailable: () => false,
    Closed: () => false,
  });

// Opens the database, creating its one object store on first use, and moves the build's link by
// the open's answer: open, or unavailable; an open answered after the build closed is closed at
// once. A `blocked` open gives no answer: the boot reports the silence and waits. A connection
// another open wants to upgrade or delete, or that the browser closes, is closed for good.
const startOpen = (
  name: string,
  link: MutableRef.MutableRef<Link>,
  opened: Deferred.Deferred<Database, StorageFailure>,
) => {
  const unavailable = () => {
    if (Link.$is("Opening")(MutableRef.get(link))) MutableRef.set(link, Link.Unavailable());
    Deferred.doneUnsafe(opened, Effect.fail(new StorageFailure({ reason: "failed" })));
  };

  if (!Predicate.hasProperty(globalThis, "indexedDB")) return unavailable();

  const started = Result.try({ try: () => globalThis.indexedDB.open(name, 1), catch: refusedBy });

  if (Result.isFailure(started)) return unavailable();

  const opening = started.success;
  opening.onupgradeneeded = () => void opening.result.createObjectStore(RECORDS);
  opening.onerror = unavailable;
  opening.onsuccess = () => {
    const db: Database = opening.result;

    if (!Link.$is("Opening")(MutableRef.get(link))) return db.close();

    const closed = () => {
      if (connectedTo(link, db)) MutableRef.set(link, Link.Closed());
    };

    db.onversionchange = () => {
      closed();
      db.close();
    };

    db.onclose = closed;
    MutableRef.set(link, Link.Open({ db, claim: Option.none() }));
    Deferred.doneUnsafe(opened, Effect.succeed(db));
  };
};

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
 *   app and scope keeps its records apart in it, so two apps given one `database` never see each
 *   other's records.
 * - The connection opens at the build's load, inside the boot's load, so an open another
 *   connection blocks is reported at `storageSilent` like any slow load, and a disposal during it
 *   ends. An open that cannot complete refuses the load, so the Runtime runs without persistence
 *   and reports StorageFailure. The connection closes when the Runtime releases its services, or
 *   when another connection asks to upgrade or delete the database; a closed connection refuses
 *   every later call `closed`.
 * - A load claims the scope in one readwrite transaction: it reads the claim count, marks the next
 *   claim, and reads every record. Every earlier build's later write and clear then fail with the
 *   mark's ConstraintError, refused `fenced`.
 * - Each batch, and a clear, is one readwrite transaction with strict durability, committed at
 *   once and reading nothing, so a frozen page's batch never waits on the page; it lands only if
 *   every write in it succeeded, and one that completed with a failed request is refused
 *   `aborted`. A clear deletes the scope's records in one range.
 * - Calls are answered in the order they were made.
 *
 * **Gotchas**
 *
 * - Safari can lose the last batch when a page closes or enters the back-forward cache; the
 *   capture interval bounds what is lost.
 * - A release that changes `database` boots empty and leaves the old database unread.
 *
 * @example
 * ```ts
 * import { layerIndexedDb } from "flow-state/persistence"
 *
 * const services = layerIndexedDb({ database: "shop" })
 * ```
 */
export const layerIndexedDb = (
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts -- the Plan's public option: an omitted database is named after the app
  options: { readonly database?: string } = {},
) =>
  Layer.effect(
    Store,
    Effect.gen(function* () {
      const place = yield* StoreScope;
      const name = options.database ?? `flow-state/${place.app}`;
      const answers = answerInOrder();
      const link = MutableRef.make<Link>(Link.Unopened());

      // The Runtime releasing its services closes the connection: an open still waiting is
      // closed once it answers.
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          Link.$match(MutableRef.get(link), {
            Unopened: () => undefined,
            Opening: ({ opened }) =>
              void Deferred.doneUnsafe(
                opened,
                Effect.fail(new StorageFailure({ reason: "closed" })),
              ),
            Open: ({ db }) => db.close(),
            Unavailable: () => undefined,
            Closed: () => undefined,
          });
          MutableRef.set(link, Link.Closed());
        }),
      );

      const load: Effect.Effect<ReadonlyMap<string, string>, StorageFailure> = Effect.suspend(() =>
        Link.$match(MutableRef.get(link), {
          Unopened: () => {
            const opened = Deferred.makeUnsafe<Database, StorageFailure>();

            MutableRef.set(link, Link.Opening({ opened }));
            startOpen(name, link, opened);

            return Effect.andThen(Deferred.await(opened), load);
          },
          Opening: ({ opened }) => Effect.andThen(Deferred.await(opened), load),
          Open: ({ db }) =>
            Effect.map(loadAll(answers, db, place), (loaded) => {
              if (connectedTo(link, db))
                MutableRef.set(link, Link.Open({ db, claim: Option.some(loaded.claim) }));

              return loaded.records;
            }),
          Unavailable: () => refused(answers, "failed"),
          Closed: () => refused(answers, "closed"),
        }),
      );

      // A write or clear runs only on a connection whose load claimed the scope.
      const claimed = (
        use: (db: Connection, claim: number) => Effect.Effect<void, StorageFailure>,
      ) =>
        Effect.suspend(() =>
          Link.$match(MutableRef.get(link), {
            Unopened: () => refused(answers, "fenced"),
            Opening: () => refused(answers, "fenced"),
            Open: ({ db, claim }) =>
              Option.match(claim, {
                onNone: () => refused(answers, "fenced"),
                onSome: (c) => use(db, c),
              }),
            Unavailable: () => refused(answers, "failed"),
            Closed: () => refused(answers, "closed"),
          }),
        );

      return Store.of({
        load,
        write: (batch) => claimed((db, claim) => writeBatch(answers, db, place, claim, batch)),
        clear: claimed((db, claim) => clearAll(answers, db, place, claim)),
      });
    }),
  );
