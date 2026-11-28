import { Option, Predicate, Result, Schema } from "effect";
import type { Compiled, Operation, Values } from "./compiled.ts";
import type { DomainListen, DomainRead, DomainWrite, EntityMeta } from "./entity-meta.ts";
import { DomainEntry, FieldPatch, Instruction } from "./entity-meta.ts";
import { type Claim, EntityMark, EntityRecord, entityKeyOf, type EntityKey } from "./entity-record.ts";
import { makeFreezer } from "./frozen.ts";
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

  if (record === undefined) return deletedByClaim ? { _tag: "Deleted", uncertain } : undefined;

  if (EntityRecord.$is("Tombstone")(record) || deletedByClaim)
    return { _tag: "Deleted", uncertain };

  const values: Record<string, unknown> = { ...Object.fromEntries(meta.primaryKey.map((k) => [k, record.key[k]])) };

  for (const [name, field] of record.fields) values[name] = field.value;

  const predicted = new Set<string>();
  const uncomputed = new Set<string>();
  const unconfirmed = new Set<string>(record.unconfirmed.keys());

  for (const claim of claims) {
    if (!claim.predicting) {
      for (const f of Option.match(claim.claim, { onNone: () => [], onSome: (c) => c.fields }))
        unconfirmed.add(f);

      continue;
    }

    for (const instruction of claim.instructions) {
      if (!Instruction.$is("Patch")(instruction) || !instructionKeys(meta, instruction).includes(ek))
        continue;

      for (const [name, patch] of instruction.fields) {
        const settled = record.fields.get(name)?.settled ?? -1;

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

        if (
          Result.isSuccess(next) &&
          (schema === undefined || Schema.is(schema)(next.success))
        ) {
          values[name] = next.success;
          predicted.add(name);
          uncomputed.delete(name);
        } else uncomputed.add(name);
      }
    }
  }

  for (const mark of marks)
    if (EntityMark.$is("Quiet")(mark)) for (const f of mark.fields) unconfirmed.add(f);
    else if (!mark.predicting) for (const f of mark.fields) unconfirmed.add(f);

  const shown = Option.getOrElse(pick, () => meta.fields);
  const missing = new Set(shown.filter((f) => !Object.hasOwn(values, f)));
  const only = (set: ReadonlySet<string>) => new Set([...set].filter((f) => shown.includes(f)));

  return {
    ...Object.fromEntries(shown.flatMap((f) => (Object.hasOwn(values, f) ? [[f, values[f]]] : []))),
    key: Object.fromEntries(meta.primaryKey.map((k) => [k, record.key[k]])),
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
