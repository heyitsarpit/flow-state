import { Option, Result, Schema } from "effect";
import { parseEntityKey } from "./record-key.ts";
import type { Values } from "./compiled.ts";
import type { DomainRead, DomainWrite, EntityMeta, Instruction } from "./entity-meta.ts";
import { Instruction as Instr } from "./entity-meta.ts";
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
  savedEntityOf,
  savedEntityText,
} from "./entity-record.ts";
import { compareEntityVersion, schemaEquivalent } from "./entity-version.ts";
import { domainWriteOf, instructionKeys, predictionsOf, registryOf } from "./entity-view.ts";
import { Act } from "./evidence-of.ts";
import type { Persistence } from "./persist.ts";
import type { Tx } from "./tx.ts";
import { type ActorId, type AttemptId, byCodeUnits, type Head, type Lane, type LaneId, Phase } from "./world.ts";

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
export const makeEntityStore = (tx: Tx, persistence: Persistence) => {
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
  ): { readonly field: Option.Option<ConfirmedField>; readonly stale: boolean } => {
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

          tx.act(
            Act.ContestedField({ entity: meta.id, key: keyText, field: name }),
          );

          return {
            field: Option.some({ ...s, contested: Option.some(tx.mintPosition()) }),
            stale: false,
          };
        }
        case "Incomparable":
          return source.position < s.position
            ? { field: stored, stale: true }
            : { field: applied(s.settled), stale: false };
      }
    })();
  };

  /**
   * Records an answer carries, judged and installed field by field (`EntityVersionJudge`): a newer
   * version applies, an older one is Stale, an equal one with a differing value opens a contest,
   * and an unversioned field by its position. A tombstone blocks what is not past it. Returns the
   * keys of the records whose confirmed fields changed.
   */
  const install = (meta: EntityMeta, records: ReadonlyArray<Values>, source: Source) => {
    const changed: Array<EntityKey> = [];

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

      const present = before !== undefined && EntityRecord.$is("Present")(before) ? before : undefined;
      const fields = new Map(present?.fields ?? []);
      let anyStale = false;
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

        Option.map(judged.field, (f) => {
          if (fields.get(name) !== f) {
            anyChange ||= !schemaEquivalent(fields.get(name)?.value, f.value);
            fields.set(name, f);
          }
        });
      }

      if (anyStale) stale(meta, keyText.value);

      const unconfirmed = new Set(present?.unconfirmed ?? []);

      if (!source.repair || source.kind !== "frame")
        for (const name of meta.valueFields) if (Object.hasOwn(record, name)) unconfirmed.delete(name);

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
          }),
        ),
      );

      if (anyChange) changed.push(ek);
    }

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

    if (
      before !== undefined &&
      EntityRecord.$is("Tombstone")(before) &&
      Option.isSome(before.version) &&
      Option.isSome(version) &&
      compareEntityVersion(version.value, before.version.value) !== "Greater"
    )
      return;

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
  };

  /**
   * A domain read's answer landed: its records installed, asked at `asked`. A `.gone` failure of a
   * `.byKey` read leaves a tombstone at the read's position.
   */
  // FLOW_STATE_ALLOW_UNKNOWN: a lookup's output is the contract's own.
  const readLanded = (read: DomainRead, input: Values, output: unknown, asked: number) => {
    const records = Result.try(() => read.records.run({ output, input }));

    if (Result.isFailure(records)) return;

    install(read.entity, records.success, { position: asked, kind: "read", repair: false });
  };

  const readFailed = (read: DomainRead, input: Values, reason: string, asked: number) => {
    if (!Option.contains(read.gone, reason)) return;

    Option.map(read.byKey, (slot) =>
      Result.map(
        Result.try(() => slot.run({ input })),
        (key) => tombstone(read.entity, key, Option.none(), { position: asked, kind: "read", repair: false }),
      ),
    );
  };

  /**
   * A read entry's call settled: a domain read's records are installed before its ending is heard.
   */
  // FLOW_STATE_ALLOW_UNKNOWN: a lookup's output or error is the contract's own.
  const readSettled = (contract: string, input: Values, outcome: { readonly value: Option.Option<unknown>; readonly failure: Option.Option<string> }, asked: number) => {
    const read = registry().reads.get(contract);

    if (read === undefined) return;

    Option.map(outcome.value, (value) => readLanded(read, input, value, asked));
    Option.map(outcome.failure, (reason) => readFailed(read, input, reason, asked));
  };

  // ── claims and record queues.

  // The current confirmed version of a record, the base a prediction is made over.
  const baseVersionOf = (meta: EntityMeta, ek: EntityKey) => {
    const record = state().records.get(ek);

    if (record === undefined || !EntityRecord.$is("Present")(record)) return Option.none();

    return Option.flatMap(meta.version, (v) =>
      Option.flatMap(Option.fromUndefinedOr(record.fields.get(v)), (f) =>
        Option.some(f.value),
      ),
    );
  };

  /**
   * What a domain write's new head claims: each record its prediction patches or deletes, with
   * the version it is predicted over. A prediction that throws claims nothing and is reported; the
   * write is still sent.
   */
  const claimsFor = (actor: ActorId, operation: string, input: Values, attempt: Option.Option<AttemptId>) => {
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

        byKey.set(ek, {
          entity: meta.value.id,
          keyText: Option.getOrElse(meta.value.keyText.run(key), () => ""),
          kind: Instr.$is("Delete")(instruction) || was?.kind === "Delete" ? "Delete" : "Patch",
          fields: [...new Set([...(was?.fields ?? []), ...fields])],
          basedOn: baseVersionOf(meta.value, ek),
        });
      }
    }

    return [...byKey.entries()]
      .toSorted(([a], [b]) => byCodeUnits(a, b))
      .map(([, claim]) => claim);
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
        onSome: (meta) => ({ ...c, basedOn: baseVersionOf(meta, entityKeyOf(c.entity, c.keyText)) }),
      }),
    ),
  });

  // ── marks and the forced repair.

  const putMarks = (ek: EntityKey, marks: ReadonlyArray<EntityMark>) => {
    const all = new Map(state().marks);

    if (marks.length === 0) all.delete(ek);
    else all.set(ek, marks);

    set({ ...state(), marks: all });
  };

  const marksOf = (ek: EntityKey) => state().marks.get(ek) ?? [];

  // An unknown kept its head: a Held mark per record it claims, its prediction still shown.
  const held = (lane: LaneId, actor: ActorId, operation: string, head: Head, predicting: boolean) => {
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
          predicting,
          givenUpAt: Option.none(),
        }),
      ]);
    }
  };

  // A held Attempt let go (released, ignored, a cancel's end, forgotten): its mark is given up,
  // never deleted.
  const giveUp = (head: Head) => {
    for (const claim of head.claims) {
      const ek = entityKeyOf(claim.entity, claim.keyText);

      putMarks(
        ek,
        marksOf(ek).map((m) =>
          EntityMark.$is("Held")(m) && m.attempt === head.id && Option.isNone(m.givenUpAt)
            ? { ...m, givenUpAt: Option.some(tx.mintPosition()) }
            : m,
        ),
      );
    }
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

  // A record's forced repair asked: one ask, coalesced with a running one.
  const requestForced = (ek: EntityKey) => {
    const forced = new Map(state().forced);
    const was = forced.get(ek);

    if (was !== undefined && ForcedRepair.$is("Asking")(was)) return;

    forced.set(ek, ForcedRepair.Asking({ asks: 1, askedAt: tx.mintPosition() }));
    set({ ...state(), forced });
  };

  // ── lane moves.

  /**
   * A lane moved: a new head joins its record queues; a head that left frees them, after a
   * success's records are installed; a head that kept its unknown holds them and marks its records
   * uncertain. Returns the lanes whose waiting heads may now be sent.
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

      if (Phase.$is("Held")(head.phase) || Option.exists(ending, (e) => e.channel === "unknown"))
        giveUp(head);

      freed.push(...leave(head.id));
    });

    Option.map(now, (head) => {
      join(lane, head);

      Option.map(
        Option.filter(before, (b) => b.id === head.id && !Phase.$is("Held")(b.phase)),
        () => {
          if (Phase.$is("Held")(head.phase)) {
            held(lane, actor, operation, head, true);

            for (const claim of head.claims) requestForced(entityKeyOf(claim.entity, claim.keyText));
          }
        },
      );
    });

    return promotable(freed);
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
      const unconfirmed = new Set(record.unconfirmed);
      const has = carried.get(ek) ?? new Set<string>();

      for (const name of claim.fields) {
        const field = fields.get(name);

        if (has.has(name) && field !== undefined) fields.set(name, { ...field, settled: Math.max(field.settled, seq + 1) });
        else if (!has.has(name)) unconfirmed.add(name);
      }

      Option.map(metaOf(claim.entity), (meta) =>
        putRecord(ek, meta, Option.some({ ...record, fields, unconfirmed })),
      );
    }

    clearMark(head);
  };

  // ── boot.

  /**
   * The boot's saved entity records: each installed unheld, or deleted when it cannot be read.
   */
  const installSaved = (stored: ReadonlyMap<string, string>) => {
    for (const [key, text] of stored) {
      if (!isEntityRecordKey(key)) continue;

      const placed = Option.flatMap(savedEntityOf(text), (body) =>
        Option.map(entityOfKey(key), (at) => ({ ...at, body })),
      );

      Option.match(placed, {
        onNone: () => undefined,
        onSome: ({ meta, keyText, keyValues, body }) => {
          const ek = entityKeyOf(meta.id, keyText);

          if (body._tag === "Tombstone") {
            Option.map(
              Option.flatMap(meta.version, (v) => decodeField(meta, v, body.version)),
              (version) => {
                const records = new Map(state().records);
                records.set(
                  ek,
                  EntityRecord.Tombstone({
                    entity: meta.id,
                    keyText,
                    key: keyValues,
                    version: Option.some(version),
                    position: 0,
                  }),
                );
                set({ ...state(), records });
              },
            );

            return;
          }

          const fields = new Map<string, ConfirmedField>();

          for (const [name, saved] of Object.entries(body.fields)) {
            if (!meta.valueFields.includes(name)) continue;

            const value = decodeField(meta, name, saved.value);

            if (Option.isNone(value)) continue;

            const version = Option.flatMap(
              Option.fromUndefinedOr(saved.version),
              (ver) => Option.flatMap(meta.version, (v) => decodeField(meta, v, ver)),
            );

            fields.set(name, { value: value.value, version, position: 0, settled: -1, contested: Option.none() });
          }

          const records = new Map(state().records);
          records.set(
            ek,
            EntityRecord.Present({ entity: meta.id, keyText, key: keyValues, fields, unconfirmed: new Set() }),
          );
          set({ ...state(), records });
        },
      });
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

  return {
    install,
    readSettled,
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
