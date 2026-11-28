import { Option, Schema } from "effect";
import { Evidence, StepData } from "../../src/host/internals.ts";
import type { Cut, Rule, StoryRun } from "../../src/host/testing/index.ts";
import { TraceRecord } from "../../src/host/trace.ts";
import { putBy } from "./records.ts";
import { makeRule } from "./broken.ts";

const checkpointCut = (run: StoryRun<string>, name: string) =>
  Option.fromUndefinedOr(Object.entries(run.checkpoints).find(([key]) => key === name)?.[1]);

const cutAfter = (run: StoryRun<string>, n: number) => {
  const next = run.steps[n + 1];

  if (next === undefined) return Option.some(run.end);

  return StepData.$is("checkpoint")(next) ? checkpointCut(run, next.name) : Option.none();
};

// The fields of a lane record that make its identity Owing (Restore model; WriteAhead R5).
const LaneOwing = Schema.fromJsonString(
  Schema.Struct({ machine: Schema.String, name: Schema.String, inFlight: Schema.Boolean }),
);

const sleepingOwed = (cut: Cut, n: number, put: ReadonlySet<string>) => {
  const live = new Set<string>(cut.inspection.actors.map((a) => a.actor));

  // A record the Story put in the store itself is not judged (Stories R11).
  const runtimes = (key: string) => {
    const text = cut.records.stored.get(key);

    return text !== undefined && !put.has(`${key}\n${text}`);
  };

  const asleep = (actor: string) => !live.has(actor) && runtimes(`actor/${actor}`);

  const rows = cut.inspection.owed
    .filter((row) => asleep(row.actor))
    .map(
      (row) =>
        `Restore I1: after the reload at step ${n}, ${row.actor} has an actor record and an owed ${row.operation} ${row.channel} ${row.reason} ending (${row.delivery}) but no incarnation`,
    );

  // A start rewrites each lane it adopts Held, so a lane record still in flight after the boot
  // belongs to an Owing identity left asleep.
  const lanes = [...cut.records.stored].flatMap(([key, text]) =>
    key.startsWith("lane/") && runtimes(key)
      ? Option.toArray(Schema.decodeUnknownOption(LaneOwing)(text)).flatMap((l) =>
          l.inFlight && asleep(`${l.machine}/${l.name}`)
            ? [
                `Restore I1: after the reload at step ${n}, ${l.machine}/${l.name} has an actor record and a lane in flight (${key}) but no incarnation`,
              ]
            : [],
        )
      : [],
  );

  return [...rows, ...lanes];
};

// Whether the boot of the reload at step `n` found the store unreadable: it reported StorageFailure
// naming no record, so the tab runs on with no persistence and restores nothing (Restore R9).
const loadRefused = (run: StoryRun, n: number) => {
  const from = run.trace.events.findIndex(
    (e) => TraceRecord.$is("Step")(e.record) && e.record.index === n,
  );

  const after = run.trace.events.slice(from + 1);
  const to = after.findIndex((e) => TraceRecord.$is("Step")(e.record));

  return (
    from >= 0 &&
    (to < 0 ? after : after.slice(0, to)).some(
      (e) =>
        TraceRecord.$is("Runtime")(e.record) &&
        Evidence.$is("Reported")(e.record.evidence) &&
        e.record.evidence.code === "StorageFailure" &&
        Option.isNone(e.record.evidence.record),
    )
  );
};

/**
 * Restore I1, at a cut taken right after a reload: an Owing identity whose actor record restores
 * is live after ready, so no identity owed an ending has an actor record and no incarnation.
 *
 * **Gotchas**
 *
 * - Exempt by the Spec: an identity whose record is absent (disposeActor removed it), quarantined
 *   or reset keeps its endings waiting for an adopting ensure. Only absence has a public read; no
 *   fixture quarantines or resets a record, so those two are not told apart here.
 * - An Owing identity by a lane record in flight is judged by its lane record, which its start
 *   rewrites Held. Not judged: "every other record is still only a record".
 * - A reload whose load the store refused restores nothing (Restore R9), so it is not judged.
 */
export const owingRestoredLive: Rule = makeRule("Restore I1", (run) =>
  run.steps.flatMap((step, n) =>
    StepData.$is("reload")(step) && !loadRefused(run, n)
      ? Option.match(cutAfter(run, n), {
          onNone: () => [],
          onSome: (cut) => sleepingOwed(cut, n, putBy(run)),
        })
      : [],
  ),
);
