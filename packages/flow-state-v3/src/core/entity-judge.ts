import { Option, Result } from "effect";
import type { Values } from "./compiled.ts";
import type { DomainRead, EntityMeta } from "./entity-meta.ts";
import {
  type ConfirmedField,
  EntityRecord,
  type EntityKey,
  entityKeyOf,
  savedEntityText,
} from "./entity-record.ts";
import { type Delta, type Source, type StoreContext, versionIn } from "./entity-store-context.ts";
import { compareEntityVersion, schemaEquivalent } from "./entity-version.ts";
import { compareByOrder } from "./entity-pages.ts";
import type { EntryKey } from "./entry-view.ts";
import { Act } from "./evidence-of.ts";

/**
 * What the record judge asks of the other tables' owners: a record that changed proves quiet
 * marks, a placed record settles forced repairs, a base change repairs the answers it affects, and
 * a contest asks the answers carrying it again.
 */
export type JudgePorts = {
  readonly prove: (ek: EntityKey, success: Option.Option<string>) => void;
  readonly placed: (eks: ReadonlyArray<EntityKey>, asked: number) => void;
  readonly deltasLanded: (deltas: ReadonlyArray<Delta>, source: Source) => void;
  readonly repairHolding: (eks: ReadonlyArray<EntityKey>, source: Source) => void;
};

// One field's judgement: what the store keeps, whether the answer was stale, and whether it
// opened a contest.
type Judged = {
  readonly field: Option.Option<ConfirmedField>;
  readonly stale: boolean;
  readonly contested: boolean;
};

const judged = (field: Option.Option<ConfirmedField>, stale: boolean) => ({
  field,
  stale,
  contested: false,
});

/**
 * The owner of `World.entityStore.records` and `serverRanked` (`EntityVersionJudge`): every answer,
 * frame and success is judged here field by field, and every other write to a record (a boot's
 * restore, a success's settlement, a gap's doubt, a forced repair's drop, collection) goes through
 * this module.
 */
