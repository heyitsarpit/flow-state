import { Option, Predicate, Result, Schema, Struct } from "effect";
import type { Compiled, Operation, Values } from "./compiled.ts";
import type {
  DomainListen,
  DomainRead,
  DomainWrite,
  EntityMeta,
  OrderSpec,
} from "./entity-meta.ts";
import { entryKeyOf } from "./entry-view.ts";
import { DomainEntry, FieldPatch, Instruction } from "./entity-meta.ts";
import {
  type Claim,
  type ConfirmedField,
  EntityMark,
  EntityRecord,
  entityKeyOf,
  type EntityKey,
} from "./entity-record.ts";
import { evalWhere, fieldsRead } from "./entity-eval.ts";
import { makeFreezer } from "./frozen.ts";
import { StreamPhase, StreamTarget } from "./stream-world.ts";
import { byCodeUnits, type Lane, Phase, type World } from "./world.ts";

/**
 * Every domain entry an app's machines bind, read once per build: entities by id, reads by
 * contract and by domain entry, writes and listens by contract.
 */
export type Registry = {
  readonly entities: ReadonlyMap<string, EntityMeta>;
  readonly readOps: ReadonlyMap<string, { readonly machine: string; readonly operation: string }>;
  readonly reads: ReadonlyMap<string, DomainRead>;
  readonly readsByEntry: ReadonlyMap<string, ReadonlyMap<string, DomainRead>>;
  readonly writes: ReadonlyMap<string, DomainWrite>;
  readonly listens: ReadonlyMap<string, DomainListen>;
};

const registries = new WeakMap<ReadonlyMap<string, Compiled>, Registry>();

/**
 * The domain entries a build's machines bind.
 */
export const registryOf = (machines: ReadonlyMap<string, Compiled>) => {
  const known = registries.get(machines);

  if (known !== undefined) return known;

  const entities = new Map<string, EntityMeta>();
  const reads = new Map<string, DomainRead>();
  const readsByEntry = new Map<string, Map<string, DomainRead>>();
  const writes = new Map<string, DomainWrite>();
  const listens = new Map<string, DomainListen>();
  const readOps = new Map<string, { readonly machine: string; readonly operation: string }>();

  for (const compiled of machines.values())
    for (const op of compiled.operations.values())
      Option.map(op.domain, (entry) =>
        DomainEntry.$match(entry, {
          Read: ({ read }) => {
            if (!readOps.has(read.contract))
              readOps.set(read.contract, { machine: compiled.id, operation: op.name });
            entities.set(read.entity.id, read.entity);
            reads.set(read.contract, read);
            readsByEntry.set(
              read.domain,
              new Map(readsByEntry.get(read.domain)).set(read.entry, read),
            );
          },
          Write: ({ write }) => {
            for (const e of write.entities) entities.set(e.id, e);
            writes.set(write.contract, write);
          },
          Listen: ({ listen }) => {
            for (const e of listen.entities) entities.set(e.id, e);
            listens.set(listen.contract, listen);
          },
        }),
      );

  const registry: Registry = { entities, readOps, reads, readsByEntry, writes, listens };
  registries.set(machines, registry);

  return registry;
};

/**
 * The domain write an operation binds, when a domain bound it as one.
 */
export const domainWriteOf = (op: Operation) =>
  Option.flatMap(op.domain, (entry) =>
    DomainEntry.$is("Write")(entry) ? Option.some(entry.write) : Option.none(),
  );

const asInstructions = (value: unknown) =>
  (Array.isArray(value) ? value : [value]).filter(Instruction.$is("Patch") as never).length >= 0
    ? ((Array.isArray(value) ? value : [value]) as ReadonlyArray<Instruction>)
    : [];

const noInstructions: ReadonlyArray<Instruction> = [];

/**
 * What a domain write predicts for an input: its instructions, or the slot that threw.
 */
export const predictionsOf = (write: DomainWrite, input: Values) =>
  Option.match(write.predicts, {
    onNone: () => Result.succeed(noInstructions),
    onSome: (slot) =>
      Result.try({
        try: () => asInstructions(slot.run({ input })),
        catch: () => slot.slot,
      }),
  });

/**
 * One live claim on a record as the overlay folds it: its mint position, the write's input and
 * instructions, and whether its prediction still shows.
 */
export type OverlayClaim = {
  readonly seq: number;
  readonly input: Values;
  readonly instructions: ReadonlyArray<Instruction>;
  readonly predicting: boolean;
  readonly claim: Option.Option<Claim>;
};

const freeze = makeFreezer();

