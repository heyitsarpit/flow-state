import { Option, Result, Schema } from "effect";
import type { Values } from "./compiled.ts";
import type { DomainWrite, EntityMeta, Instruction } from "./entity-meta.ts";
import { FieldPatch, Instruction as Instr } from "./entity-meta.ts";
import {
  type Claim,
  EntityRecord,
  type EntityKey,
  entityKeyOf,
  ForcedRepair,
  type QueueEntry,
} from "./entity-record.ts";
import type { StoreContext } from "./entity-store-context.ts";
import { schemaEquivalent } from "./entity-version.ts";
import { domainWriteOf, instructionKeys, predictionsOf } from "./entity-view.ts";
import { Act } from "./evidence-of.ts";
import { asItIs } from "./frozen.ts";
import {
  type ActorId,
  actorKey,
  type AttemptId,
  byCodeUnits,
  type Head,
  type LaneId,
  Phase,
} from "./world.ts";

const DELETE = "Delete" as const;
const PATCH = "Patch" as const;

/**
 * The owner of `World.entityStore.queues` and `kept` (`RecordQueueTable`, R2): the claims a new
 * head makes, the record queues it joins and leaves in mint order, the heads woken when a queue
 * frees, an unbound hold's yield, and a released head's claims kept while its forced repair runs.
 */
export const makeEntityQueues = (
  ctx: StoreContext,
  wake: (lane: LaneId) => void,
  yieldHeld: (lane: LaneId) => void,
) => {
  const { tx, state, set, metaOf, baseVersionOf, keysOfHead } = ctx;

  // A claim on one record an instruction touches, merged with the claim already made on it.
  const claimOn = (
    instruction: Instruction,
    meta: EntityMeta,
    ek: EntityKey,
    was: Option.Option<Claim>,
    faulted: ReadonlyArray<string>,
  ) => {
    const fields = Instr.$is("Patch")(instruction) ? instruction.fields.map(([f]) => f) : [];
    const before = Option.getOrUndefined(was);

    return {
      entity: meta.id,
      keyText: Option.getOrElse(meta.keyText.run(keyOf(instruction, meta, ek)), () => ""),
      kind: Instr.$is("Delete")(instruction) || before?.kind === "Delete" ? DELETE : PATCH,
      fields: [...new Set([...(before?.fields ?? []), ...fields])],
      basedOn: baseVersionOf(meta, ek),
      uncomputed: [...new Set([...(before?.uncomputed ?? []), ...faulted])],
      staleBase: false,
    };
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

    for (const instruction of predicted.success)
      Option.map(metaOf(instruction.entity), (meta) => {
        for (const ek of instructionKeys(meta, instruction)) {
          const faulted = Instr.$is("Patch")(instruction)
            ? faultsOf(meta, ek, instruction, input, operation, attempt)
            : [];

          byKey.set(
            ek,
            claimOn(instruction, meta, ek, Option.fromUndefinedOr(byKey.get(ek)), faulted),
          );
        }
      });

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

    // FLOW_STATE_ALLOW_UNKNOWN: a record's fields as its prediction reads them.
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

  // The heads first in the given queues that wait to be sent are woken, in mint order.
  const wakeFront = (freed: ReadonlyArray<EntityKey>) => {
    for (const lane of promotable(freed)) wake(lane);
  };

  /**
   * The yield check (Q7, `RecordQueueTable`): each queue whose front is a held head no live
   * instance binds, with a ready head (one not held) behind it, makes that hold yield. Returns
   * whether any yielded, so the caller checks again over the queues the yields changed.
   */
  const yieldCheck = () => {
    const world = tx.world();

    const headOf = (entry: QueueEntry) =>
      Option.filter(
        Option.fromUndefinedOr(world.lanes.get(entry.lane)),
        (lane) => lane.head.id === entry.attempt,
      );

    const yielding = new Set<LaneId>();

    for (const [front, ...behind] of state().queues.values())
      Option.map(
        Option.filter(
          Option.flatMap(Option.fromUndefinedOr(front), headOf),
          (lane) =>
            Phase.$is("Held")(lane.head.phase) &&
            !world.incarnations.has(actorKey(lane.actor)) &&
            behind.some((e) =>
              Option.exists(headOf(e), (waiter) => !Phase.$is("Held")(waiter.head.phase)),
            ),
        ),
        () => front !== undefined && yielding.add(front.lane),
      );

    for (const lane of yielding) yieldHeld(lane);

    return yielding.size > 0;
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

  // A record's forced repair settled: a held head first in its queue lets the queue go, and the
  // head now first is woken.
  const releaseHeldFront = (ek: EntityKey) => {
    const front = (state().queues.get(ek) ?? [])[0];
    const head = front === undefined ? undefined : tx.world().lanes.get(front.lane)?.head;

    if (
      front === undefined ||
      head === undefined ||
      head.id !== front.attempt ||
      !Phase.$is("Held")(head.phase)
    )
      return;

    const queues = new Map(state().queues);
    const rest = (queues.get(ek) ?? []).slice(1);

    if (rest.length === 0) queues.delete(ek);
    else queues.set(ek, rest);

    putQueues(queues);
    wakeFront([ek]);
  };

  return {
    claimsFor,
    join,
    leave,
    first,
    rebased,
    wakeFront,
    yieldCheck,
    keep,
    unkeep,
    releaseHeldFront,
  };
};

/**
 * The record queues' functions on one step.
 */
export type EntityQueues = ReturnType<typeof makeEntityQueues>;