export const makeEntityJudge = (ctx: StoreContext, ports: JudgePorts) => {
  const { tx, persistence, state, set, stale, valuesOf, baseVersionOf } = ctx;
  const { prove, placed, deltasLanded, repairHolding } = ports;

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

  // An equal version: a contest open is settled only by an answer asked after it; an equivalent
  // value keeps the latest position; a differing one opens a contest.
  // FLOW_STATE_ALLOW_UNKNOWN: a field's value is the answer's own.
  const equalVersion = (
    meta: EntityMeta,
    keyText: string,
    name: string,
    s: ConfirmedField,
    value: unknown,
    source: Source,
    applied: Option.Option<ConfirmedField>,
  ) => {
    if (Option.isSome(s.contested)) {
      const settling = source.kind !== "frame" && source.position >= s.contested.value;

      return judged(settling ? applied : Option.some(s), false);
    }

    if (schemaEquivalent(value, s.value))
      return judged(Option.some({ ...s, position: Math.max(s.position, source.position) }), false);

    tx.act(Act.ContestedField({ entity: meta.id, key: keyText, field: name }));

    return {
      field: Option.some({ ...s, contested: Option.some(tx.mintPosition()) }),
      stale: false,
      contested: true,
    };
  };

  // One field judged against what the store holds: applied, kept, or a contest opened.
  // FLOW_STATE_ALLOW_UNKNOWN: a field's value and version are the answer's own.
  const judgeField = (
    meta: EntityMeta,
    keyText: string,
    name: string,
    stored: Option.Option<ConfirmedField>,
    value: unknown,
    version: unknown,
    source: Source,
  ) => {
    const applied = (settled: number) =>
      Option.some({
        value,
        version: Option.fromUndefinedOr(version),
        position: source.position,
        settled,
        contested: Option.none(),
      });

    if (Option.isNone(stored)) return judged(applied(-1), false);

    const s = stored.value;
    const order = compareEntityVersion(version, Option.getOrUndefined(s.version));

    const BY_ORDER = {
      Greater: () => judged(applied(s.settled), false),
      Lower: () => judged(stored, true),
      Equal: () => equalVersion(meta, keyText, name, s, value, source, applied(s.settled)),
      Incomparable: () =>
        source.position < s.position ? judged(stored, true) : judged(applied(s.settled), false),
    } as const satisfies Record<typeof order, () => Judged>;

    return BY_ORDER[order]();
  };

  // A tombstone blocks an answer that is not past it: by version for a versioned entity whose
  // tombstone names one, else by position.
  // FLOW_STATE_ALLOW_UNKNOWN: a record's version is the answer's own.
  const resurrects = (meta: EntityMeta, tomb: EntityRecord, version: unknown, source: Source) =>
    EntityRecord.$match(tomb, {
      Present: () => true,
      Tombstone: (t) =>
        Option.isSome(meta.version) && Option.isSome(t.version)
          ? compareEntityVersion(version, t.version.value) === "Greater"
          : source.position > t.position,
    });

  // Each value field an answer carries, judged against the record's stored fields.
  // FLOW_STATE_ALLOW_UNKNOWN: a record's version is the answer's own.
  const judgeFields = (
    meta: EntityMeta,
    keyText: string,
    stored: ReadonlyMap<string, ConfirmedField>,
    record: Values,
    version: unknown,
    source: Source,
  ) => {
    const fields = new Map(stored);
    let anyStale = false;
    let anyContest = false;
    let anyChange = false;

    for (const name of meta.valueFields.filter((n) => Object.hasOwn(record, n))) {
      const was = fields.get(name);

      const j = judgeField(
        meta,
        keyText,
        name,
        Option.fromUndefinedOr(was),
        record[name],
        version,
        source,
      );

      anyStale ||= j.stale;
      anyContest ||= j.contested;

      Option.map(
        Option.filter(j.field, (f) => f !== was),
        (f) => {
          anyChange ||= !schemaEquivalent(was?.value, f.value);
          fields.set(name, f);
        },
      );
    }

    return { fields, anyStale, anyContest, anyChange };
  };

  // A field unconfirmed since a position is confirmed by a read or write asked after it; a frame
  // confirms nothing.
  const confirmedBy = (unconfirmed: ReadonlyMap<string, number>, record: Values, source: Source) =>
    new Map(
      [...unconfirmed].filter(
        ([name, since]) =>
          source.kind === "frame" || !Object.hasOwn(record, name) || source.position <= since,
      ),
    );

  // A record the store did not hold enters from absent, whoever saw it first (`ResponseKindTable`).
  const changes = (held: boolean, judgedFields: { readonly anyChange: boolean }) =>
    held ? judgedFields.anyChange : true;

  // A contest, or a read older than what the store holds, reaches the answers carrying the record
  // (`ResponseKindTable`); a frame's Lower answer reaches none.
  const asksAgain = (
    judgedFields: { readonly anyContest: boolean; readonly anyStale: boolean },
    source: Source,
  ) => judgedFields.anyContest || (judgedFields.anyStale && source.kind === "read");

  // One record of an answer judged and installed; returns its delta when its fields changed and
  // whether it opened a contest.
  const installOne = (meta: EntityMeta, keyText: string, record: Values, source: Source) => {
    const ek = entityKeyOf(meta.id, keyText);
    const before = state().records.get(ek);
    const version = versionIn(meta, record);

    if (before !== undefined && !resurrects(meta, before, version, source)) {
      stale(meta, keyText);

      return { delta: Option.none<Delta>(), contested: false };
    }

    const present =
      before !== undefined && EntityRecord.$is("Present")(before) ? before : undefined;

    const judgedFields = judgeFields(
      meta,
      keyText,
      present?.fields ?? new Map(),
      record,
      version,
      source,
    );

    if (judgedFields.anyStale) stale(meta, keyText);

    const versionMoved = Option.exists(
      meta.version,
      (v) => !schemaEquivalent(present?.fields.get(v)?.value, judgedFields.fields.get(v)?.value),
    );

    const foreignAt =
      versionMoved && source.kind !== "write" ? tx.mintPosition() : (present?.foreignAt ?? -1);

    putRecord(
      ek,
      meta,
      Option.some(
        EntityRecord.Present({
          entity: meta.id,
          keyText,
          key: Object.fromEntries(meta.primaryKey.map((k) => [k, record[k]])),
          fields: judgedFields.fields,
          unconfirmed: confirmedBy(present?.unconfirmed ?? new Map(), record, source),
          foreignAt,
        }),
      ),
    );

    prove(ek, Option.none());

    const delta = Option.some({
      entity: meta.id,
      ek,
      before: valuesOf(Option.fromUndefinedOr(before)),
      after: valuesOf(Option.fromUndefinedOr(state().records.get(ek))),
    });

    return {
      delta: Option.filter(delta, () => changes(present !== undefined, judgedFields)),
      contested: asksAgain(judgedFields, source),
    };
  };

  /**
   * Records an answer carries, judged and installed field by field (`EntityVersionJudge`): a newer
   * version applies, an older one is Stale, an equal one with a differing value opens a contest,
   * and an unversioned field by its position. A tombstone blocks what is not past it.
   */
  const install = (meta: EntityMeta, records: ReadonlyArray<Values>, source: Source) => {
    const deltas: Array<Delta> = [];
    const contests: Array<EntityKey> = [];

    for (const record of records)
      Option.map(meta.keyText.run(record), (keyText) => {
        const one = installOne(meta, keyText, record, source);

        Option.map(one.delta, (d) => deltas.push(d));

        if (one.contested) contests.push(entityKeyOf(meta.id, keyText));
      });

    deltasLanded(deltas, source);

    if (contests.length > 0) repairHolding(contests, source);
  };

  // A confirmed delete: a tombstone at its version or position, which a versioned entity keeps.
  // FLOW_STATE_ALLOW_UNKNOWN: a delete's version is the answer's own.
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

    deltasLanded(
      [
        {
          entity: meta.id,
          ek,
          before: valuesOf(Option.fromUndefinedOr(before)),
          after: Option.none(),
        },
      ],
      source,
    );
  };

  /**
   * A domain read's answer landed: its records installed, asked at `asked`; each record it places
   * settles a forced repair and quiets a given-up mark asked before it. A `.gone` failure of a
   * `.byKey` read leaves a tombstone at the read's position, which places its record too.
   */
  // FLOW_STATE_ALLOW_UNKNOWN: a lookup's output is the contract's own.
  const readLanded = (
    read: DomainRead,
    input: Values,
    output: unknown,
    asked: number,
    repair: boolean,
    answer: Option.Option<EntryKey>,
  ) => {
    const records = Result.try(() => read.records.run({ output, input }));

    if (Result.isFailure(records)) return;

    checkOrder(read, records.success);
    install(read.entity, records.success, { position: asked, kind: "read", repair, answer });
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

  const readFailed = (
    read: DomainRead,
    input: Values,
    reason: string,
    asked: number,
    repair: boolean,
    answer: Option.Option<EntryKey>,
  ) => {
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
                repair,
                answer,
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
   * A success settles what it carried and leaves what it did not unconfirmed: each claimed field
   * it carries is settled past `seq`, each it does not stays unconfirmed. Returns whether a claimed
   * field went uncarried.
   */
  const settleClaim = (
    ek: EntityKey,
    claimed: ReadonlyArray<string>,
    carried: ReadonlySet<string>,
    seq: number,
  ) => {
    const record = state().records.get(ek);

    if (record === undefined || !EntityRecord.$is("Present")(record)) return false;

    const fields = new Map(record.fields);
    const unconfirmed = new Map(record.unconfirmed);

    for (const name of claimed) {
      const field = fields.get(name);

      if (!carried.has(name)) unconfirmed.set(name, tx.world().counter);
      else if (field !== undefined)
        fields.set(name, { ...field, settled: Math.max(field.settled, seq + 1) });
    }

    Option.map(ctx.metaOf(record.entity), (meta) =>
      putRecord(ek, meta, Option.some({ ...record, fields, unconfirmed })),
    );

    return claimed.some((name) => !carried.has(name));
  };

  // A forced repair with no carrier drops the fields its held predictions touched.
  const dropFields = (ek: EntityKey, touched: ReadonlySet<string>) => {
    const record = state().records.get(ek);

    if (record !== undefined && EntityRecord.$is("Present")(record))
      Option.map(ctx.metaOf(record.entity), (meta) =>
        putRecord(
          ek,
          meta,
          Option.some({
            ...record,
            fields: new Map([...record.fields].filter(([name]) => !touched.has(name))),
          }),
        ),
      );
  };

  // A gap doubts a covered record: every value field unconfirmed from `at`.
  const unconfirm = (ek: EntityKey, at: number) => {
    const record = state().records.get(ek);

    if (record !== undefined && EntityRecord.$is("Present")(record))
      Option.map(ctx.metaOf(record.entity), (meta) =>
        putRecord(
          ek,
          meta,
          Option.some({
            ...record,
            unconfirmed: new Map([
              ...record.unconfirmed,
              ...meta.valueFields.map((f) => [f, at] as const),
            ]),
          }),
        ),
      );
  };

  // A boot's record: saved as it now stands when the boot changed it, else only held.
  const restore = (ek: EntityKey, meta: EntityMeta, record: EntityRecord, changed: boolean) => {
    if (changed) putRecord(ek, meta, Option.some(record));
    else set({ ...state(), records: new Map(state().records).set(ek, record) });
  };

  // A record collected: removed with its saved record.
  const remove = (ek: EntityKey) =>
    Option.map(
      Option.flatMap(Option.fromUndefinedOr(state().records.get(ek)), (r) => ctx.metaOf(r.entity)),
      (meta) => putRecord(ek, meta, Option.none()),
    );

  return {
    install,
    tombstone,
    readLanded,
    readFailed,
    settleClaim,
    dropFields,
    unconfirm,
    restore,
    remove,
  };
};

/**
 * The record judge's functions on one step.
 */
export type EntityJudge = ReturnType<typeof makeEntityJudge>;