// Whether a head's prediction shows: every phase but Held, and a Held head while its mark says so.
const predictingHead = (world: World, ek: EntityKey, lane: Lane) =>
  Phase.$match(lane.head.phase, {
    Acknowledging: () => true,
    Unsent: () => true,
    WaitRecord: () => true,
    Withdrawing: () => true,
    Recapturing: () => false,
    Resending: () => false,
    OnWire: () => lane.head.retryCount === 0,
    Cancelling: () => true,
    Held: () =>
      (world.entityStore.marks.get(ek) ?? []).some(
        (m) => EntityMark.$is("Held")(m) && m.attempt === lane.head.id && m.predicting,
      ),
  });

/**
 * The live claims on a record, by mint position: each lane head that claims it, and each commit
 * queued behind a domain write's head, a draft that predicts and holds no claim.
 */
export const claimsOn = (
  world: World,
  machines: ReadonlyMap<string, Compiled>,
  meta: EntityMeta,
  ek: EntityKey,
) => {
  const found: Array<OverlayClaim> = [];

  for (const lane of world.lanes.values()) {
    const op = machines.get(lane.actor.machine)?.operations.get(lane.operation);
    const write = op === undefined ? Option.none<DomainWrite>() : domainWriteOf(op);

    if (Option.isNone(write)) continue;

    const touches = (instructions: ReadonlyArray<Instruction>) =>
      instructions.some((i) => instructionKeys(meta, i).includes(ek));

    const claim = Option.fromUndefinedOr(
      lane.head.claims.find((c) => entityKeyOf(c.entity, c.keyText) === ek),
    );

    if (Option.isSome(claim)) {
      const predicted = Result.getOrElse(predictionsOf(write.value, lane.head.input), () => []);

      found.push({
        seq: Option.getOrElse(lane.head.started, () => -1),
        input: lane.head.input,
        instructions: predicted,
        predicting: predictingHead(world, ek, lane),
        claim,
      });
    }

    for (const q of lane.queue) {
      const predicted = Result.getOrElse(predictionsOf(write.value, q.input), () => []);

      if (touches(predicted))
        found.push({
          seq: q.seq,
          input: q.input,
          instructions: predicted,
          predicting: true,
          claim: Option.none(),
        });
    }
  }

  for (const kept of world.entityStore.kept) {
    const claim = Option.fromUndefinedOr(
      kept.claims.find((c) => entityKeyOf(c.entity, c.keyText) === ek),
    );

    const op = machines.get(kept.machine)?.operations.get(kept.operation);
    const write = op === undefined ? Option.none<DomainWrite>() : domainWriteOf(op);

    if (Option.isSome(claim) && Option.isSome(write))
      found.push({
        seq: kept.seq,
        input: kept.input,
        instructions: Result.getOrElse(predictionsOf(write.value, kept.input), () => []),
        predicting: true,
        claim,
      });
  }

  return found.toSorted((a, b) => a.seq - b.seq);
};

/**
 * The records an instruction names, by their keys in the store.
 */
export const instructionKeys = (meta: EntityMeta, instruction: Instruction) => {
  if (instruction.entity !== meta.id) return [];

  const keys = Instruction.$match(instruction, {
    Patch: ({ keys: ks }) => ks,
    Delete: ({ key }) => [key],
    Delta: ({ key }) => [key],
    Row: ({ record }) => [record],
  });

  return keys.flatMap((k) =>
    Option.toArray(Option.map(meta.keyText.run(k), (text) => entityKeyOf(meta.id, text))),
  );
};

/**
 * A record as a view reads it: its fields with their statuses, or a deleted record.
 */
export type RecordViewOf = Data;

type Data = Readonly<Record<string, unknown>>;

// Whether a live listen session covers a record with a filter that reads none of the given
// fields: a quiet doubt on them is hidden while it watches.
const watched = (
  world: World,
  machines: ReadonlyMap<string, Compiled>,
  meta: EntityMeta,
  record: Values,
  fields: ReadonlyArray<string>,
) =>
  [...world.streams.values()].some((session) => {
    if (!StreamPhase.$is("Live")(session.phase) || !StreamTarget.$is("ActorHolder")(session.target))
      return false;

    const op = machines.get(session.target.actor.machine)?.operations.get(session.operation);
    const entry = op === undefined ? Option.none<DomainEntry>() : op.domain;

    return Option.exists(
      Option.filter(entry, DomainEntry.$is("Listen")),
      ({ listen }) =>
        listen.entities.some((e) => e.id === meta.id) &&
        Option.match(listen.covers, {
          onNone: () => true,
          onSome: (where) =>
            ![...fieldsRead(where)].some((f) => fields.includes(f)) &&
            evalWhere(
              where,
              (f) => (Object.hasOwn(record, f) ? Option.some(record[f]) : Option.none()),
              session.input,
            ) === "Yes",
        }),
    );
  });

