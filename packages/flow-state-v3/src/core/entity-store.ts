import { Option, Result } from "effect";
import type { Values } from "./compiled.ts";
import { makeEntityBoot } from "./entity-boot.ts";
import { makeEntityCollect } from "./entity-collect.ts";
import { makeEntityJudge } from "./entity-judge.ts";
import { makeEntityListen } from "./entity-listen.ts";
import { makeEntityMarks } from "./entity-marks.ts";
import type { DomainWrite } from "./entity-meta.ts";
import { Instruction as Instr } from "./entity-meta.ts";
import { makeEntityQueues } from "./entity-queues.ts";
import { type EntityKey, entityKeyOf } from "./entity-record.ts";
import { makeEntityRepairs } from "./entity-repairs.ts";
import { makeStoreContext, type Source } from "./entity-store-context.ts";
import { domainWriteOf } from "./entity-view.ts";
import { type EntryKey, ReadEnding } from "./entry-view.ts";
import { Act } from "./evidence-of.ts";
import { CallResult } from "./input.ts";
import type { Persistence } from "./persist.ts";
import type { Tx } from "./tx.ts";
import { type ActorId, type CallId, type Head, type Lane, type LaneId, Phase } from "./world.ts";

// The call a head has out, kept until its answer lands.
const callOut = (phase: Phase) =>
  Phase.$match(phase, {
    Acknowledging: () => Option.none<CallId>(),
    Unsent: () => Option.none<CallId>(),
    WaitRecord: () => Option.none<CallId>(),
    Withdrawing: () => Option.none<CallId>(),
    Recapturing: () => Option.none<CallId>(),
    Resending: () => Option.none<CallId>(),
    OnWire: ({ call }) => Option.some(call),
    Cancelling: ({ call }) => Option.some(call),
    Held: () => Option.none<CallId>(),
  });

// FLOW_STATE_ALLOW_UNKNOWN: a call's value is the contract's own.
type Ending = { readonly channel: string; readonly value: unknown };

/**
 * The entity store on one step: the one entry point for `World.entityStore`, whose tables each
 * have one owner module — records (`entity-judge.ts`), record queues and kept claims
 * (`entity-queues.ts`), marks and forced repairs (`entity-marks.ts`), repair chains
 * (`entity-repairs.ts`), unechoed writes and listen frames (`entity-listen.ts`), collection
 * (`entity-collect.ts`) and the boot's restore (`entity-boot.ts`). It routes each input to them in
 * the step order the store's Spec states: confirmed fields first, then claims, queues and marks,
 * then repairs; the machine's ending is routed after.
 */
