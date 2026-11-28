import { Option, Result, Struct } from "effect";
import { Life } from "./life.ts";
import type { Values } from "./compiled.ts";
import type { DomainRead, EntityMeta } from "./entity-meta.ts";
import { type EntryKey, entryKeyOf } from "./entry-view.ts";
import {
  EntityRecord,
  type EntityKey,
  type EntityStoreState,
  entityKeyOf,
} from "./entity-record.ts";
import { registryOf } from "./entity-view.ts";
import { Act } from "./evidence-of.ts";
import { type CallId, Command, type Head } from "./world.ts";
import type { Persistence } from "./persist.ts";
import type { Tx } from "./tx.ts";

// The identity a store's report names in place of an actor's.
export const STORE = "__store__";

// One record's confirmed change, for the repairs it may call for.
export type Delta = {
  readonly entity: string;
  readonly ek: EntityKey;
  readonly before: Option.Option<Values>;
  readonly after: Option.Option<Values>;
};

/**
 * How an answer reached the store: a read asked at a position, a write's success positioned at its
 * first send, or a pushed frame positioned at the step it lands. A repair's response, or a forced
 * ask's, repairs nothing more (`ResponseKindTable`); a read names the answer it belongs to, which
 * takes it as its own data.
 */
export type Source = {
  readonly position: number;
  readonly kind: "read" | "write" | "frame";
  readonly repair: boolean;
  readonly answer: Option.Option<EntryKey>;
};

/**
 * A record's version field as an answer carries it, or undefined for an entity with none.
 */
export const versionIn = (meta: EntityMeta, record: Values) =>
  Option.match(meta.version, { onNone: () => undefined, onSome: (v) => record[v] });

/**
 * What every table owner of the entity store reads on one step: the World's store, the domain
 * registry, the records' views, and the calls the store asks. Each table's owner writes its own
 * state through `set`; the store's calls are written here alone (`ask`, `take`).
 */
