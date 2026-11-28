import { Duration, Option, Predicate, Result, Schema, Struct } from "effect";
import { Alarm } from "./alarms.ts";
import { RuntimeDefaults } from "./defaults.ts";
import { CallResult } from "./input.ts";
import { Life } from "./life.ts";
import { parseEntityKey } from "./record-key.ts";
import type { Values } from "./compiled.ts";
import type {
  DomainListen,
  DomainRead,
  DomainWrite,
  EntityMeta,
  Instruction,
} from "./entity-meta.ts";
import { evalWhere, fieldsRead } from "./entity-eval.ts";
import { type EntryKey, entryKeyOf, ReadEnding, Request } from "./entry-view.ts";
import { FieldPatch, Instruction as Instr } from "./entity-meta.ts";
import { asItIs } from "./frozen.ts";
import {
  type Claim,
  type ConfirmedField,
  decodeField,
  EntityMark,
  EntityRecord,
  type EntityKey,
  type EntityStoreState,
  entityKeyOf,
  ForcedRepair,
  isEntityRecordKey,
  type QueueEntry,
  type RepairRun,
  type StoreCall,
  savedEntityOf,
  savedEntityText,
} from "./entity-record.ts";
import { compareEntityVersion, schemaEquivalent } from "./entity-version.ts";
import {
  compareByOrder,
  domainWriteOf,
  instructionKeys,
  pagesOf,
  predictionsOf,
  recordView,
  registryOf,
} from "./entity-view.ts";
import { Act } from "./evidence-of.ts";
import type { Persistence } from "./persist.ts";
import type { Tx } from "./tx.ts";
import {
  type ActorId,
  actorKey,
  type AttemptId,
  byCodeUnits,
  type CallId,
  Command,
  type Head,
  type Lane,
  type LaneId,
  Phase,
  type World,
} from "./world.ts";

// The identity a store's report names in place of an actor's.
const STORE = "__store__";

// One record's confirmed change, for the repairs it may call for.
type Delta = {
  readonly entity: string;
  readonly ek: EntityKey;
  readonly before: Option.Option<Values>;
  readonly after: Option.Option<Values>;
};

/**
 * How an answer reached the store: a read asked at a position, a write's success positioned at its
 * first send, or a pushed frame positioned at the step it lands.
 */
export type Source = {
  readonly position: number;
  readonly kind: "read" | "write" | "frame";
  readonly repair: boolean;
};

// FLOW_STATE_ALLOW_UNKNOWN: a record's field value as an answer carries it.
const versionIn = (meta: EntityMeta, record: Values): unknown =>
  Option.match(meta.version, { onNone: () => undefined, onSome: (v) => record[v] });

const optionVersion = (version: Option.Option<unknown>) => Option.getOrUndefined(version);

/**
 * The entity store on one step: the one owner of `World.entityStore`. Every input that changes a
 * record, a record queue, a mark or a forced repair goes through it, in the step order the store's
 * Spec states: confirmed fields first, then claims, queues and marks, then repairs; the machine's
 * ending is routed after.
 */
