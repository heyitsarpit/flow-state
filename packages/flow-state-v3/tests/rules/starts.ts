import { Evidence, StepShown } from "../../src/host/internals.ts";
import type { Cut, StoryRun } from "../../src/host/testing/index.ts";
import { makeRule } from "./broken.ts";

const unsaved = (cut: Cut, at: string) =>
  cut.inspection.owed
    .filter((r) => r.delivery === "Queued" || r.delivery === "Retrying")
    .filter((r) => !(r.channel === "unknown" && r.reason === "Restored"))
    .map(
      (r) =>
        `WriteAhead I20: at ${at}, ${r.actor}'s ${r.operation} ${r.channel} ${r.reason} is ${r.delivery} and in no owed record`,
    );

/**
 * WriteAhead I20, at every cut: the owed record lists every row owed to the identity because, at
 * a step's end, no row is Queued or Retrying (the step drains its mail) except an unknown
 * Restored, which the record holds.
 */
export const ownedRowsSaved = makeRule("WriteAhead I20", (run) => [
  ...Object.entries(run.checkpoints).flatMap(([name, cut]) => unsaved(cut, name)),
  ...unsaved(run.end, "the end"),
]);

// What a start reports between its Incarnated and its first turn: the published snapshot, each
// row it queues, each unknown Restored it owes, and each instance its boot reset (Restore R2).
const START_REPORTS: ReadonlySet<Evidence["_tag"]> = new Set<Evidence["_tag"]>([
  "Published",
  "Unparked",
  "Ended",
  "Reported",
]);

// A turn that starts or thaws an instance: the delivery point of the rows held for its address
// (Changes Holders), which it queues right after its record.
const startsInstance = (e: StoryRun["evidence"][number]) =>
  Evidence.$is("Turn")(e) &&
  e.steps.some((s) => StepShown.$is("Start")(s) || StepShown.$is("Thaw")(s));

/**
 * Actors R10, I40: a start is the one delivery point, so a row leaves Waiting (Unparked) only in
 * an identity's start, right after its Incarnated, or for a fragment instance in the turn that
 * starts or thaws it, right after its record; a boot, any other turn or a send queues no row.
 */
export const oneStart = makeRule("Actors R10", (run) => {
  let starting = false;

  return run.evidence.flatMap((e, n) => {
    if (Evidence.$is("Incarnated")(e) || startsInstance(e)) starting = true;
    else if (!START_REPORTS.has(e._tag)) starting = false;

    return Evidence.$is("Unparked")(e) && !starting
      ? [`Actors R10: record ${n} unparks ${e.operation} outside a start`]
      : [];
  });
});