export const makeEntityStore = (
  tx: Tx,
  persistence: Persistence,
  wake: (lane: LaneId) => void,
  yieldHeld: (lane: LaneId) => void,
  invalidate: (entry: EntryKey) => void,
  markStale: (entry: EntryKey) => void,
  // FLOW_STATE_ALLOW_UNKNOWN: a page's data is the read's own value.
  writePage: (entry: EntryKey, value: unknown) => void,
) => {
  const ctx = makeStoreContext(tx, persistence);
  const { registry, state, set, metaOf, take } = ctx;

  const judge = makeEntityJudge(ctx, {
    prove: (ek, success) => marks.prove(ek, success),
    placed: (eks, asked) => marks.placed(eks, asked),
    deltasLanded: (deltas, source) => repairs.deltasLanded(deltas, source),
    repairHolding: (eks, source) => repairs.repairHolding(eks, source),
  });

  const repairs = makeEntityRepairs(ctx, judge, invalidate, markStale, writePage);
  const queues = makeEntityQueues(ctx, wake, yieldHeld);
  const listen = makeEntityListen(ctx, judge, invalidate);
  const marks = makeEntityMarks(ctx, judge, listen, queues);
  const boot = makeEntityBoot(ctx, judge);
  const collect = makeEntityCollect(ctx, judge);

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
    repair: boolean,
  ) => {
    const read = registry().reads.get(contract);

    if (read === undefined) return;

    // A repair's response updates records but repairs nothing more (zero cascade).
    const run = Option.filter(Option.fromUndefinedOr(repairs.runAsking(entry)), () => repair);

    // FLOW_STATE_ALLOW_UNKNOWN: a page's output is the contract's own.
    const settle = (output: Option.Option<unknown>) =>
      Option.map(run, ([first, current]) => repairs.repaired(first, current, read, input, output));

    ReadEnding.$match(ending, {
      Landed: ({ value }) => {
        judge.readLanded(read, input, value, asked, repair, Option.some(entry));
        settle(Option.some(value));
      },
      Failed: ({ reason }) => {
        judge.readFailed(read, input, reason, asked, repair, Option.some(entry));
        settle(Option.none());
      },
      Defect: () => settle(Option.none()),
      Interrupted: () => Option.map(run, ([first, current]) => repairs.restartRun(first, current)),
    });
  };

  /**
   * A call the store asked settled: its records installed, or its failure counted against its
   * forced repairs. Returns whether the call was the store's.
   */
  const settled = (call: CallId, result: CallResult) =>
    Option.match(take(call), {
      onNone: () => false,
      onSome: (asked) => {
        Option.map(Option.fromUndefinedOr(registry().reads.get(asked.contract)), (read) =>
          Option.match(asked.page, {
            onSome: (page) => repairs.pageSettled(page, read, asked, result),
            onNone: () =>
              CallResult.$match(result, {
                Success: ({ value }) =>
                  judge.readLanded(
                    read,
                    asked.input,
                    value,
                    asked.asked,
                    asked.repair,
                    Option.none(),
                  ),
                Failure: ({ reason }) => {
                  if (
                    !judge.readFailed(
                      read,
                      asked.input,
                      reason,
                      asked.asked,
                      asked.repair,
                      Option.none(),
                    )
                  )
                    marks.failedAsk(asked);
                },
                Unknown: () => marks.failedAsk(asked),
                Defect: () => marks.failedAsk(asked),
                Interrupted: () => marks.askedAgain(asked),
              }),
          }),
        );

        return true;
      },
    });

  const writeOf = (actor: ActorId, operation: string) => {
    const op = tx.machines.get(actor.machine)?.operations.get(operation);

    return {
      contract: op?.contract ?? operation,
      write: op === undefined ? Option.none<DomainWrite>() : domainWriteOf(op),
    };
  };

  // The records a success's output carries, installed at its source; returns the fields each
  // carried.
  // FLOW_STATE_ALLOW_UNKNOWN: a success's value is the contract's own.
  const carriedBy = (write: DomainWrite, head: Head, value: unknown, source: Source) => {
    const carried = new Map<EntityKey, ReadonlySet<string>>();

    Option.map(write.output, (output) => {
      const records = Result.getOrElse(
        Result.try(() => output.records.run({ output: value, input: head.input })),
        () => [],
      );

      judge.install(output.entity, records, source);

      for (const r of records)
        Option.map(output.entity.keyText.run(r), (text) =>
          carried.set(entityKeyOf(output.entity.id, text), new Set(Object.keys(r))),
        );
    });

    return carried;
  };

  // The deletes a success confirms, each a tombstone at its source.
  // FLOW_STATE_ALLOW_UNKNOWN: a success's value is the contract's own.
  const confirmedDeletes = (write: DomainWrite, head: Head, value: unknown, source: Source) =>
    Option.map(write.confirms, (confirm) => {
      const confirmed = Result.getOrElse(
        Result.try(() => confirm.run({ input: head.input, output: value })),
        () => [],
      );

      for (const instruction of Array.isArray(confirmed) ? confirmed : [confirmed])
        if (Instr.$is("Delete")(instruction))
          Option.map(metaOf(instruction.entity), (meta) =>
            judge.tombstone(meta, instruction.key, instruction.version, source),
          );
    });

  /**
   * A domain write succeeded: the records its output carries and its confirmations are installed,
   * positioned at its first send; each field it confirms retires older claims on it; a predicted
   * field it does not carry stays unconfirmed; its own held mark ends.
   */
  // FLOW_STATE_ALLOW_UNKNOWN: a success's value is the contract's own.
  const succeeded = (actor: ActorId, operation: string, head: Head, value: unknown) => {
    const { contract, write } = writeOf(actor, operation);

    if (Option.isNone(write)) return;

    // A guarded write sent over a base a read or frame had already moved, which the server took
    // anyway, contradicts its guard: reported once.
    if (write.value.guarded && head.claims.some((c) => c.staleBase && Option.isSome(c.basedOn)))
      tx.act(Act.GuardContradicted({ operation, attempt: head.id }));

    const source: Source = {
      position: Option.getOrElse(head.started, () => tx.mintPosition()),
      kind: "write",
      repair: false,
      answer: Option.none(),
    };

    const seq = Option.getOrElse(head.started, () => tx.world().counter);
    const carried = carriedBy(write.value, head, value, source);

    confirmedDeletes(write.value, head, value, source);

    // A predicted field the success does not carry stays unconfirmed until a read confirms it.
    for (const claim of head.claims) {
      const ek = entityKeyOf(claim.entity, claim.keyText);

      if (judge.settleClaim(ek, claim.fields, carried.get(ek) ?? new Set(), seq))
        listen.confirmRead(ek);
    }

    // The success proves the marks already quiet; the given-up marks it then quiets wait for a
    // later proof (one landing moves a mark once, MarkTable).
    for (const claim of head.claims)
      marks.prove(entityKeyOf(claim.entity, claim.keyText), Option.some(contract));

    marks.quietCarried(head, carried);
    marks.clearMark(head);
  };

  // A head that left its lane: its success installed, its unknown marked, its mark given up
  // unless it succeeded, its records' queues freed unless its call is still out.
  const headLeft = (
    lane: LaneId,
    actor: ActorId,
    operation: string,
    head: Head,
    ending: Option.Option<Ending>,
  ) => {
    const success = Option.filter(ending, (e) => e.channel === "success");

    Option.map(success, (e) => succeeded(actor, operation, head, e.value));

    const unknown = Option.exists(ending, (e) => e.channel === "unknown");
    const letGo = Phase.$is("Held")(head.phase) || unknown;

    // An unknown released at once (bare or ignored) marks its records as a held one would, so
    // the mark it gives up next stays uncertain.
    if (unknown && !Phase.$is("Held")(head.phase)) marks.held(lane, actor, operation, head, false);

    if (letGo) queues.keep(actor, operation, head);

    // A head that leaves other than by its success gives its held mark up: a retry that then
    // failed leaves no mark held with no head.
    if (Option.isNone(success)) marks.giveUp(head);

    listen.unsent(head, !letGo);

    // A sent head displaced to settle keeps its entries until its ending lands.
    const settling = [...tx.world().displaced.values()].some(
      (d) => d.head.id === head.id && Option.isSome(callOut(d.head.phase)),
    );

    return settling ? [] : queues.leave(head.id);
  };

  // A lane's new head: it joins its record queues, a sent one waits for its echo, and one just
  // held marks its records and asks their repairs.
  const headNow = (
    lane: LaneId,
    actor: ActorId,
    operation: string,
    before: Option.Option<Head>,
    head: Head,
  ) => {
    const same = Option.filter(before, (b) => b.id === head.id);

    // A held head joined when it was made; one whose queue its forced repair released joins
    // again only when it is retried.
    if (!Phase.$is("Held")(head.phase)) queues.join(lane, head);

    if (
      Phase.$is("OnWire")(head.phase) &&
      Option.exists(same, (b) => !Phase.$is("OnWire")(b.phase))
    )
      listen.sent(head);

    if (Phase.$is("Held")(head.phase) && Option.exists(same, (b) => !Phase.$is("Held")(b.phase))) {
      marks.held(lane, actor, operation, head, true);

      for (const claim of head.claims)
        marks.requestForced(entityKeyOf(claim.entity, claim.keyText));
    }
  };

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
    ending: Option.Option<Ending>,
  ) => {
    const now = Option.map(after, (l) => l.head);
    const left = Option.filter(before, (b) => !Option.exists(now, (h) => h.id === b.id));

    const freed = Option.match(left, {
      onNone: () => [],
      onSome: (head) => headLeft(lane, actor, operation, head, ending),
    });

    Option.map(now, (head) => headNow(lane, actor, operation, before, head));

    queues.wakeFront(freed);
  };

  /**
   * A boot restored a held head: its records are marked uncertain, its prediction not shown, and
   * one forced repair is asked per record.
   */
  const restoredHeld = (lane: LaneId, actor: ActorId, operation: string, head: Head) => {
    marks.held(lane, actor, operation, head, false);
    queues.join(lane, head);

    for (const claim of head.claims) marks.requestForced(entityKeyOf(claim.entity, claim.keyText));
  };

  /**
   * An identity forgotten: each of its domain lanes is let go, its marks given up and never
   * deleted, its queues freed and their waiters woken.
   */
  const forgotten = (id: LaneId, lane: Lane) => {
    marks.giveUp(lane.head);
    listen.unsent(lane.head, false);

    // A head on the wire keeps its entries until its answer lands.
    Option.match(callOut(lane.head.phase), {
      onSome: (call) =>
        set({ ...state(), settling: new Map(state().settling).set(call, { id, lane }) }),
      onNone: () => queues.wakeFront(queues.leave(lane.head.id)),
    });
  };

  /**
   * A forgotten identity's sent head answered: the store moves as for any ending, and frees its
   * queues. Returns whether the call was one.
   */
  const forgottenAnswered = (call: CallId, ending: Ending) => {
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

  return {
    stepEnds: collect.stepEnds,
    collectDue: collect.collectDue,
    readSettled,
    requestDropped: repairs.requestDropped,
    repairAsks: repairs.repairAsks,
    settled,
    listenFrame: listen.listenFrame,
    listenGap: listen.listenGap,
    forgotten,
    forgottenAnswered,
    claimsFor: queues.claimsFor,
    first: queues.first,
    rebased: queues.rebased,
    laneMoved,
    yieldCheck: queues.yieldCheck,
    installSaved: boot.installSaved,
    restoredHeld,
  };
};

/**
 * The entity store's functions on one step.
 */
export type EntityStore = ReturnType<typeof makeEntityStore>;
