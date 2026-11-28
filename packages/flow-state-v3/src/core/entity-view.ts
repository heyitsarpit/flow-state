import { Array as Arr, Data, Option, Result, Schema } from "effect";
import type { Compiled, Operation, Values } from "./compiled.ts";
import type { DomainListen, DomainRead, DomainWrite, EntityMeta } from "./entity-meta.ts";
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
import { type Lane, Phase, type World } from "./world.ts";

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

const noInstructions: ReadonlyArray<Instruction> = [];

/**
 * What a domain write predicts for an input: its instructions, or the slot that threw.
 */
export const predictionsOf = (write: DomainWrite, input: Values) =>
  Option.match(write.predicts, {
    onNone: () => Result.succeed(noInstructions),
    onSome: (slot) =>
      Result.try({
        try: () => Arr.ensure(slot.run({ input })),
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

// The claims one lane makes on a record: its head's, and each queued commit that predicts it.
const laneClaims = (
  world: World,
  machines: ReadonlyMap<string, Compiled>,
  meta: EntityMeta,
  ek: EntityKey,
  lane: Lane,
) => {
  const op = machines.get(lane.actor.machine)?.operations.get(lane.operation);
  const write = op === undefined ? Option.none<DomainWrite>() : domainWriteOf(op);

  if (Option.isNone(write)) return [];

  const predictedFor = (input: Values) =>
    Result.getOrElse(predictionsOf(write.value, input), () => noInstructions);

  const claim = Option.fromUndefinedOr(
    lane.head.claims.find((c) => entityKeyOf(c.entity, c.keyText) === ek),
  );

  const head: ReadonlyArray<OverlayClaim> = Option.isSome(claim)
    ? [
        {
          seq: Option.getOrElse(lane.head.started, () => -1),
          input: lane.head.input,
          instructions: predictedFor(lane.head.input),
          predicting: predictingHead(world, ek, lane),
          claim,
        },
      ]
    : [];

  const queued = lane.queue.flatMap((q) => {
    const predicted = predictedFor(q.input);

    return predicted.some((i) => instructionKeys(meta, i).some((k) => k === ek))
      ? [
          {
            seq: q.seq,
            input: q.input,
            instructions: predicted,
            predicting: true,
            claim: Option.none<Claim>(),
          },
        ]
      : [];
  });

  return [...head, ...queued];
};

// The claims a released head keeps on a record while its forced repair runs.
const keptClaims = (world: World, machines: ReadonlyMap<string, Compiled>, ek: EntityKey) =>
  world.entityStore.kept.flatMap((kept) => {
    const claim = Option.fromUndefinedOr(
      kept.claims.find((c) => entityKeyOf(c.entity, c.keyText) === ek),
    );

    const op = machines.get(kept.machine)?.operations.get(kept.operation);
    const write = op === undefined ? Option.none<DomainWrite>() : domainWriteOf(op);

    return Option.isSome(claim) && Option.isSome(write)
      ? [
          {
            seq: kept.seq,
            input: kept.input,
            instructions: Result.getOrElse(
              predictionsOf(write.value, kept.input),
              () => noInstructions,
            ),
            predicting: true,
            claim,
          },
        ]
      : [];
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
) =>
  [
    ...[...world.lanes.values()].flatMap((lane) => laneClaims(world, machines, meta, ek, lane)),
    ...keptClaims(world, machines, ek),
  ].toSorted((a, b) => a.seq - b.seq);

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
export type RecordViewOf = FieldValues;

// FLOW_STATE_ALLOW_UNKNOWN: a record's field values are its fields' own.
type FieldValues = Readonly<Record<string, unknown>>;

type DeletedView = Data.TaggedEnum<{ Deleted: { uncertain: boolean } }>;

const DeletedView = Data.taggedEnum<DeletedView>();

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

// Whether a record reads as deleted: a tombstone, or a live claim predicting its delete.
const deleted = (
  meta: EntityMeta,
  ek: EntityKey,
  record: Option.Option<EntityRecord>,
  claims: ReadonlyArray<OverlayClaim>,
) =>
  Option.exists(record, EntityRecord.$is("Tombstone")) ||
  claims.some(
    (c) =>
      c.predicting &&
      c.instructions.some(
        (i) => Instruction.$is("Delete")(i) && instructionKeys(meta, i).some((k) => k === ek),
      ),
  );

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

  if (deleted(meta, ek, Option.fromUndefinedOr(record), claims))
    return DeletedView.Deleted({ uncertain });

  // A record the store does not hold reads as nothing, and a patch over it shows nothing until its
  // base lands; a mark on it shows its key, uncertain, every other field missing.
  if (record === undefined && marks.length === 0) return undefined;

  const present = record !== undefined && EntityRecord.$is("Present")(record) ? record : undefined;
  const keyValues = present?.key ?? Object.fromEntries(meta.primaryKey.map((k) => [k, key[k]]));
  const fields = present?.fields ?? new Map<string, ConfirmedField>();

  const confirmed = {
    ...Object.fromEntries(meta.primaryKey.map((k) => [k, keyValues[k]])),
    ...Object.fromEntries([...fields].map(([name, field]) => [name, field.value])),
  };

  const status = (present === undefined ? [] : claims).reduce<Folded>(
    (folded, claim) => foldClaim(meta, ek, fields, folded, claim),
    {
      values: confirmed,
      predicted: new Set(),
      uncomputed: new Set(),
      unconfirmed: new Set(present?.unconfirmed.keys() ?? []),
    },
  );

  const values = status.values;

  const unconfirmed = new Set([
    ...status.unconfirmed,
    ...doubted(world, machines, meta, values, marks),
  ]);

  const shown = Option.getOrElse(pick, () => meta.fields);
  const showing = new Set(shown);
  const only = (set: ReadonlySet<string>) => new Set([...set].filter((f) => showing.has(f)));

  return {
    ...Object.fromEntries(shown.flatMap((f) => (Object.hasOwn(values, f) ? [[f, values[f]]] : []))),
    key: Object.fromEntries(meta.primaryKey.map((k) => [k, keyValues[k]])),
    uncertain,
    missing: new Set(shown.filter((f) => !Object.hasOwn(values, f))),
    predicted: only(status.predicted),
    unconfirmed: only(unconfirmed),
    uncomputed: only(status.uncomputed),
  };
};

// One field's prediction over the values beneath it: its value when it computes to one its Schema
// takes.
const predictField = (
  meta: EntityMeta,
  claim: OverlayClaim,
  name: string,
  patch: FieldPatch,
  beneath: FieldValues,
) => {
  const next = FieldPatch.$match(patch, {
    Value: ({ value }) => Result.succeed(value),
    Compute: ({ compute }) =>
      Result.try(() => compute(freeze({ ...beneath }), freeze(claim.input))),
  });

  const schema = meta.schemas[name];

  return Result.isSuccess(next) && (schema === undefined || Schema.is(schema)(next.success))
    ? Option.some(next.success)
    : Option.none();
};

// What a record shows with its live claims folded over it, and each field's status.
type Folded = {
  readonly values: FieldValues;
  readonly predicted: ReadonlySet<string>;
  readonly uncomputed: ReadonlySet<string>;
  readonly unconfirmed: ReadonlySet<string>;
};

// One claim folded: a claim no longer predicting leaves its fields unconfirmed; a predicting one
// shows each patched field not settled past it, or marks it uncomputed when it faults (a field
// whose prediction faulted when its head was made shows the value beneath).
const foldClaim = (
  meta: EntityMeta,
  ek: EntityKey,
  fields: ReadonlyMap<string, ConfirmedField>,
  folded: Folded,
  claim: OverlayClaim,
) => {
  if (!claim.predicting)
    return {
      ...folded,
      unconfirmed: new Set([
        ...folded.unconfirmed,
        ...Option.match(claim.claim, { onNone: () => [], onSome: (c) => c.fields }),
      ]),
    };

  const patches = claim.instructions
    .flatMap((i) =>
      Instruction.$is("Patch")(i) && instructionKeys(meta, i).some((k) => k === ek) ? i.fields : [],
    )
    .filter(([name]) => (fields.get(name)?.settled ?? -1) <= claim.seq);

  return patches.reduce<Folded>((at, [name, patch]) => {
    const faulted = Option.exists(claim.claim, (c) => c.uncomputed.some((u) => u === name));
    const next = faulted ? Option.none() : predictField(meta, claim, name, patch, at.values);
    const uncomputed = new Set(at.uncomputed);

    if (Option.isSome(next)) uncomputed.delete(name);
    else uncomputed.add(name);

    return {
      values: Option.match(next, {
        onNone: () => at.values,
        onSome: (value) => ({ ...at.values, [name]: value }),
      }),
      predicted: faulted || Option.isSome(next) ? new Set([...at.predicted, name]) : at.predicted,
      uncomputed,
      unconfirmed: at.unconfirmed,
    };
  }, folded);
};

// The fields a record's marks leave unconfirmed: a held mark not predicting, and a quiet one unless
// a live listen that reads none of its fields watches the record (a removal is never hidden).
const doubted = (
  world: World,
  machines: ReadonlyMap<string, Compiled>,
  meta: EntityMeta,
  values: Values,
  marks: ReadonlyArray<EntityMark>,
) =>
  marks.flatMap((mark) =>
    EntityMark.$match(mark, {
      Quiet: (m) =>
        m.removal || !watched(world, machines, meta, values, m.fields) ? m.fields : [],
      Held: (m) => (m.predicting ? [] : m.fields),
    }),
  );
