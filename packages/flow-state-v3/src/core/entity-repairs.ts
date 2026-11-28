import { Option, Result } from "effect";
import type { Values } from "./compiled.ts";
import { RuntimeDefaults } from "./defaults.ts";
import type { EntityJudge } from "./entity-judge.ts";
import type { DomainRead } from "./entity-meta.ts";
import { evalWhere, fieldsRead } from "./entity-eval.ts";
import { type EntityKey, entityKeyOf, type RepairRun, type StoreCall } from "./entity-record.ts";
import type { Delta, StoreContext } from "./entity-store-context.ts";
import { schemaEquivalent } from "./entity-version.ts";
import { pagesOf } from "./entity-pages.ts";
import { type EntryKey, Request } from "./entry-view.ts";
import { CallResult } from "./input.ts";

/**
 * The owner of `World.entityStore.repairing` and `repairWaiting` (`RepairChainTable`, with
 * `ThreeValuedWhereAndRepair` deciding which answers a change affects): at most `repairSlots`
 * repairs run, a paged answer is rebuilt as one chain from its first page, and a repair ends when
 * its last page lands, fails, or its answer's request is dropped.
 */
export const makeEntityRepairs = (
  ctx: StoreContext,
  judge: EntityJudge,
  invalidate: (entry: EntryKey) => void,
  // FLOW_STATE_ALLOW_UNKNOWN: a page's data is the read's own value.
  writePage: (entry: EntryKey, value: unknown) => void,
) => {
  const { tx, registry, state, set, disposing, readerOf, entryOf, ask, answersHolding } = ctx;
  const { readLanded } = judge;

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

    const unseen = holds ? ("Yes" as const) : ("No" as const);
    const was = Option.isNone(before) ? unseen : judge(before);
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

    // A slot is held only while its ask is out: an answer nothing places asks nothing.
    if (!asksNow(key)) endRun(key);
  };

  /**
   * Records whose answers must be asked again (a contest, a read older than the store): each
   * answer that holds one is repaired, so its response repairs nothing more; one nothing places
   * is only marked stale.
   */
  const repairHolding = (eks: ReadonlyArray<EntityKey>) => {
    const held = new Set(eks);

    for (const key of answersHolding((ek) => held.has(ek)))
      Option.match(
        Option.filter(
          Option.fromUndefinedOr(tx.world().entries.get(key)),
          () => (tx.world().holders.get(key)?.size ?? 0) > 0,
        ),
        {
          onNone: () => invalidate(key),
          onSome: (entry) =>
            Option.match(Option.fromUndefinedOr(registry().reads.get(entry.contract)), {
              onNone: () => invalidate(key),
              onSome: (read) => startRepair(firstPageOf(read, key, entry.key)),
            }),
        },
      );
  };

  // Whether the store asks an answer's request as a repair now.
  const repairAsks = (key: EntryKey) => runAsking(key) !== undefined;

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
      Option.fromUndefinedOr(state().repairing.has(entry) ? entry : runAsking(entry)?.[0]),
      endRun,
    );

  // A page after the first is asked by the store, placed or not: the chain it belongs to is held.
  const askPage = (read: DomainRead, key: EntryKey) =>
    Option.map(
      Option.filter(Option.fromUndefinedOr(tx.world().entries.get(key)), () => !disposing()),
      (entry) => ask(read.contract, entry.key, [], Option.some(key), true),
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

  // A rebuilt page answered: its records installed and its entry written, then the rebuild goes on;
  // a failure settles it, the previous chain stale; an interrupted page starts it again.
  const pageSettled = (key: EntryKey, read: DomainRead, asked: StoreCall, result: CallResult) => {
    const run = runAsking(key);

    if (run === undefined) return;

    const [first, current] = run;

    CallResult.$match(result, {
      Success: ({ value }) => {
        readLanded(read, asked.input, value, asked.asked, asked.repair);
        writePage(key, value);
        repaired(first, current, read, asked.input, Option.some(value));
      },
      Failure: () => repaired(first, current, read, asked.input, Option.none()),
      Unknown: () => repaired(first, current, read, asked.input, Option.none()),
      Defect: () => repaired(first, current, read, asked.input, Option.none()),
      Interrupted: () => restartRun(first, current),
    });
  };

  return {
    repairFor,
    repairHolding,
    repairAsks,
    restartRun,
    requestDropped,
    runAsking,
    repaired,
    pageSettled,
  };
};

/**
 * The repair chains' functions on one step.
 */
export type EntityRepairs = ReturnType<typeof makeEntityRepairs>;
