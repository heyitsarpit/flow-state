import { Option, Predicate } from "effect";
import type { Batch } from "../../src/host/testing/index.ts";
import type { Rule } from "./rules.ts";

const openOf = (b: Batch) => `${b.tab.name}:${b.tab.open}`;

// Whether batch b had landed by step s of a tab's open: in an earlier open of that tab, or at or
// before s. Each tab numbers its own opens.
const landedBy = (b: Batch, tab: Batch["tab"], s: number) =>
  b.status === "landed" &&
  ((b.tab.name === tab.name && b.tab.open < tab.open) ||
    Option.exists(b.answered, (answered) => answered <= s));

/**
 * WriteAhead I15, over what the fake servers and the fake store received: a request that names a
 * persisted identity's Attempt in any field (its idempotency key) arrives only after a batch that
 * acknowledges that Attempt has landed, in this open or an earlier one. A machine persists when the
 * store ever received an actor record of it (`actor/<machine>/<name>`, WriteAhead R3, R5) written,
 * not removed.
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

    return run.end.calls.flatMap((c) =>
      Object.values(c.input).flatMap((value) => {
        const owner = Predicate.isString(value) ? owners.get(value) : undefined;

        if (owner === undefined || !Predicate.isString(value) || !persists(owner.machine))
          return [];

        return batches.some((b) => b.acknowledges.includes(value) && landedBy(b, c.tab, c.step))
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
 * tab open no batch is answered before one issued ahead of it. A batch its open's death answered
 * for (`answered` none) heard nothing, and is judged by its fate alone.
 */
export const answersInOrder: Rule = {
  rule: "Host I8",
  breaches: (run) => {
    const last = new Map<string, Batch>();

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

      return early
        ? [
            `Host I8: batch ${n} of tab ${openOf(b)} was answered before the batch issued ahead of it`,
          ]
        : [];
    });
  },
};
