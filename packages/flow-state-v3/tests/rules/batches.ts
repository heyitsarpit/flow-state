import { Option, Predicate } from "effect";
import { Evidence } from "../../src/host/internals.ts";
import type { Batch, Rule, StoryRun } from "../../src/host/testing/index.ts";
import { TraceRecord } from "../../src/host/trace.ts";
import { makeRule } from "./broken.ts";
import { ownerText } from "./prefix.ts";

const openOf = (b: Batch) => `${b.tab.name}:${b.tab.open}`;

// Whether batch b had landed by step s of a tab's open: in an earlier open of that tab, or at or
// before s. Each tab numbers its own opens.
const landedBy = (b: Batch, tab: Batch["tab"], s: number) =>
  b.status === "landed" &&
  ((b.tab.name === tab.name && b.tab.open < tab.open) ||
    Option.exists(b.answered, (answered) => answered <= s));

// The trace place each batch was issued at, by batch index, and where each Attempt was minted, by
// its id.
const placesOf = (run: StoryRun) => {
  const issued: Array<number> = [];
  const minted = new Map<string, number>();

  for (const { sequence, record } of run.trace.events)
    if (TraceRecord.$is("Write")(record)) issued.push(sequence);
    else if (TraceRecord.$is("Runtime")(record) && Evidence.$is("Minted")(record.evidence))
      minted.set(record.evidence.attempt, sequence);

  return { issued, minted };
};

/**
 * WriteAhead I15, over what the fake servers and the fake store received: a request that names a
 * persisted identity's Attempt in any field (its idempotency key) arrives only after a batch that
 * holds that Attempt has landed, in this open or an earlier one: one that acknowledges it, or one
 * issued after it was minted that wrote its identity's work record, whose capture read the lane
 * holding it (the acknowledgement's own batch then has nothing left to write). A machine persists
 * when the store ever received an actor record of it (`actor/<machine>/<name>`, WriteAhead R3, R5)
 * written, not removed.
 */
const appendTo = <K, V>(map: Map<K, Array<V>>, key: K, value: V) => {
  const existing = map.get(key);

  if (existing === undefined) map.set(key, [value]);
  else existing.push(value);
};

const actorMachineOf = (key: string) => {
  const lastSlash = key.lastIndexOf("/");

  return lastSlash <= "actor/".length ? "" : key.slice("actor/".length, lastSlash);
};

const indexOneBatch = (
  batch: Batch,
  n: number,
  persisting: Set<string>,
  ackBatches: Map<string, Array<Batch>>,
  workBatches: Map<string, Array<{ readonly batch: Batch; readonly n: number }>>,
) => {
  const removed = new Set(batch.removes);

  for (const k of batch.keys) {
    if (removed.has(k)) continue;

    if (k.startsWith("actor/")) {
      const machine = actorMachineOf(k);

      if (machine !== "") persisting.add(machine);
    } else if (k.startsWith("work/")) appendTo(workBatches, k, { batch, n });
  }

  for (const attempt of batch.acknowledges) appendTo(ackBatches, attempt, batch);
};

const indexBatchRecords = (batches: ReadonlyArray<Batch>) => {
  const persisting = new Set<string>();
  const ackBatches = new Map<string, Array<Batch>>();
  const workBatches = new Map<string, Array<{ readonly batch: Batch; readonly n: number }>>();

  for (const [n, batch] of batches.entries())
    indexOneBatch(batch, n, persisting, ackBatches, workBatches);

  return { persisting, ackBatches, workBatches };
};

export const acknowledgedBeforeSent: Rule = makeRule("WriteAhead I15", (run) => {
  const batches = run.end.records.batches;

  // A machine persists when a batch wrote an actor record of it; a forget's removal of keys an
  // earlier build left is no record of a machine now declared `persist: false` (Records R8).
  const { persisting, ackBatches, workBatches } = indexBatchRecords(batches);

  const owners = new Map(
    run.evidence.flatMap((e) => (Evidence.$is("Minted")(e) ? [[e.attempt, e.actor] as const] : [])),
  );

  const { issued, minted } = placesOf(run);
  const workKeys = new Map<string, string>();

  const workKeyOf = (owner: { readonly machine: string; readonly name: string }) => {
    const cacheKey = `${owner.machine}\0${owner.name}`;
    let key = workKeys.get(cacheKey);

    if (key === undefined) {
      key = `work/${ownerText(owner)}`;
      workKeys.set(cacheKey, key);
    }

    return key;
  };

  return run.end.calls.flatMap((c) =>
    Object.values(c.input).flatMap((value) => {
      const owner = Predicate.isString(value) ? owners.get(value) : undefined;

      if (owner === undefined || !Predicate.isString(value) || !persisting.has(owner.machine))
        return [];

      const acked = (ackBatches.get(value) ?? []).some((b) => landedBy(b, c.tab, c.step));

      if (acked) return [];

      const mintedAt = minted.get(value) ?? Number.POSITIVE_INFINITY;

      const worked = (workBatches.get(workKeyOf(owner)) ?? []).some(
        ({ batch, n }) => (issued[n] ?? -1) > mintedAt && landedBy(batch, c.tab, c.step),
      );

      return worked
        ? []
        : [
            `WriteAhead I15: ${c.server}.${c.endpoint} received ${owner.machine}/${owner.name}'s Attempt ${value} at step ${c.step} before a landed batch acknowledged it`,
          ];
    }),
  );
});

/**
 * Host I8, over what the fake store received: batches in flight answer in issue order, so in each
 * tab open no batch is answered before one issued ahead of it, and none lands before one issued
 * ahead of it that also landed, a death's fate included (its batches are answered to no one).
 */
export const answersInOrder: Rule = makeRule("Host I8", (run) => {
  const last = new Map<string, Batch>();
  const landed = new Map<string, number>();

  return run.end.records.batches.flatMap((b, n) => {
    const before = last.get(openOf(b));
    last.set(openOf(b), b);

    const early = Option.exists(b.answered, (at) =>
      Option.match(Option.fromUndefinedOr(before), {
        onNone: () => false,
        onSome: (a) => a.status === "held" || Option.exists(a.answered, (earlier) => at < earlier),
      }),
    );

    const overtook = b.status === "landed" && b.landing < (landed.get(openOf(b)) ?? -1);

    if (b.status === "landed") landed.set(openOf(b), b.landing);

    const breaches: Array<string> = [];

    if (early)
      breaches.push(
        `Host I8: batch ${n} of tab ${openOf(b)} was answered before the batch issued ahead of it`,
      );

    if (overtook)
      breaches.push(
        `Host I8: batch ${n} of tab ${openOf(b)} landed before a batch issued ahead of it`,
      );

    return breaches;
  });
});

/**
 * Host I9, over what the fake store received: a refused batch's records are in the next batch of
 * its tab open that lands, whether that one flew beside it or was issued after it, so the store
 * never holds a later batch's records without the refused one's.
 */
export const refusedCarried: Rule = makeRule("Host I9", (run) => {
  const batches = run.end.records.batches;

  return batches.flatMap((a, n) => {
    if (a.status !== "refused") return [];

    const next = batches.slice(n + 1).find((b) => openOf(b) === openOf(a) && b.status === "landed");

    if (next === undefined) return [];
    const lost = a.keys.filter((k) => !next.keys.includes(k));

    return lost.length > 0
      ? [
          `Host I9: batch ${n} of tab ${openOf(a)} was refused and the next to land left out ${lost.join(", ")}`,
        ]
      : [];
  });
});
