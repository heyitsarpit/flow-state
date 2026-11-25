import { Option, Predicate } from "effect";
import type { Batch, StoryRun } from "../../src/host/testing/index.ts";
import { ownerText } from "./prefix.ts";
import type { Rule } from "./rules.ts";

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
    if (record._tag === "Write") issued.push(sequence);
    else if (record._tag === "Runtime" && record.evidence._tag === "Minted")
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
export const acknowledgedBeforeSent: Rule = {
  rule: "WriteAhead I15",
  breaches: (run) => {
    const batches = run.end.records.batches;

    // A machine persists when a batch wrote an actor record of it; a forget's removal of keys an
    // earlier build left is no record of a machine now declared `persist: false` (Records R8).
    const persists = (machine: string) =>
      batches.some((b) =>
        b.keys.some((k) => k.startsWith(`actor/${machine}/`) && !b.removes.includes(k)),
      );

    const owners = new Map(
      run.evidence.flatMap((e) => (e._tag === "Minted" ? [[e.attempt, e.actor] as const] : [])),
    );

    const { issued, minted } = placesOf(run);

    // Whether batch n was captured after the Attempt was minted and wrote its identity's work.
    const holds = (
      b: Batch,
      n: number,
      attempt: string,
      owner: { readonly machine: string; readonly name: string },
    ) => {
      const work = `work/${ownerText(owner)}`;

      return (
        b.keys.includes(work) &&
        !b.removes.includes(work) &&
        (issued[n] ?? -1) > (minted.get(attempt) ?? Number.POSITIVE_INFINITY)
      );
    };

    return run.end.calls.flatMap((c) =>
      Object.values(c.input).flatMap((value) => {
        const owner = Predicate.isString(value) ? owners.get(value) : undefined;

        if (owner === undefined || !Predicate.isString(value) || !persists(owner.machine))
          return [];

        return batches.some(
          (b, n) =>
            (b.acknowledges.includes(value) || holds(b, n, value, owner)) &&
            landedBy(b, c.tab, c.step),
        )
          ? []
          : [
              `WriteAhead I15: ${c.server}.${c.endpoint} received ${owner.machine}/${owner.name}'s Attempt ${value} at step ${c.step} before a landed batch acknowledged it`,
            ];
      }),
    );
  },
};

/**
 * Host I8, over what the fake store received: batches in flight answer in issue order, so in each
 * tab open no batch is answered before one issued ahead of it, and none lands before one issued
 * ahead of it that also landed, a death's fate included (its batches are answered to no one).
 */
export const answersInOrder: Rule = {
  rule: "Host I8",
  breaches: (run) => {
    const last = new Map<string, Batch>();
    const landed = new Map<string, number>();

    return run.end.records.batches.flatMap((b, n) => {
      const before = last.get(openOf(b));
      last.set(openOf(b), b);

      const early = Option.exists(b.answered, (at) =>
        Option.match(Option.fromUndefinedOr(before), {
          onNone: () => false,
          onSome: (a) =>
            a.status === "held" || Option.exists(a.answered, (earlier) => at < earlier),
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
  },
};

/**
 * Host I9, over what the fake store received: a refused batch's records are in the next batch of
 * its tab open that lands, whether that one flew beside it or was issued after it, so the store
 * never holds a later batch's records without the refused one's.
 */
export const refusedCarried: Rule = {
  rule: "Host I9",
  breaches: (run) => {
    const batches = run.end.records.batches;

    return batches.flatMap((a, n) => {
      if (a.status !== "refused") return [];

      const next = batches
        .slice(n + 1)
        .find((b) => openOf(b) === openOf(a) && b.status === "landed");

      if (next === undefined) return [];
      const lost = a.keys.filter((k) => !next.keys.includes(k));

      return lost.length > 0
        ? [
            `Host I9: batch ${n} of tab ${openOf(a)} was refused and the next to land left out ${lost.join(", ")}`,
          ]
        : [];
    });
  },
};