export const makeStoreContext = (tx: Tx, persistence: Persistence) => {
  const registry = () => registryOf(tx.machines);

  const state = () => tx.world().entityStore;

  const set = (next: Omit<EntityStoreState, "rev">) =>
    tx.setEntityStore({ ...next, rev: state().rev + 1 });

  const metaOf = (entity: string) => Option.fromUndefinedOr(registry().entities.get(entity));

  const stale = (meta: EntityMeta, keyText: string) =>
    tx.act(Act.Stale({ entity: meta.id, key: keyText }));

  // The answers whose data holds a record the predicate picks.
  const answersHolding = (picks: (ek: EntityKey, read: DomainRead, record: Values) => boolean) => {
    const keys: Array<EntryKey> = [];

    for (const [key, entry] of tx.world().entries) {
      const read = registry().reads.get(entry.contract);

      if (read === undefined || Option.isNone(entry.data)) continue;

      const output = entry.data.value.value;

      const records = Result.getOrElse(
        Result.try(() => read.records.run({ output, input: entry.key })),
        () => [],
      );

      if (
        records.some((r) =>
          Option.exists(read.entity.keyText.run(r), (text) =>
            picks(entityKeyOf(read.entity.id, text), read, r),
          ),
        )
      )
        keys.push(key);
    }

    return keys;
  };

  // What a record reads as for a condition: its confirmed fields and key, or nothing when absent.
  const readerOf = (record: Option.Option<Values>) => (field: string) =>
    Option.flatMap(record, (r) =>
      Object.hasOwn(r, field) ? Option.some(r[field]) : Option.none(),
    );

  const valuesOf = (record: Option.Option<EntityRecord>) =>
    Option.flatMap(record, (r) =>
      EntityRecord.$is("Present")(r)
        ? Option.some<Values>({
            ...r.key,
            ...Object.fromEntries([...r.fields].map(([name, f]) => [name, f.value])),
          })
        : Option.none(),
    );

  // The entry a read's answer at an input is kept under, made by the read's own operation.
  const entryOf = (read: DomainRead, input: Values) =>
    Option.flatMap(Option.fromUndefinedOr(registry().readOps.get(read.contract)), (at) =>
      Option.flatMap(
        Option.fromUndefinedOr(tx.machines.get(at.machine)?.operations.get(at.operation)),
        (op) =>
          Option.map(op.walk.keyText(Struct.pick(input, op.keyFields)), (text) =>
            entryKeyOf(read.contract, text),
          ),
      ),
    );

  // The current confirmed version of a record, the base a prediction is made over.
  const baseVersionOf = (meta: EntityMeta, ek: EntityKey) => {
    const record = state().records.get(ek);

    if (record === undefined || !EntityRecord.$is("Present")(record)) return Option.none();

    return Option.flatMap(meta.version, (v) =>
      Option.flatMap(Option.fromUndefinedOr(record.fields.get(v)), (f) => Option.some(f.value)),
    );
  };

  const keysOfHead = (head: Head) => head.claims.map((c) => entityKeyOf(c.entity, c.keyText));

  /**
   * One lookup the store asks of a read's own operation, for the records it serves or the page
   * it rebuilds; returns the position it was asked at, or none when the read has no operation.
   */
  const ask = (
    contract: string,
    input: Values,
    records: ReadonlyArray<EntityKey>,
    page: Option.Option<EntryKey>,
    repair: boolean,
  ) =>
    Option.map(
      Option.fromUndefinedOr(registry().readOps.get(contract)),
      ({ machine, operation }) => {
        const call = tx.mint("call");
        const asked = tx.mintPosition();

        tx.command(Command.Lookup({ call, machine, operation, input }));
        set({
          ...state(),
          calls: new Map(state().calls).set(call, {
            contract,
            input,
            records,
            asked,
            page,
            repair,
          }),
        });

        return asked;
      },
    );

  // A store call settled: it is no longer out.
  const take = (call: CallId) =>
    Option.map(Option.fromUndefinedOr(state().calls.get(call)), (asked) => {
      const calls = new Map(state().calls);
      calls.delete(call);
      set({ ...state(), calls });

      return asked;
    });

  const disposing = () => Life.$is("Disposing")(tx.world().life);

  // A record's own loader: a `.byKey` read of its entity whose input is the record's key.
  const loaderOf = (record: EntityRecord) =>
    Option.firstSomeOf(
      [...registry().reads.values()].map((read) => {
        const at = registry().readOps.get(read.contract);

        const op =
          at === undefined ? undefined : tx.machines.get(at.machine)?.operations.get(at.operation);

        const keys = new Set(read.entity.primaryKey);

        return read.entity.id === record.entity &&
          Option.isSome(read.byKey) &&
          op !== undefined &&
          op.inputFields.every((f) => keys.has(f))
          ? Option.some({
              contract: read.contract,
              input: Object.fromEntries(op.inputFields.map((f) => [f, record.key[f]])),
            })
          : Option.none();
      }),
    );

  // A read that carries a record: its entity's loader when the loader's input is the record's key,
  // else the first answer whose data holds it.
  const carrierOf = (ek: EntityKey) =>
    Option.flatMap(Option.fromUndefinedOr(state().records.get(ek)), (record) =>
      Option.orElse(loaderOf(record), () =>
        Option.map(
          Option.flatMap(Option.fromUndefinedOr(answersHolding((at) => at === ek)[0]), (key) =>
            Option.fromUndefinedOr(tx.world().entries.get(key)),
          ),
          (entry) => ({ contract: entry.contract, input: entry.key }),
        ),
      ),
    );

  return {
    tx,
    persistence,
    registry,
    state,
    set,
    metaOf,
    stale,
    disposing,
    answersHolding,
    readerOf,
    valuesOf,
    baseVersionOf,
    entryOf,
    keysOfHead,
    carrierOf,
    ask,
    take,
  };
};

export type StoreContext = ReturnType<typeof makeStoreContext>;