export const makeEntityStore = (
  tx: Tx,
  persistence: Persistence,
  wake: (lane: LaneId) => void,
  yieldHeld: (lane: LaneId) => void,
  invalidate: (entry: EntryKey) => void,
  // FLOW_STATE_ALLOW_UNKNOWN: a page's data is the read's own value.
  writePage: (entry: EntryKey, value: unknown) => void,
) => {
  const registry = () => registryOf(tx.machines);
  const state = () => tx.world().entityStore;

  const set = (next: Omit<EntityStoreState, "rev">) =>
    tx.setEntityStore({ ...next, rev: state().rev + 1 });

  const metaOf = (entity: string) => Option.fromUndefinedOr(registry().entities.get(entity));

  const putRecord = (ek: EntityKey, meta: EntityMeta, record: Option.Option<EntityRecord>) => {
    const records = new Map(state().records);

    Option.match(record, {
      onNone: () => records.delete(ek),
      onSome: (r) => records.set(ek, r),
    });

    set({ ...state(), records });
    persistence.saveEntry(
      ek,
      Option.flatMap(record, (r) => savedEntityText(meta, r)),
    );
  };

  const stale = (meta: EntityMeta, keyText: string) =>
    tx.act(Act.Stale({ entity: meta.id, key: keyText }));

  // One field judged against what the store holds: applied, kept, or a contest opened.
  const judgeField = (
    meta: EntityMeta,
    keyText: string,
    name: string,
    stored: Option.Option<ConfirmedField>,
    value: unknown,
    version: unknown,
    source: Source,
  ): {
    readonly field: Option.Option<ConfirmedField>;
    readonly stale: boolean;
    readonly contested?: true;
  } => {
    const applied = (settled: number) =>
      Option.some({
        value,
        version: version === undefined ? Option.none() : Option.some(version),
        position: source.position,
        settled,
        contested: Option.none(),
      });

    if (Option.isNone(stored)) return { field: applied(-1), stale: false };

    const s = stored.value;

    return (() => {
      switch (compareEntityVersion(version, optionVersion(s.version))) {
        case "Greater":
          return { field: applied(s.settled), stale: false };
        case "Lower":
          return { field: stored, stale: true };
        case "Equal": {
          if (Option.isSome(s.contested)) {
            const settling = source.kind !== "frame" && source.position >= s.contested.value;

            return settling
              ? { field: applied(s.settled), stale: false }
              : { field: stored, stale: false };
          }

          if (schemaEquivalent(value, s.value))
            return {
              field: Option.some({ ...s, position: Math.max(s.position, source.position) }),
              stale: false,
            };

          tx.act(Act.ContestedField({ entity: meta.id, key: keyText, field: name }));

          return {
            field: Option.some({ ...s, contested: Option.some(tx.mintPosition()) }),
            stale: false,
            contested: true,
          };
        }

        case "Incomparable":
          return source.position < s.position
            ? { field: stored, stale: true }
            : { field: applied(s.settled), stale: false };
      }
    })();
  };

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

  /**
   * Records an answer carries, judged and installed field by field (`EntityVersionJudge`): a newer
   * version applies, an older one is Stale, an equal one with a differing value opens a contest,
   * and an unversioned field by its position. A tombstone blocks what is not past it. Returns the
   * keys of the records whose confirmed fields changed.
   */
  const install = (meta: EntityMeta, records: ReadonlyArray<Values>, source: Source) => {
    const changed: Array<EntityKey> = [];
    const deltas: Array<Delta> = [];
    const contests: Array<EntityKey> = [];

    for (const record of records) {
      const keyText = meta.keyText.run(record);

      if (Option.isNone(keyText)) continue;

      const ek = entityKeyOf(meta.id, keyText.value);
      const before = state().records.get(ek);
      const version = versionIn(meta, record);

      if (before !== undefined && EntityRecord.$is("Tombstone")(before)) {
        const resurrects = Option.match(meta.version, {
          onNone: () => source.position > before.position,
          onSome: () =>
            Option.match(before.version, {
              onNone: () => source.position > before.position,
              onSome: (tomb) => compareEntityVersion(version, tomb) === "Greater",
            }),
        });

        if (!resurrects) {
          stale(meta, keyText.value);
          continue;
        }
      }

      const present =
        before !== undefined && EntityRecord.$is("Present")(before) ? before : undefined;

      const fields = new Map(present?.fields ?? []);
      let anyStale = false;
      let anyContest = false;
      let anyChange = present === undefined;

      for (const name of meta.valueFields) {
        if (!Object.hasOwn(record, name)) continue;

        const judged = judgeField(
          meta,
          keyText.value,
          name,
          Option.fromUndefinedOr(fields.get(name)),
          record[name],
          version,
          source,
        );

        anyStale ||= judged.stale;
        anyContest ||= judged.contested === true;

        Option.map(judged.field, (f) => {
          if (fields.get(name) !== f) {
            anyChange ||= !schemaEquivalent(fields.get(name)?.value, f.value);
            fields.set(name, f);
          }
        });
      }

      if (anyStale) stale(meta, keyText.value);

      // A contest asks the answers carrying the record again; a repair's response asks nothing.
      if (anyContest && !source.repair) contests.push(ek);

      // A field unconfirmed since a position is confirmed by a read or write asked after it; a
      // frame confirms nothing.
      const unconfirmed = new Map(present?.unconfirmed ?? []);

      if (source.kind !== "frame")
        for (const [name, since] of unconfirmed)
          if (Object.hasOwn(record, name) && source.position > since) unconfirmed.delete(name);

      const versionMoved = Option.exists(
        meta.version,
        (v) => !schemaEquivalent(present?.fields.get(v)?.value, fields.get(v)?.value),
      );

      putRecord(
        ek,
        meta,
        Option.some(
          EntityRecord.Present({
            entity: meta.id,
            keyText: keyText.value,
            key: Object.fromEntries(meta.primaryKey.map((k) => [k, record[k]])),
            fields,
            unconfirmed,
            foreignAt:
              versionMoved && source.kind !== "write"
                ? tx.mintPosition()
                : (present?.foreignAt ?? -1),
          }),
        ),
      );

      prove(ek, Option.none());

      if (anyChange) {
        changed.push(ek);
        deltas.push({
          entity: meta.id,
          ek,
          before: valuesOf(before),
          after: valuesOf(state().records.get(ek)),
        });
      }
    }

    if (!source.repair) repairFor(deltas);

    for (const key of answersHolding((ek) => contests.includes(ek))) invalidate(key);

    return changed;
  };

  // A confirmed delete: a tombstone at its version or position, which a versioned entity keeps.
  const tombstone = (
    meta: EntityMeta,
    key: Values,
    version: Option.Option<unknown>,
    source: Source,
  ) => {
    const keyText = meta.keyText.run(key);

    if (Option.isNone(keyText)) return;

    const ek = entityKeyOf(meta.id, keyText.value);
    const before = state().records.get(ek);

    const storedVersion =
      before === undefined
        ? Option.none()
        : EntityRecord.$match(before, {
            Tombstone: ({ version: v }) => v,
            Present: () => baseVersionOf(meta, ek),
          });

    // A versioned delete not past the version the store holds is stale.
    if (
      Option.isSome(storedVersion) &&
      Option.isSome(version) &&
      compareEntityVersion(version.value, storedVersion.value) !== "Greater"
    ) {
      if (before !== undefined && EntityRecord.$is("Present")(before)) stale(meta, keyText.value);

      return;
    }

    putRecord(
      ek,
      meta,
      Option.some(
        EntityRecord.Tombstone({
          entity: meta.id,
          keyText: keyText.value,
          key: Object.fromEntries(meta.primaryKey.map((k) => [k, key[k]])),
          version,
          position: source.position,
        }),
      ),
    );

    if (!source.repair)
      repairFor([{ entity: meta.id, ek, before: valuesOf(before), after: Option.none() }]);
  };

  /**
   * A domain read's answer landed: its records installed, asked at `asked`; each record it places
   * settles a forced repair and quiets a given-up mark asked before it. A `.gone` failure of a
   * `.byKey` read leaves a tombstone at the read's position, which places its record too.
   */
  // FLOW_STATE_ALLOW_UNKNOWN: a lookup's output is the contract's own.
  // A read's own answer repairs no other answer here: a write's success and a frame do.
  const readLanded = (read: DomainRead, input: Values, output: unknown, asked: number) => {
    const records = Result.try(() => read.records.run({ output, input }));

    if (Result.isFailure(records)) return;

    checkOrder(read, records.success);
    install(read.entity, records.success, { position: asked, kind: "read", repair: true });
    placed(
      records.success.flatMap((r) =>
        Option.toArray(
          Option.map(read.entity.keyText.run(r), (text) => entityKeyOf(read.entity.id, text)),
        ),
      ),
      asked,
    );
  };

  // A list answer whose records break its declared order is server-ranked from then on, and the
  // records out of place are named (HiddenOrder). Only numbers, Dates and key fields are compared.
  const checkOrder = (read: DomainRead, records: ReadonlyArray<Values>) => {
    if (Option.isNone(read.order) || state().serverRanked.has(read.contract)) return;

    const order = read.order.value;
    const sign = (a: Values, b: Values) => compareByOrder(order, read.entity.primaryKey, a, b);
    const named = (r: Values) => read.entity.primaryKey.map((k) => String(r[k])).join("/");

    const broken = records.slice(1).flatMap((r, i) => {
      const before = records[i];

      return before !== undefined && sign(before, r) > 0 ? [named(before), named(r)] : [];
    });

    if (broken.length === 0) return;

    set({ ...state(), serverRanked: new Set(state().serverRanked).add(read.contract) });
    tx.act(
      Act.HiddenOrder({ domain: read.domain, entry: read.entry, records: [...new Set(broken)] }),
    );
  };

  const readFailed = (read: DomainRead, input: Values, reason: string, asked: number) => {
    if (!Option.contains(read.gone, reason)) return false;

    return Option.match(read.byKey, {
      onNone: () => false,
      onSome: (slot) =>
        Result.match(
          Result.try(() => slot.run({ input })),
          {
            onFailure: () => false,
            onSuccess: (key) => {
              tombstone(read.entity, key, Option.none(), {
                position: asked,
                kind: "read",
                repair: false,
              });
              placed(
                Option.toArray(
                  Option.map(read.entity.keyText.run(key), (text) =>
                    entityKeyOf(read.entity.id, text),
                  ),
                ),
                asked,
              );

              return true;
            },
          },
        ),
    });
  };

  /**
   * A read entry's call settled: a domain read's records are installed before its ending is heard.
   * A repair's first page that was interrupted starts its repair again; the entry is idle by then.
   */
  const readSettled = (
    entry: EntryKey,
    contract: string,
    input: Values,
    ending: ReadEnding,
    asked: number,
  ) => {
    const read = registry().reads.get(contract);

    if (read === undefined) return;

    // A repair's response updates records but repairs nothing more (zero cascade).
    const run = Option.fromUndefinedOr(runAsking(entry));
    const settle = (output: Option.Option<unknown>) =>
      Option.map(run, ([first, current]) => repaired(first, current, read, input, output));

    ReadEnding.$match(ending, {
      Landed: ({ value }) => {
        readLanded(read, input, value, asked);
        settle(Option.some(value));
      },
      Failed: ({ reason }) => {
        readFailed(read, input, reason, asked);
        settle(Option.none());
      },
      Defect: () => settle(Option.none()),
      Interrupted: () => Option.map(run, ([first, current]) => restartRun(first, current)),
    });
  };

  // ── repairs (`ThreeValuedWhereAndRepair`, `RepairChainTable`).

  // What a record reads as for a condition: its confirmed fields and key, or nothing when absent.
  const readerOf = (record: Option.Option<Values>) => (field: string) =>
    Option.flatMap(record, (r) =>
      Object.hasOwn(r, field) ? Option.some(r[field]) : Option.none(),
    );

  const valuesOf = (record: EntityRecord | undefined) =>
    record === undefined || !EntityRecord.$is("Present")(record)
      ? Option.none<Values>()
      : Option.some({
          ...record.key,
          ...Object.fromEntries([...record.fields].map(([name, f]) => [name, f.value])),
        });

  // Whether an answer is affected by a record's change, by its read's kind.
  const affects = (
    read: DomainRead,
    input: Values,
    records: ReadonlyArray<Values>,
    delta: Delta,
  ) => {
    const ek = delta.ek;

    const holds = records.some((r) =>
      Option.exists(read.entity.keyText.run(r), (text) => entityKeyOf(read.entity.id, text) === ek),
    );

    const before = delta.before;
    const after = delta.after;

    const changed = (field: string) =>
      !schemaEquivalent(
        Option.getOrUndefined(readerOf(before)(field)),
        Option.getOrUndefined(readerOf(after)(field)),
      );

    const judge = (r: Option.Option<Values>) =>
      Option.isNone(r)
        ? ("No" as const)
        : Option.match(read.where, {
            onNone: () => "Maybe" as const,
            onSome: (w) => evalWhere(w, readerOf(r), input),
          });

    const was = Option.isNone(before) ? (holds ? "Yes" : "No") : judge(before);
    const now = judge(after);

    const membership =
      was !== now ||
      (was === "Maybe" &&
        (Option.isNone(before) !== Option.isNone(after) ||
          Option.match(read.where, {
            onNone: () => false,
            onSome: (w) => [...fieldsRead(w)].some(changed),
          })));

    const fields = [
      ...new Set([
        ...Object.keys(Option.getOrElse(before, () => ({}))),
        ...Object.keys(Option.getOrElse(after, () => ({}))),
      ]),
    ];

    const KINDS = {
      one: () => holds && Option.isNone(after),
      unorderedList: () => membership,
      orderedList: () =>
        membership ||
        (now === "Yes" && Option.exists(read.order, (o) => o.terms.some((t) => changed(t.field)))),
      serverRankedList: () =>
        membership ||
        ((now === "Yes" || holds) &&
          fields.some((f) => !read.unaffectedBy.includes(f) && changed(f))),
      derived: () => membership || read.derivedFrom.some(changed),
    } as const satisfies Record<DomainRead["kind"], () => boolean>;

    return KINDS[state().serverRanked.has(read.contract) ? "serverRankedList" : read.kind]();
  };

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

  // An answer's first page: a paged read's chain is repaired as one answer from it.
  const firstPageOf = (read: DomainRead, key: EntryKey, input: Values) =>
    Option.match(read.pagedBy, {
      onNone: () => key,
      onSome: ({ field }) =>
        Option.getOrElse(entryOf(read, { ...input, [field]: null }), () => key),
    });

  // A base change's repairs: each placed answer it affects is repaired, at most `repairSlots` at
  // once (`RepairChainTable`).
  const repairFor = (deltas: ReadonlyArray<Delta>) => {
    if (deltas.length === 0) return;

    const due = new Set<EntryKey>();

    for (const [key, entry] of tx.world().entries) {
      const read = registry().reads.get(entry.contract);
      const placed = (tx.world().holders.get(key)?.size ?? 0) > 0;

      if (read === undefined || !placed || Option.isNone(entry.data)) continue;

      const output = entry.data.value.value;

      const records = Result.getOrElse(
        Result.try(() => read.records.run({ output, input: entry.key })),
        () => [],
      );

      if (deltas.some((d) => d.entity === read.entity.id && affects(read, entry.key, records, d)))
        due.add(firstPageOf(read, key, entry.key));
    }

    for (const key of due) startRepair(key);
  };

  // A repair is due on an answer: one running gets its trailing refetch, or a paged rebuild starts
  // again from page 1 once the page it asks lands; with no free slot it waits its turn.
  const startRepair = (key: EntryKey) => {
    if (disposing()) return;

    const running = state().repairing.get(key);

    if (running !== undefined) {
      if (running.pages > 1)
        set({
          ...state(),
          repairing: new Map(state().repairing).set(key, { ...running, restart: true }),
        });
      else invalidate(key);

      return;
    }

    if (state().repairing.size >= RuntimeDefaults.repairSlots) {
      if (!state().repairWaiting.includes(key))
        set({ ...state(), repairWaiting: [...state().repairWaiting, key] });

      return;
    }

    const entry = tx.world().entries.get(key);
    const read = entry === undefined ? undefined : registry().reads.get(entry.contract);

    const pages =
      entry === undefined || read === undefined
        ? 1
        : Math.max(1, pagesOf(tx.world(), tx.machines, read, entry.key).length);

    set({
      ...state(),
      repairing: new Map(state().repairing).set(key, {
        asking: key,
        page: 1,
        pages,
        restart: false,
      }),
    });
    invalidate(key);
  };

  // A repair ends: its slot goes to the first repair waiting for one.
  const endRun = (first: string) => {
    const repairing = new Map(state().repairing);
    repairing.delete(first);

    const [waiting, ...rest] = state().repairWaiting;

    set({ ...state(), repairing, repairWaiting: rest });

    if (waiting !== undefined) startRepair(waiting);
  };

  const asksNow = (key: EntryKey) =>
    Option.exists(Option.fromUndefinedOr(tx.world().entries.get(key)), (entry) =>
      Request.$is("Running")(entry.request),
    );

  // A rebuild starts again from its first page; an answer nothing holds asks nothing, so it ends.
  const restartRun = (first: string, run: RepairRun) => {
    set({
      ...state(),
      repairing: new Map(state().repairing).set(first, {
        ...run,
        asking: first,
        page: 1,
        restart: false,
      }),
    });
    invalidate(first);

    if (!asksNow(first)) endRun(first);
  };

  /**
   * An answer's request ended without being heard (its last subscriber left, or a newer one
   * replaced it with none to follow): the repair asking it ends, the answer stays stale.
   */
  const requestDropped = (entry: EntryKey) =>
    Option.map(
      Option.fromUndefinedOr(
        state().repairing.has(entry) ? entry : runAsking(entry)?.[0],
      ),
      endRun,
    );

  // A page after the first is asked by the store, placed or not: the chain it belongs to is held.
  const askPage = (read: DomainRead, key: EntryKey) =>
    Option.map(
      Option.filter(Option.fromUndefinedOr(tx.world().entries.get(key)), () => !disposing()),
      (entry) =>
        Option.map(
          Option.fromUndefinedOr(registry().readOps.get(read.contract)),
          ({ machine, operation }) => {
            const call = tx.mint("call");

            tx.command(Command.Lookup({ call, machine, operation, input: entry.key }));
            putCall(
              call,
              Option.some({
                contract: read.contract,
                input: entry.key,
                records: [],
                asked: tx.mintPosition(),
                page: Option.some(key),
              }),
            );
          },
        ),
    );

  // The repair whose page an entry is: its first page's key and its run.
  const runAsking = (entry: EntryKey) =>
    [...state().repairing].find(([, run]) => run.asking === entry);

  /**
   * A page a repair asked landed or failed: the rebuild asks the next page, starts again from page
   * 1 after a change, or settles at the last page, at a page with no next one, or at a failure,
   * which leaves the previous chain stale.
   */
  // FLOW_STATE_ALLOW_UNKNOWN: a page's output is the contract's own.
  const repaired = (
    first: string,
    run: RepairRun,
    read: DomainRead,
    input: Values,
    output: Option.Option<unknown>,
  ) => {
    const next = Option.flatMap(output, (out) =>
      Option.flatMap(read.pagedBy, ({ field, next: cursorOf }) =>
        Option.flatMap(
          Option.fromNullishOr(
            Result.getOrElse(
              Result.try(() => cursorOf.run({ output: out, input })),
              () => null,
            ),
          ),
          (cursor) => entryOf(read, { ...input, [field]: cursor }),
        ),
      ),
    );

    if (run.restart) {
      restartRun(first, run);

      return;
    }

    if (Option.isSome(next) && run.page < run.pages && tx.world().entries.has(next.value)) {
      set({
        ...state(),
        repairing: new Map(state().repairing).set(first, {
          ...run,
          asking: next.value,
          page: run.page + 1,
        }),
      });
      askPage(read, next.value);

      return;
    }

    endRun(first);
  };

  // ── claims and record queues.

  // The current confirmed version of a record, the base a prediction is made over.
  const baseVersionOf = (meta: EntityMeta, ek: EntityKey) => {
    const record = state().records.get(ek);

    if (record === undefined || !EntityRecord.$is("Present")(record)) return Option.none();

    return Option.flatMap(meta.version, (v) =>
      Option.flatMap(Option.fromUndefinedOr(record.fields.get(v)), (f) => Option.some(f.value)),
    );
  };

  /**
   * What a domain write's new head claims: each record its prediction patches or deletes, with
   * the version it is predicted over. A prediction that throws claims nothing and is reported; the
   * write is still sent.
   */
  const claimsFor = (
    actor: ActorId,
    operation: string,
    input: Values,
    attempt: Option.Option<AttemptId>,
  ) => {
    const op = tx.machines.get(actor.machine)?.operations.get(operation);
    const write = op === undefined ? Option.none<DomainWrite>() : domainWriteOf(op);

    if (Option.isNone(write)) return [];

    const predicted = predictionsOf(write.value, input);

    if (Result.isFailure(predicted)) {
      tx.act(
        Act.PredictionFault({
          operation,
          attempt: Option.getOrElse(attempt, () => ""),
          field: Option.none(),
        }),
      );

      return [];
    }

    const byKey = new Map<EntityKey, Claim>();

    for (const instruction of predicted.success) {
      const meta = metaOf(instruction.entity);

      if (Option.isNone(meta)) continue;

      for (const ek of instructionKeys(meta.value, instruction)) {
        const key = keyOf(instruction, meta.value, ek);
        const was = byKey.get(ek);
        const fields = Instr.$is("Patch")(instruction) ? instruction.fields.map(([f]) => f) : [];

        const faulted = Instr.$is("Patch")(instruction)
          ? faultsOf(meta.value, ek, instruction, input, operation, attempt)
          : [];

        byKey.set(ek, {
          entity: meta.value.id,
          keyText: Option.getOrElse(meta.value.keyText.run(key), () => ""),
          kind: Instr.$is("Delete")(instruction) || was?.kind === "Delete" ? "Delete" : "Patch",
          fields: [...new Set([...(was?.fields ?? []), ...fields])],
          basedOn: baseVersionOf(meta.value, ek),
          uncomputed: [...new Set([...(was?.uncomputed ?? []), ...faulted])],
          staleBase: false,
        });
      }
    }

    return [...byKey.entries()].toSorted(([a], [b]) => byCodeUnits(a, b)).map(([, claim]) => claim);
  };

  // The fields of a patch whose prediction faults over the record now: one that throws (a write to
  // its frozen record included), one its Schema refuses, or, under a host that checks replays,
  // one that answers differently a second time. Each is reported once.
  const faultsOf = (
    meta: EntityMeta,
    ek: EntityKey,
    patch: Extract<Instruction, { readonly _tag: "Patch" }>,
    input: Values,
    operation: string,
    attempt: Option.Option<AttemptId>,
  ) => {
    const record = state().records.get(ek);

    if (record === undefined || !EntityRecord.$is("Present")(record)) return [];

    const beneath: Record<string, unknown> = { ...record.key };

    for (const [name, field] of record.fields) beneath[name] = field.value;

    const replays = tx.env.admit !== asItIs;
    const frozenInput = tx.env.admit({ ...input });

    return patch.fields.flatMap(([name, value]) => {
      if (!FieldPatch.$is("Compute")(value)) return [];

      const run = () => Result.try(() => value.compute(tx.env.admit({ ...beneath }), frozenInput));
      const first = run();
      const schema = meta.schemas[name];

      const faulted =
        Result.isFailure(first) ||
        (schema !== undefined && !Schema.is(schema)(first.success)) ||
        (replays &&
          Result.match(run(), {
            onFailure: () => true,
            onSuccess: (again) => !schemaEquivalent(again, first.success),
          }));

      if (!faulted) return [];

      tx.act(
        Act.PredictionFault({
          operation,
          attempt: Option.getOrElse(attempt, () => ""),
          field: Option.some(name),
        }),
      );

      return [name];
    });
  };

  const keyOf = (instruction: Instruction, meta: EntityMeta, ek: EntityKey) => {
    const keys = Instr.$match(instruction, {
      Patch: ({ keys: ks }) => ks,
      Delete: ({ key }) => [key],
      Delta: ({ key }) => [key],
      Row: ({ record }) => [record],
    });

    return (
      keys.find((k) =>
        Option.exists(meta.keyText.run(k), (text) => entityKeyOf(meta.id, text) === ek),
      ) ?? {}
    );
  };

  const keysOfHead = (head: Head) => head.claims.map((c) => entityKeyOf(c.entity, c.keyText));

  const putQueues = (queues: ReadonlyMap<EntityKey, ReadonlyArray<QueueEntry>>) =>
    set({ ...state(), queues });

  // A new head joins the queue of each record it claims, in canonical order.
  const join = (lane: LaneId, head: Head) => {
    if (head.claims.length === 0) return;

    const queues = new Map(state().queues);

    for (const ek of keysOfHead(head).toSorted(byCodeUnits)) {
      const entries = queues.get(ek) ?? [];

      if (!entries.some((e) => e.attempt === head.id))
        queues.set(ek, [
          ...entries,
          { lane, attempt: head.id, seq: Option.getOrElse(head.started, () => tx.world().counter) },
        ]);
    }

    putQueues(queues);
  };

  // A head leaves the queues it holds; returns the records whose queues changed.
  const leave = (attempt: AttemptId) => {
    const queues = new Map(state().queues);
    const freed: Array<EntityKey> = [];

    for (const [ek, entries] of queues)
      if (entries.some((e) => e.attempt === attempt)) {
        const rest = entries.filter((e) => e.attempt !== attempt);

        if (rest.length === 0) queues.delete(ek);
        else queues.set(ek, rest);

        freed.push(ek);
      }

    if (freed.length > 0) putQueues(queues);

    return freed;
  };

  /**
   * Whether a head is first in every record queue it joined: a write that is may be sent.
   */
  const first = (head: Head) =>
    keysOfHead(head).every((ek) => (state().queues.get(ek) ?? [])[0]?.attempt === head.id);

  // The heads first in the queues `freed` names that wait to be sent, in mint order.
  const promotable = (freed: ReadonlyArray<EntityKey>) => {
    const lanes = new Map<LaneId, number>();

    for (const ek of freed) {
      const front = (state().queues.get(ek) ?? [])[0];

      if (front !== undefined) lanes.set(front.lane, front.seq);
    }

    return [...lanes.entries()].toSorted(([, a], [, b]) => a - b).map(([lane]) => lane);
  };

  /**
   * A waiting head now first in every queue it joined is rebased: each claim's base is the
   * record's confirmed version now.
   */
  const rebased = (head: Head) => ({
    ...head,
    claims: head.claims.map((c) =>
      Option.match(metaOf(c.entity), {
        onNone: () => c,
        onSome: (meta) =>
          foreignSince(entityKeyOf(c.entity, c.keyText), head)
            ? { ...c, staleBase: true }
            : { ...c, basedOn: baseVersionOf(meta, entityKeyOf(c.entity, c.keyText)) },
      }),
    ),
  });

  // Whether a read or a frame moved a record's version after a head claimed it.
  const foreignSince = (ek: EntityKey, head: Head) => {
    const record = state().records.get(ek);

    return (
      record !== undefined &&
      EntityRecord.$is("Present")(record) &&
      record.foreignAt > Option.getOrElse(head.started, () => Number.POSITIVE_INFINITY)
    );
  };

  // ── marks and the forced repair.

  const putMarks = (ek: EntityKey, marks: ReadonlyArray<EntityMark>) => {
    const all = new Map(state().marks);

    if (marks.length === 0) all.delete(ek);
    else all.set(ek, marks);

    set({ ...state(), marks: all });
  };

  const marksOf = (ek: EntityKey) => state().marks.get(ek) ?? [];

  // An unknown kept its head: a Held mark per record it claims, its prediction still shown.
  const held = (
    lane: LaneId,
    actor: ActorId,
    operation: string,
    head: Head,
    predicting: boolean,
  ) => {
    const op = tx.machines.get(actor.machine)?.operations.get(operation);
    const write = op === undefined ? Option.none<DomainWrite>() : domainWriteOf(op);

    for (const claim of head.claims) {
      const ek = entityKeyOf(claim.entity, claim.keyText);
      const marks = marksOf(ek).filter((m) => m.attempt !== head.id);

      putMarks(ek, [
        ...marks,
        EntityMark.Held({
          attempt: head.id,
          lane,
          actor,
          operation,
          fields: claim.fields,
          basedOn: claim.basedOn,
          guarded: Option.exists(write, (w) => w.guarded),
          contract: op?.contract ?? operation,
          removal: claim.kind === "Delete",
          predicting,
          givenUpAt: Option.none(),
        }),
      ]);

      // While its forced repair runs, the unknown holds the record's queue: the wait is named.
      if (predicting)
        tx.act(Act.RecordHeld({ entity: claim.entity, key: claim.keyText, attempt: head.id }));
    }
  };

  // A held Attempt let go (released, ignored, a cancel's end, forgotten): its mark is given up,
  // never deleted.
  const giveUp = (head: Head) => {
    for (const claim of head.claims) {
      const ek = entityKeyOf(claim.entity, claim.keyText);

      const asking = Option.exists(
        Option.fromUndefinedOr(state().forced.get(ek)),
        ForcedRepair.$is("Asking"),
      );

      const marked = marksOf(ek).some(
        (m) => EntityMark.$is("Held")(m) && m.attempt === head.id && Option.isNone(m.givenUpAt),
      );

      putMarks(
        ek,
        marksOf(ek).map((m) =>
          EntityMark.$is("Held")(m) && m.attempt === head.id && Option.isNone(m.givenUpAt)
            ? { ...m, givenUpAt: Option.some(tx.mintPosition()) }
            : m,
        ),
      );

      // A given-up mark asks one read; a running forced repair serves as it.
      if (marked && !asking) confirmRead(ek);
    }
  };

  // A quiet mark ends on a guarded proof: a version strictly past its base on its record, or a
  // later success of its contract on the same record.
  const prove = (ek: EntityKey, success: Option.Option<string>) => {
    const record = state().records.get(ek);

    const version = Option.flatMap(
      Option.flatMap(Option.fromUndefinedOr(record), (r) => metaOf(r.entity)),
      (meta) => baseVersionOf(meta, ek),
    );

    const proved = (m: EntityMark) =>
      EntityMark.$is("Quiet")(m) &&
      m.guarded &&
      (Option.contains(success, m.contract) ||
        (Option.isSome(m.basedOn) &&
          Option.exists(
            version,
            (v) => compareEntityVersion(v, m.basedOn.pipe(Option.getOrUndefined)) === "Greater",
          )));

    if (marksOf(ek).some(proved))
      putMarks(
        ek,
        marksOf(ek).filter((m) => !proved(m)),
      );
  };

  // Its own Attempt's success ends a held mark.
  const clearMark = (head: Head) => {
    for (const claim of head.claims) {
      const ek = entityKeyOf(claim.entity, claim.keyText);

      putMarks(
        ek,
        marksOf(ek).filter((m) => !(EntityMark.$is("Held")(m) && m.attempt === head.id)),
      );
    }
  };

  const putForced = (ek: EntityKey, forced: Option.Option<ForcedRepair>) => {
    const all = new Map(state().forced);

    Option.match(forced, { onNone: () => all.delete(ek), onSome: (f) => all.set(ek, f) });
    set({ ...state(), forced: all });
  };

  const putCall = (call: CallId, entry: Option.Option<StoreCall>) => {
    const calls = new Map(state().calls);

    Option.match(entry, { onNone: () => calls.delete(call), onSome: (c) => calls.set(call, c) });
    set({ ...state(), calls });
  };

  const disposing = () => Life.$is("Disposing")(tx.world().life);

  // ── unechoed writes (`UnechoedWrite`).

  const putUnechoed = (ek: EntityKey, attempts: Option.Option<ReadonlyArray<AttemptId>>) => {
    const all = new Map(state().unechoed);

    Option.match(attempts, { onNone: () => all.delete(ek), onSome: (a) => all.set(ek, a) });
    set({ ...state(), unechoed: all });
  };

  // A sent head's unversioned records wait for their echo.
  const sent = (head: Head) => {
    for (const claim of head.claims) {
      if (!Option.exists(metaOf(claim.entity), (m) => Option.isNone(m.version))) continue;

      const ek = entityKeyOf(claim.entity, claim.keyText);
      const out = state().unechoed.get(ek) ?? [];

      if (!out.includes(head.id)) putUnechoed(ek, Option.some([...out, head.id]));
    }
  };

  // A head's ending drops it from its records' unechoed Attempts; a settled one, whose answer is
  // the server's word, clears an entry left with none.
  const unsent = (head: Head, settled: boolean) => {
    for (const claim of head.claims) {
      const ek = entityKeyOf(claim.entity, claim.keyText);
      const out = state().unechoed.get(ek);

      if (out === undefined || !out.includes(head.id)) continue;

      const rest = out.filter((a) => a !== head.id);

      putUnechoed(ek, rest.length === 0 && settled ? Option.none() : Option.some(rest));
    }
  };

  // One confirming read of a doubted record through its carrier, unless one is already out.
  const confirmRead = (ek: EntityKey) => {
    if (disposing() || [...state().calls.values()].some((c) => c.records.includes(ek))) return;

    Option.map(carrierOf(ek), ({ contract, input }) =>
      Option.map(
        Option.fromUndefinedOr(registry().readOps.get(contract)),
        ({ machine, operation }) => {
          const call = tx.mint("call");

          tx.command(Command.Lookup({ call, machine, operation, input }));
          putCall(
            call,
            Option.some({
              contract,
              input,
              records: [ek],
              asked: tx.mintPosition(),
              page: Option.none(),
            }),
          );
        },
      ),
    );
  };

  /**
   * A frame on a record a sent write has not been echoed on: equal to what the write predicts on
   * every field it claims, it is the echo and applies; differing, it is doubted, not applied, and
   * one confirming read is asked. Returns whether the frame applies.
   */
  const echoed = (meta: EntityMeta, ek: EntityKey, record: Values) => {
    const out = state().unechoed.get(ek);

    if (out === undefined || out.length === 0) return true;

    const view = recordView(tx.world(), tx.machines, meta.id, record, Option.none());

    const claimed = new Set(
      [...tx.world().lanes.values()].flatMap((lane) =>
        out.includes(lane.head.id)
          ? lane.head.claims.flatMap((c) =>
              entityKeyOf(c.entity, c.keyText) === ek ? c.fields : [],
            )
          : [],
      ),
    );

    const echo =
      view !== undefined &&
      !Predicate.hasProperty(view, "_tag") &&
      [...claimed].every(
        (f) => !Object.hasOwn(record, f) || schemaEquivalent(record[f], Reflect.get(view, f)),
      );

    if (echo) putUnechoed(ek, Option.none());
    else confirmRead(ek);

    return echo;
  };

  // A read that carries a record: its entity's loader when the loader's input is the record's key,
  // else the first answer whose data holds it.
  const carrierOf = (ek: EntityKey) => {
    const record = state().records.get(ek);

    if (record === undefined) return Option.none<{ contract: string; input: Values }>();

    for (const read of registry().reads.values()) {
      if (read.entity.id !== record.entity || Option.isNone(read.byKey)) continue;

      const at = registry().readOps.get(read.contract);

      const op =
        at === undefined ? undefined : tx.machines.get(at.machine)?.operations.get(at.operation);

      if (op !== undefined && op.inputFields.every((f) => read.entity.primaryKey.includes(f)))
        return Option.some({
          contract: read.contract,
          input: Object.fromEntries(op.inputFields.map((f) => [f, record.key[f]])),
        });
    }

    const [key] = answersHolding((at) => at === ek);
    const entry = key === undefined ? undefined : tx.world().entries.get(key);

    return entry === undefined
      ? Option.none<{ contract: string; input: Values }>()
      : Option.some({ contract: entry.contract, input: entry.key });
  };

  // One ask of a record's forced repair through its carrier; with no carrier it settles at once.
  const askForced = (ek: EntityKey, asks: number) =>
    disposing()
      ? undefined
      : Option.match(carrierOf(ek), {
          onNone: () => settleForced(ek, true),
          onSome: ({ contract, input }) =>
            Option.map(
              Option.fromUndefinedOr(registry().readOps.get(contract)),
              ({ machine, operation }) => {
                const call = tx.mint("call");
                const asked = tx.mintPosition();

                tx.command(Command.Lookup({ call, machine, operation, input }));
                putCall(
                  call,
                  Option.some({ contract, input, records: [ek], asked, page: Option.none() }),
                );
                putForced(ek, Option.some(ForcedRepair.Asking({ asks, askedAt: asked })));
              },
            ),
        });

  /**
   * A record's forced repair asked (`ForcedRepairTable`): one prioritized lookup; news joins a
   * running ask; an overdue one asks again. None while the Runtime disposes.
   */
  const requestForced = (ek: EntityKey) => {
    const was = state().forced.get(ek);

    if (disposing() || (was !== undefined && ForcedRepair.$is("Asking")(was))) return;

    askForced(ek, 1);
  };

  /**
   * A record's forced repair settled: its held predictions end, the queue a held head holds at its
   * front is released, and with no carrier the touched fields are dropped so the next reader asks.
   */
  const settleForced = (ek: EntityKey, noCarrier: boolean, quietBy = Number.POSITIVE_INFINITY) => {
    putForced(ek, Option.none());
    unkeep(ek);

    const marks = marksOf(ek);

    const touched = new Set(
      marks.flatMap((m) => (EntityMark.$is("Held")(m) && m.predicting ? m.fields : [])),
    );

    putMarks(
      ek,
      marks.map((m) =>
        EntityMark.$is("Held")(m) && m.predicting ? { ...m, predicting: false } : m,
      ),
    );

    // The forced repair that ran at a give-up quiets the given-up mark, as a read asked after it.
    if (!noCarrier) quiet(ek, quietBy);

    if (noCarrier) {
      const record = state().records.get(ek);

      if (record !== undefined && EntityRecord.$is("Present")(record))
        Option.map(metaOf(record.entity), (meta) =>
          putRecord(
            ek,
            meta,
            Option.some({
              ...record,
              fields: new Map([...record.fields].filter(([name]) => !touched.has(name))),
            }),
          ),
        );
    }

    const front = (state().queues.get(ek) ?? [])[0];
    const head = front === undefined ? undefined : tx.world().lanes.get(front.lane)?.head;

    if (
      front !== undefined &&
      head !== undefined &&
      head.id === front.attempt &&
      Phase.$is("Held")(head.phase)
    ) {
      const queues = new Map(state().queues);
      const rest = (queues.get(ek) ?? []).slice(1);

      if (rest.length === 0) queues.delete(ek);
      else queues.set(ek, rest);

      putQueues(queues);
      wakeFront([ek]);
    }
  };

  // Records a read asked at `asked` placed: each forced repair asked at or before settles, and each
  // given-up mark asked at or before turns quiet.
  const placed = (eks: ReadonlyArray<EntityKey>, asked: number) => {
    for (const ek of eks) {
      const forced = state().forced.get(ek);

      if (forced !== undefined && (ForcedRepair.$is("Overdue")(forced) || asked >= forced.askedAt))
        settleForced(
          ek,
          false,
          // Its own ask quiets every mark given up while it ran; another read only those given
          // up before it was asked.
          ForcedRepair.$is("Asking")(forced) && forced.askedAt === asked
            ? Number.POSITIVE_INFINITY
            : asked,
        );

      quiet(ek, asked);

      if (state().unechoed.get(ek)?.length === 0) putUnechoed(ek, Option.none());
    }
  };

  // A given-up mark whose read, asked at or after the give-up, landed turns quiet.
  const quiet = (ek: EntityKey, asked: number) =>
    putMarks(
      ek,
      marksOf(ek).map((m) =>
        EntityMark.$is("Held")(m) && Option.exists(m.givenUpAt, (s) => asked >= s) ? quieted(m) : m,
      ),
    );

  // A given-up mark made quiet: unconfirmed on the fields it touched, or on the record it deleted.
  const quieted = (m: Extract<EntityMark, { readonly _tag: "Held" }>) =>
    EntityMark.Quiet({
      attempt: m.attempt,
      fields: m.fields,
      basedOn: m.basedOn,
      guarded: m.guarded,
      contract: m.contract,
      removal: m.removal,
    });

  /**
   * A call the store asked settled: its records installed, or its failure counted against its
   * forced repairs. Returns whether the call was the store's.
   */
  const settled = (call: CallId, result: CallResult) => {
    const asked = state().calls.get(call);

    if (asked === undefined) return false;

    putCall(call, Option.none());

    const read = registry().reads.get(asked.contract);

    if (read === undefined) return true;

    if (Option.isSome(asked.page)) {
      pageSettled(asked.page.value, read, asked, result);

      return true;
    }

    CallResult.$match(result, {
      Success: ({ value }) => readLanded(read, asked.input, value, asked.asked),
      Failure: ({ reason }) => {
        if (!readFailed(read, asked.input, reason, asked.asked)) failedAsk(asked);
      },
      Unknown: () => failedAsk(asked),
      Defect: () => failedAsk(asked),
      // An interrupted ask is no failed ask: it is asked again.
      Interrupted: () => {
        for (const ek of asked.records) {
          const forced = state().forced.get(ek);

          if (forced !== undefined && ForcedRepair.$is("Asking")(forced))
            askForced(ek, forced.asks);
        }
      },
    });

    return true;
  };

  // A rebuilt page answered: its records installed and its entry written, then the rebuild goes on;
  // a failure settles it, the previous chain stale; an interrupted page starts it again.
  const pageSettled = (key: EntryKey, read: DomainRead, asked: StoreCall, result: CallResult) => {
    const run = runAsking(key);

    if (run === undefined) return;

    const [first, current] = run;

    CallResult.$match(result, {
      Success: ({ value }) => {
        readLanded(read, asked.input, value, asked.asked);
        writePage(key, value);
        repaired(first, current, read, asked.input, Option.some(value));
      },
      Failure: () => repaired(first, current, read, asked.input, Option.none()),
      Unknown: () => repaired(first, current, read, asked.input, Option.none()),
      Defect: () => repaired(first, current, read, asked.input, Option.none()),
      Interrupted: () => restartRun(first, current),
    });
  };

  const failedAsk = (asked: StoreCall) => {
    for (const ek of asked.records) {
      const forced = state().forced.get(ek);

      if (forced === undefined || !ForcedRepair.$is("Asking")(forced)) continue;

      if (forced.asks < RuntimeDefaults.forcedRepairMaxAsks) askForced(ek, forced.asks + 1);
      else {
        putForced(ek, Option.some(ForcedRepair.Overdue()));

        Option.map(Option.fromUndefinedOr(state().records.get(ek)), (record) =>
          tx.act(Act.RepairOverdue({ entity: record.entity, key: record.keyText })),
        );
      }
    }
  };

  // The heads first in the given queues that wait to be sent are woken, in mint order.
  const wakeFront = (freed: ReadonlyArray<EntityKey>) => {
    for (const lane of promotable(freed)) wake(lane);
  };

  // A ready write never stalls behind an unbound hold: a held head first in a queue it waits on,
  // whose identity has no live instance, yields (Q7).
  const yieldUnbound = (head: Head) => {
    const holders = new Set(
      keysOfHead(head).flatMap((ek) =>
        Option.toArray(
          Option.filter(
            Option.fromUndefinedOr((state().queues.get(ek) ?? [])[0]),
            (front) => front.attempt !== head.id,
          ),
        ).map((front) => front.lane),
      ),
    );

    for (const id of holders) {
      const holder = tx.world().lanes.get(id);

      if (
        holder !== undefined &&
        Phase.$is("Held")(holder.head.phase) &&
        !tx.world().incarnations.has(actorKey(holder.actor))
      )
        yieldHeld(id);
    }
  };

  // A released head whose records' forced repairs run keeps its claims until they settle (R2).
  const keep = (actor: ActorId, operation: string, head: Head) => {
    const running = head.claims.filter((c) =>
      Option.exists(
        Option.fromUndefinedOr(state().forced.get(entityKeyOf(c.entity, c.keyText))),
        ForcedRepair.$is("Asking"),
      ),
    );

    if (running.length > 0)
      set({
        ...state(),
        kept: [
          ...state().kept,
          {
            attempt: head.id,
            machine: actor.machine,
            operation,
            input: head.input,
            seq: Option.getOrElse(head.started, () => -1),
            claims: running,
          },
        ],
      });
  };

  // A record's forced repair settled: the kept claims on it go.
  const unkeep = (ek: EntityKey) =>
    set({
      ...state(),
      kept: state().kept.flatMap((k) => {
        const claims = k.claims.filter((c) => entityKeyOf(c.entity, c.keyText) !== ek);

        return claims.length === 0 ? [] : [{ ...k, claims }];
      }),
    });

  // ── lane moves.

  /**
   * A lane moved: a new head joins its record queues; a head that left frees them, after a
   * success's records are installed; a head that kept its unknown holds them and marks its records
   * uncertain; the waiters first in the queues it frees are woken.
   */
  const laneMoved = (
    lane: LaneId,
    actor: ActorId,
    operation: string,
    before: Option.Option<Head>,
    after: Option.Option<Lane>,
    ending: Option.Option<{ readonly channel: string; readonly value: unknown }>,
  ) => {
    const now = Option.map(after, (l) => l.head);
    const left = Option.filter(before, (b) => !Option.exists(now, (h) => h.id === b.id));
    const freed: Array<EntityKey> = [];

    Option.map(left, (head) => {
      Option.map(
        Option.filter(ending, (e) => e.channel === "success"),
        (e) => succeeded(actor, operation, head, e.value),
      );

      const unknown = Option.exists(ending, (e) => e.channel === "unknown");
      const letGo = Phase.$is("Held")(head.phase) || unknown;

      // An unknown released at once (bare or ignored) marks its records as a held one would, so
      // the mark it gives up next stays uncertain.
      if (unknown && !Phase.$is("Held")(head.phase)) held(lane, actor, operation, head, false);

      if (letGo) keep(actor, operation, head);

      // A head that leaves other than by its success gives its held mark up: a retry that then
      // failed leaves no mark held with no head.
      if (!Option.exists(ending, (e) => e.channel === "success")) giveUp(head);

      unsent(head, !letGo);

      // A sent head displaced to settle keeps its entries until its ending lands.
      const settling = [...tx.world().displaced.values()].some(
        (d) =>
          d.head.id === head.id &&
          (Phase.$is("OnWire")(d.head.phase) || Phase.$is("Cancelling")(d.head.phase)),
      );

      if (!settling) freed.push(...leave(head.id));
    });

    Option.map(now, (head) => {
      // A held head joined when it was made; one whose queue its forced repair released joins
      // again only when it is retried.
      if (!Phase.$is("Held")(head.phase)) join(lane, head);

      if (Phase.$is("WaitRecord")(head.phase)) yieldUnbound(head);

      if (
        Phase.$is("OnWire")(head.phase) &&
        Option.exists(before, (b) => b.id === head.id && !Phase.$is("OnWire")(b.phase))
      )
        sent(head);

      Option.map(
        Option.filter(before, (b) => b.id === head.id && !Phase.$is("Held")(b.phase)),
        () => {
          if (Phase.$is("Held")(head.phase)) {
            held(lane, actor, operation, head, true);

            for (const claim of head.claims)
              requestForced(entityKeyOf(claim.entity, claim.keyText));
          }
        },
      );
    });

    wakeFront(freed);
  };

  /**
   * A domain write succeeded: the records its output carries and its confirmations are installed,
   * positioned at its first send; each field it confirms retires older claims on it; a predicted
   * field it does not carry stays unconfirmed; its own held mark ends.
   */
  const succeeded = (actor: ActorId, operation: string, head: Head, value: unknown) => {
    const op = tx.machines.get(actor.machine)?.operations.get(operation);
    const write = op === undefined ? Option.none<DomainWrite>() : domainWriteOf(op);

    if (Option.isNone(write)) return;

    // A guarded write sent over a base a read or frame had already moved, which the server took
    // anyway, contradicts its guard: reported once.
    if (write.value.guarded && head.claims.some((c) => c.staleBase && Option.isSome(c.basedOn)))
      tx.act(Act.GuardContradicted({ operation, attempt: head.id }));

    const source: Source = {
      position: Option.getOrElse(head.started, () => tx.mintPosition()),
      kind: "write",
      repair: false,
    };

    const seq = Option.getOrElse(head.started, () => tx.world().counter);
    const carried = new Map<EntityKey, ReadonlySet<string>>();

    Option.map(write.value.output, (output) => {
      const records = Result.getOrElse(
        Result.try(() => output.records.run({ output: value, input: head.input })),
        () => [],
      );

      install(output.entity, records, source);

      for (const r of records)
        Option.map(output.entity.keyText.run(r), (text) =>
          carried.set(entityKeyOf(output.entity.id, text), new Set(Object.keys(r))),
        );
    });

    Option.map(write.value.confirms, (confirm) => {
      const confirmed = Result.getOrElse(
        Result.try(() => confirm.run({ input: head.input, output: value })),
        () => [],
      );

      for (const instruction of Array.isArray(confirmed) ? confirmed : [confirmed])
        if (Instr.$is("Delete")(instruction))
          Option.map(metaOf(instruction.entity), (meta) =>
            tombstone(meta, instruction.key, instruction.version, source),
          );
    });

    for (const claim of head.claims) {
      const ek = entityKeyOf(claim.entity, claim.keyText);
      const record = state().records.get(ek);

      if (record === undefined || !EntityRecord.$is("Present")(record)) continue;

      const fields = new Map(record.fields);
      const unconfirmed = new Map(record.unconfirmed);
      const has = carried.get(ek) ?? new Set<string>();

      for (const name of claim.fields) {
        const field = fields.get(name);

        if (has.has(name) && field !== undefined)
          fields.set(name, { ...field, settled: Math.max(field.settled, seq + 1) });
        else if (!has.has(name)) unconfirmed.set(name, tx.world().counter);
      }

      Option.map(metaOf(claim.entity), (meta) =>
        putRecord(ek, meta, Option.some({ ...record, fields, unconfirmed })),
      );

      // A predicted field the success does not carry stays unconfirmed until a read confirms it.
      if (claim.fields.some((name) => !has.has(name))) confirmRead(ek);
    }

    // The success proves the marks already quiet; the given-up marks it then quiets wait for a
    // later proof (one landing moves a mark once, MarkTable).
    for (const claim of head.claims)
      prove(entityKeyOf(claim.entity, claim.keyText), Option.some(op?.contract ?? operation));

    // A later success carrying every field of a given-up mark makes it quiet.
    for (const [ek, has] of carried)
      putMarks(
        ek,
        marksOf(ek).map((m) =>
          EntityMark.$is("Held")(m) &&
          m.attempt !== head.id &&
          Option.isSome(m.givenUpAt) &&
          m.fields.every((f) => has.has(f))
            ? quieted(m)
            : m,
        ),
      );

    clearMark(head);
  };

  // ── boot.

  /**
   * The boot's saved entity records, each resolved by the reference table (`EntityRefRows`): a
   * record whose key, envelope or entity is not read, a tombstone of an entity with no version, or a
   * held record naming a key field is removed; a field that is not declared or does not decode is
   * dropped alone, a version under no declared name is none, and a held record left with no field
   * is removed. A record the boot changed is saved as it now stands; it starts unheld.
   */
  const installSaved = (stored: ReadonlyMap<string, string>) => {
    const discard = (key: string, reported: boolean) => {
      persistence.saveEntry(key, Option.none());

      if (reported)
        tx.act(
          Act.Reported({
            code: "EntityDiscarded",
            record: Option.some(key),
            reason: "no field read",
          }),
        );
    };

    const put = (ek: EntityKey, record: EntityRecord) =>
      set({ ...state(), records: new Map(state().records).set(ek, record) });

    for (const [key, text] of stored) {
      if (!isEntityRecordKey(key)) continue;

      const at = entityOfKey(key);
      const saved = savedEntityOf(text);

      if (Option.isNone(at) || Option.isNone(saved)) {
        discard(key, false);

        continue;
      }

      const { meta, keyText, keyValues } = at.value;
      const ek = entityKeyOf(meta.id, keyText);
      const body = saved.value;

      if (body._tag === "Tombstone") {
        Option.match(
          Option.flatMap(meta.version, (v) => decodeField(meta, v, body.version)),
          {
            onNone: () => discard(key, false),
            onSome: (version) =>
              put(
                ek,
                EntityRecord.Tombstone({
                  entity: meta.id,
                  keyText,
                  key: keyValues,
                  version: Option.some(version),
                  position: 0,
                }),
              ),
          },
        );

        continue;
      }

      if (Object.keys(body.fields).some((name) => meta.primaryKey.includes(name))) {
        discard(key, true);

        continue;
      }

      const fields = new Map<string, ConfirmedField>();
      const dropped: Array<string> = [];

      for (const [name, field] of Object.entries(body.fields)) {
        const value = meta.valueFields.includes(name)
          ? decodeField(meta, name, field.value)
          : Option.none();

        if (Option.isNone(value)) {
          dropped.push(name);

          continue;
        }

        const version = Option.flatMap(Option.fromUndefinedOr(field.version), (ver) =>
          Option.flatMap(meta.version, (v) => decodeField(meta, v, ver)),
        );

        fields.set(name, {
          value: value.value,
          version,
          position: 0,
          settled: -1,
          contested: Option.none(),
        });
      }

      if (dropped.length > 0)
        tx.act(
          Act.Reported({
            code: "FieldDropped",
            record: Option.some(key),
            reason: `dropped ${dropped.join(", ")}`,
          }),
        );

      if (fields.size === 0 && meta.valueFields.length > 0) {
        discard(key, true);

        continue;
      }

      const record = EntityRecord.Present({
        entity: meta.id,
        keyText,
        key: keyValues,
        fields,
        unconfirmed: new Map(),
        foreignAt: -1,
      });

      if (dropped.length > 0) putRecord(ek, meta, Option.some(record));
      else put(ek, record);
    }
  };

  // A saved record's key read back: its entity and key values, when a domain declares the entity.
  const entityOfKey = (stored: string) =>
    Option.flatMap(parseEntityKey(stored, [...registry().entities.keys()]), ({ entity, text }) =>
      Option.flatMap(metaOf(entity), (meta) =>
        Option.map(Schema.decodeUnknownOption(meta.key)(text), (keyValues) => ({
          meta,
          keyText: text,
          keyValues,
        })),
      ),
    );

  /**
   * A boot restored a held head: its records are marked uncertain, its prediction not shown, and
   * one forced repair is asked per record.
   */
  const restoredHeld = (lane: LaneId, actor: ActorId, operation: string, head: Head) => {
    held(lane, actor, operation, head, false);
    join(lane, head);

    for (const claim of head.claims) requestForced(entityKeyOf(claim.entity, claim.keyText));
  };

  // ── listen frames and gaps (`ListenTable`).

  /**
   * A domain listen's frame, in the step it lands, positioned there: its delta, row or delete
   * judged as any answer. A mapper that throws drops the whole batch; a delta of a versioned
   * entity without its version is dropped alone.
   */
  // FLOW_STATE_ALLOW_UNKNOWN: a stream item is the contract's own, mapped by the listen.
  const listenFrame = (listen: DomainListen, _input: Values, item: unknown) => {
    const invalid = () =>
      tx.act(
        Act.InvalidUpdate({
          actor: { machine: STORE, name: listen.domain },
          store: Option.some(`${listen.domain}:${listen.entry}`),
          operation: listen.entry,
        }),
      );

    const mapped = Result.try(() => listen.map.run(item));

    if (Result.isFailure(mapped)) {
      invalid();
      tx.act(Act.Defect());

      return;
    }

    const source: Source = { position: tx.mintPosition(), kind: "frame", repair: false };

    for (const instruction of Array.isArray(mapped.success) ? mapped.success : [mapped.success]) {
      const meta = metaOf(instruction.entity);

      if (Option.isNone(meta)) {
        invalid();

        continue;
      }

      Instr.$match(instruction, {
        Delta: ({ key, fields }) => {
          const missing = Option.exists(meta.value.version, (v) => fields[v] === undefined);

          if (missing) {
            tx.act(
              Act.VersionRequiredOnDelta({
                entity: meta.value.id,
                key: Option.getOrElse(meta.value.keyText.run(key), () => ""),
              }),
            );
            invalid();

            return;
          }

          applyFrame(meta.value, { ...key, ...fields }, source);
        },
        Row: ({ record }) => applyFrame(meta.value, withOmitted(meta.value, record), source),
        Delete: ({ key, version }) => tombstone(meta.value, key, version, source),
        Patch: () => invalid(),
      });
    }
  };

  // A frame's record, unless it is doubted against a sent write not yet echoed.
  const applyFrame = (meta: EntityMeta, record: Values, source: Source) =>
    Option.map(meta.keyText.run(record), (text) => {
      if (echoed(meta, entityKeyOf(meta.id, text), record)) install(meta, [record], source);
    });

  // A whole row confirms its omitted optional fields absent: each is installed as undefined.
  const withOmitted = (meta: EntityMeta, row: Values): Values => ({
    ...Object.fromEntries(
      [...meta.optional].filter((f) => !Object.hasOwn(row, f)).map((f) => [f, undefined]),
    ),
    ...row,
  });

  // Whether a listen covers a record: its entity is listened and its filter does not rule it out.
  const covers = (listen: DomainListen, input: Values, entity: string, record: Values) =>
    listen.entities.some((e) => e.id === entity) &&
    Option.match(listen.covers, {
      onNone: () => true,
      onSome: (where) => evalWhere(where, readerOf(Option.some(record)), input) !== "No",
    });

  /**
   * A domain listen's gap: an Unproven, Lost or Reset gap marks the covered records' non-key
   * fields unconfirmed until a read asked after it lands; End and Release mark nothing. Every gap
   * invalidates the answers that hold a covered record: one with subscribers asks again, the rest
   * are stale.
   */
  const listenGap = (
    listen: DomainListen,
    input: Values,
    kind: "Unproven" | "Lost" | "Reset" | "End" | "Release",
  ) => {
    const MARKS = { Unproven: true, Lost: true, Reset: true, End: false, Release: false } as const;
    const at = tx.mintPosition();

    if (MARKS[kind])
      for (const [ek, record] of state().records) {
        const values = valuesOf(record);

        if (Option.isNone(values) || !EntityRecord.$is("Present")(record)) continue;

        const meta = metaOf(record.entity);

        if (Option.isNone(meta) || !covers(listen, input, record.entity, values.value)) continue;

        putRecord(
          ek,
          meta.value,
          Option.some({
            ...record,
            unconfirmed: new Map([
              ...record.unconfirmed,
              ...meta.value.valueFields.map((f) => [f, at] as const),
            ]),
          }),
        );
      }

    for (const key of answersHolding((_, read, r) => covers(listen, input, read.entity.id, r)))
      invalidate(key);
  };

  /**
   * An identity forgotten: each of its domain lanes is let go, its marks given up and never
   * deleted, its queues freed and their waiters woken.
   */
  const forgotten = (id: LaneId, lane: Lane) => {
    giveUp(lane.head);
    unsent(lane.head, false);

    // A head on the wire keeps its entries until its answer lands.
    const phase = lane.head.phase;

    if (Phase.$is("OnWire")(phase) || Phase.$is("Cancelling")(phase))
      set({ ...state(), settling: new Map(state().settling).set(phase.call, { id, lane }) });
    else wakeFront(leave(lane.head.id));
  };

  /**
   * A forgotten identity's sent head answered: the store moves as for any ending, and frees its
   * queues. Returns whether the call was one.
   */
  // FLOW_STATE_ALLOW_UNKNOWN: a call's value is the contract's own.
  const forgottenAnswered = (
    call: CallId,
    ending: { readonly channel: string; readonly value: unknown },
  ) => {
    const sent = state().settling.get(call);

    if (sent === undefined) return false;

    const settling = new Map(state().settling);
    settling.delete(call);
    set({ ...state(), settling });

    const { id, lane } = sent;

    laneMoved(
      id,
      lane.actor,
      lane.operation,
      Option.some(lane.head),
      Option.none(),
      Option.some(ending),
    );

    return true;
  };

  // ── collection (`entityGcTime`).

  // The records an answer, a claim, a queue, a mark, a forced repair or a doubt holds.
  const heldRecords = () => {
    const held = new Set<EntityKey>();
    const s = state();

    for (const key of [
      ...s.queues.keys(),
      ...s.marks.keys(),
      ...s.forced.keys(),
      ...s.unechoed.keys(),
    ])
      held.add(key);

    for (const kept of s.kept)
      for (const c of kept.claims) held.add(entityKeyOf(c.entity, c.keyText));

    for (const lane of tx.world().lanes.values())
      for (const c of lane.head.claims) held.add(entityKeyOf(c.entity, c.keyText));

    for (const { lane } of s.settling.values())
      for (const c of lane.head.claims) held.add(entityKeyOf(c.entity, c.keyText));

    answersHolding((ek) => {
      held.add(ek);

      return false;
    });

    return held;
  };

  /**
   * The step ended: a record that lost its last holder starts its collection clock, and one held
   * again stops it. Judged only when the step changed the store or the entries.
   */
  const stepEnds = (before: World) => {
    const world = tx.world();

    if (
      world.entityStore === before.entityStore &&
      world.entries === before.entries &&
      world.lanes === before.lanes
    )
      return;

    const held = heldRecords();
    const unheld = new Map(state().unheld);
    const now = tx.env.now;
    const gc = Duration.toMillis(RuntimeDefaults.entityGcTime);

    for (const ek of state().records.keys())
      if (held.has(ek)) {
        if (unheld.delete(ek)) tx.clearAlarm(Alarm.CollectEntity({ record: ek }));
      } else if (!unheld.has(ek)) {
        unheld.set(ek, now);
        tx.setAlarm(Alarm.CollectEntity({ record: ek }), now + gc);
      }

    for (const ek of unheld.keys())
      if (!state().records.has(ek)) {
        unheld.delete(ek);
        tx.clearAlarm(Alarm.CollectEntity({ record: ek }));
      }

    if (
      unheld.size !== state().unheld.size ||
      [...unheld].some(([k, v]) => state().unheld.get(k) !== v)
    )
      set({ ...state(), unheld });
  };

  /**
   * A record's collection came due: one still unheld is removed, with its saved record.
   */
  const collectDue = (record: string) => {
    const ek = record as EntityKey;
    const stored = state().records.get(ek);

    if (stored === undefined || !state().unheld.has(ek)) return;

    const unheld = new Map(state().unheld);
    unheld.delete(ek);
    set({ ...state(), unheld });
    Option.map(metaOf(stored.entity), (meta) => putRecord(ek, meta, Option.none()));
  };

  return {
    stepEnds,
    collectDue,
    install,
    readSettled,
    requestDropped,
    settled,
    listenFrame,
    listenGap,
    forgotten,
    forgottenAnswered,
    claimsFor,
    first,
    rebased,
    laneMoved,
    installSaved,
    restoredHeld,
  };
};

/**
 * The entity store's functions on one step.
 */
export type EntityStore = ReturnType<typeof makeEntityStore>;