/**
 * A record's view at a world: confirmed fields with live predictions folded over them in mint
 * order, and each field's status; a deleted record's mark; undefined for a record the store does
 * not hold.
 *
 * **Details**
 *
 * With no pick, every field shows, the key's included; with a pick, the picked fields and `key`.
 * A restored or forced-repaired held claim shows the confirmed value, uncertain and unconfirmed.
 */
export const recordView = (
  world: World,
  machines: ReadonlyMap<string, Compiled>,
  entityId: string,
  key: Values,
  pick: Option.Option<ReadonlyArray<string>>,
) => {
  const meta = registryOf(machines).entities.get(entityId);

  if (meta === undefined) return undefined;

  const keyText = meta.keyText.run(key);

  if (Option.isNone(keyText)) return undefined;

  const ek = entityKeyOf(meta.id, keyText.value);
  const record = world.entityStore.records.get(ek);
  const claims = claimsOn(world, machines, meta, ek);
  const marks = world.entityStore.marks.get(ek) ?? [];
  const uncertain = marks.some(EntityMark.$is("Held"));

  const deletedByClaim = claims.some(
    (c) =>
      c.predicting &&
      c.instructions.some(
        (i) => Instruction.$is("Delete")(i) && instructionKeys(meta, i).includes(ek),
      ),
  );

  if (deletedByClaim || (record !== undefined && EntityRecord.$is("Tombstone")(record)))
    return { _tag: "Deleted", uncertain };

  // A record the store does not hold reads as nothing, and a patch over it shows nothing until its
  // base lands; a mark on it shows its key, uncertain, every other field missing.
  if (record === undefined && marks.length === 0) return undefined;

  const present = record;
  const keyValues = present?.key ?? Object.fromEntries(meta.primaryKey.map((k) => [k, key[k]]));
  const fields = present?.fields ?? new Map<string, ConfirmedField>();

  const values: Record<string, unknown> = Object.fromEntries(
    meta.primaryKey.map((k) => [k, keyValues[k]]),
  );

  for (const [name, field] of fields) values[name] = field.value;

  const predicted = new Set<string>();
  const uncomputed = new Set<string>();
  const unconfirmed = new Set<string>(present?.unconfirmed.keys() ?? []);

  for (const claim of present === undefined ? [] : claims) {
    if (!claim.predicting) {
      for (const f of Option.match(claim.claim, { onNone: () => [], onSome: (c) => c.fields }))
        unconfirmed.add(f);

      continue;
    }

    for (const instruction of claim.instructions) {
      if (
        !Instruction.$is("Patch")(instruction) ||
        !instructionKeys(meta, instruction).includes(ek)
      )
        continue;

      for (const [name, patch] of instruction.fields) {
        const settled = fields.get(name)?.settled ?? -1;

        if (settled > claim.seq) continue;

        // A field whose prediction faulted when its head was made shows the value beneath.
        if (Option.exists(claim.claim, (c) => c.uncomputed.includes(name))) {
          predicted.add(name);
          uncomputed.add(name);

          continue;
        }

        const beneath = freeze({ ...values });

        const next = FieldPatch.$match(patch, {
          Value: ({ value }) => Result.succeed(value),
          Compute: ({ compute }) => Result.try(() => compute(beneath, freeze(claim.input))),
        });

        const schema = meta.schemas[name];

        if (Result.isSuccess(next) && (schema === undefined || Schema.is(schema)(next.success))) {
          values[name] = next.success;
          predicted.add(name);
          uncomputed.delete(name);
        } else uncomputed.add(name);
      }
    }
  }

  for (const mark of marks)
    if (EntityMark.$is("Quiet")(mark)) {
      if (mark.removal || !watched(world, machines, meta, values, mark.fields))
        for (const f of mark.fields) unconfirmed.add(f);
    } else if (!mark.predicting) for (const f of mark.fields) unconfirmed.add(f);

  const shown = Option.getOrElse(pick, () => meta.fields);
  const missing = new Set(shown.filter((f) => !Object.hasOwn(values, f)));
  const only = (set: ReadonlySet<string>) => new Set([...set].filter((f) => shown.includes(f)));

  return {
    ...Object.fromEntries(shown.flatMap((f) => (Object.hasOwn(values, f) ? [[f, values[f]]] : []))),
    key: Object.fromEntries(meta.primaryKey.map((k) => [k, keyValues[k]])),
    uncertain,
    missing,
    predicted: only(predicted),
    unconfirmed: only(unconfirmed),
    uncomputed: only(uncomputed),
  };
};

/**
 * Whether a value is a list of records.
 */
export const isRecordList = (value: unknown): value is ReadonlyArray<Values> =>
  Array.isArray(value) && value.every(Predicate.isObject);

