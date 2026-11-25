import type { Fault } from "./faults.ts";
import { hostFaults } from "./host-faults.ts";
import { hostWorldFaults } from "./host-world-faults.ts";
import { recordFaults } from "./record-faults.ts";
import { releaseFaults } from "./release-faults.ts";
import { restoreFaults } from "./restore-faults.ts";
import { writeAheadFaults } from "./write-ahead-faults.ts";

// A default pair sweep shard whose fixtures' lifecycle words are crossed three deep: the twins'
// only target, so the hand-written tests of their originals are left out.
const SWEEP = "tests/generated/pairs-2.test.ts";

// RETURN_TYPE: a Fault, whose edits list the literals alone would narrow.
const twin = (of: Fault, rule: string, tests: ReadonlyArray<string> = [SWEEP]): Fault => ({
  name: `${of.name}-swept`,
  tests,
  says: `${of.says}, found by the sequence sweep alone`,
  rule,
  edits: of.edits,
});

const original = (faults: ReadonlyArray<Fault>, name: string) =>
  faults.find((f) => f.name === name) ?? { name, tests: [], says: name, rule: "", edits: [] };

/**
 * Wrong runtimes the pair sweep's sequences must find on their own: each plants a hand-tested
 * fault's edits with only the sweep's file as its target, and one leaves the store out of the
 * sweep's whole-state summary, which its two-witness check must catch.
 */
export const sequenceFaults: ReadonlyArray<Fault> = [
  twin(original(releaseFaults, "dispose-clears-kept"), "Records I4"),
  twin(original(recordFaults, "capture-ignores-fate"), "Records I4"),
  twin(original(restoreFaults, "forget-over-pending-write"), "Records I20 (forget)"),
  twin(original(recordFaults, "crash-heard-not-sent"), "WriteAhead I17"),
  twin(original(writeAheadFaults, "acknowledged-before-landing"), "WriteAhead I15"),
  twin(original(hostFaults, "marks-not-recarried"), "Host I9", [
    "tests/generated/sequences.transfers.stress.test.ts",
    "tests/generated/sequences.number-input.stress.test.ts",
  ]),
  twin(original(hostWorldFaults, "fate-out-of-order"), "Host I8", [
    "tests/generated/pairs-0.test.ts",
    "tests/generated/pairs-3.test.ts",
  ]),
  {
    name: "summary-drops-store",
    tests: [SWEEP],
    says: "the sweep's whole-state summary leaves out the store's records, so two states the store tells apart merge",
    rule: "Records R13 (whole-state summary)",
    edits: [
      {
        file: "src/host/testing/run.ts",
        find: "      records: saved.scope.records,",
        replace: "      records: [],",
      },
    ],
  },
];