// The data an entry holds for a read at an input, when it has landed: its key text made by the
// read's own operation, as its entries are kept.
const landedAt = (
  world: World,
  machines: ReadonlyMap<string, Compiled>,
  read: DomainRead,
  input: Values,
) =>
  Option.flatMap(Option.fromUndefinedOr(registryOf(machines).readOps.get(read.contract)), (at) =>
    Option.flatMap(
      Option.fromUndefinedOr(machines.get(at.machine)?.operations.get(at.operation)),
      (op) =>
        Option.flatMap(op.walk.keyText(Struct.pick(input, op.keyFields)), (text) =>
          Option.flatMap(
            Option.fromUndefinedOr(world.entries.get(entryKeyOf(read.contract, text))),
            (entry) => Option.map(entry.data, (d) => d.value),
          ),
        ),
    ),
  );

/**
 * How two records compare by a declared order: numbers, bigints and Dates by value, and key fields
 * that take strings by their code units; anything else ties.
 */
export const compareByOrder = (
  order: OrderSpec,
  primaryKey: ReadonlyArray<string>,
  a: Values,
  b: Values,
) => {
  for (const { field, direction } of order.terms) {
    const x = a[field];
    const y = b[field];

    const by =
      x instanceof Date && y instanceof Date
        ? x.getTime() - y.getTime()
        : (typeof x === "number" && typeof y === "number") ||
            (typeof x === "bigint" && typeof y === "bigint")
          ? Number(x > y) - Number(x < y)
          : primaryKey.includes(field) && typeof x === "string" && typeof y === "string"
            ? byCodeUnits(x, y)
            : 0;

    if (by !== 0) return direction === "asc" ? by : -by;
  }

  return 0;
};

/**
 * The pages of a paged read's chain at a world: the first page's input, then each next cursor its
 * page gives, while each page has landed; an unpaged read's one page.
 */
export const pagesOf = (
  world: World,
  machines: ReadonlyMap<string, Compiled>,
  read: DomainRead,
  input: Values,
) => {
  const pages: Array<{ readonly input: Values; readonly output: unknown }> = [];

  return Option.match(read.pagedBy, {
    onNone: () =>
      Option.match(landedAt(world, machines, read, input), {
        onNone: () => pages,
        onSome: (output) => [{ input, output }],
      }),
    onSome: ({ field, next }) => {
      let at: Values = { ...input, [field]: input[field] ?? null };

      for (
        let page = landedAt(world, machines, read, at);
        Option.isSome(page);
        page = landedAt(world, machines, read, at)
      ) {
        pages.push({ input: at, output: page.value });

        const cursor = Result.getOrElse(
          Result.try(() => next.run({ output: page.value, input: at })),
          () => null,
        );

        if (cursor === null || cursor === undefined) break;

        at = { ...at, [field]: cursor };
      }

      return pages;
    },
  });
};

/**
 * A paged read's next page input, from its chain's last landed page: none when no page has
 * landed yet, or the last says there is none after it.
 */
export const nextPageOf = (
  world: World,
  machines: ReadonlyMap<string, Compiled>,
  read: DomainRead,
  input: Values,
) =>
  Option.flatMap(read.pagedBy, ({ field, next }) => {
    const pages = pagesOf(world, machines, read, { ...input, [field]: null });
    const last = pages.at(-1);

    if (last === undefined) return Option.some({ ...input, [field]: null });

    const cursor = Result.getOrElse(
      Result.try(() => next.run({ output: last.output, input: last.input })),
      () => null,
    );

    return cursor === null || cursor === undefined
      ? Option.none<Values>()
      : Option.some({ ...input, [field]: cursor });
  });

/**
 * A domain read's answer at a world: its records page by page, each as a record view, and whether
 * it is stale; undefined while no page has landed.
 */
export const answerView = (
  world: World,
  machines: ReadonlyMap<string, Compiled>,
  domain: string,
  entry: string,
  input: Values,
) => {
  const read = registryOf(machines).readsByEntry.get(domain)?.get(entry);

  if (read === undefined) return undefined;

  const pages = pagesOf(world, machines, read, input);

  if (pages.length === 0) return undefined;

  const views = pages.map(({ input: at, output }) =>
    Result.getOrElse(
      Result.try(() => read.records.run({ output, input: at })),
      () => [],
    ).flatMap((r) => {
      const view = recordView(world, machines, read.entity.id, r, Option.none());

      return view === undefined || Predicate.hasProperty(view, "_tag") ? [] : [view];
    }),
  );

  // Pages show in the declared order: a history loaded newest page first shows its oldest first.
  return {
    pages: Option.match(read.order, {
      onNone: () => views,
      onSome: (order) =>
        views.toSorted((a, b) =>
          a[0] === undefined || b[0] === undefined
            ? 0
            : compareByOrder(order, read.entity.primaryKey, a[0], b[0]),
        ),
    }),
    stale: false,
  };
};
