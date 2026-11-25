// A test that fails on its time limit is never a fault's catch: under a parallel run's load a slow
// target can time out with the fault planted or not, so the clock, not an assertion or a run rule,
// failed it. A run whose only failures are time limits is not judged (or is run again alone). Red
// until the verdict tells a timeout from a failed assertion; the build wires this file into
// `nub run faults` beside verdict.test.ts.
//
//   node --experimental-strip-types tools/faults/timeout.test.ts
import assert from "node:assert/strict";
import { credited, verdictOf } from "./verdict.ts";

const summary = (tests: string, files: string) => ` Test Files  ${files}\n      Tests  ${tests}\n`;

const timedOut = [
  " FAIL  packages/flow-state-v3/tests/generated/pairs-0.stress.test.ts > the pair sweep over every drive seed, shard 0 of 4 > shop-store: every reachable (phase, fault) cell keeps every run rule, and the unreachable ones are named",
  "Error: Test timed out in 22000ms.",
  "If this is a long-running test, pass a timeout value as the last argument or configure it globally with \"testTimeout\".",
  summary("1 failed | 7 passed (8)", "1 failed (1)"),
].join("\n");

const verdict = verdictOf({ kind: "ran", passed: false, out: timedOut });

assert.ok(!verdict.startsWith("caught"), `a run whose only failure is a time limit is not a catch: ${verdict}`);

// One timed-out test beside one failed assertion is caught, by the assertion alone.
const mixed = [
  " FAIL  packages/flow-state-v3/tests/a.test.ts > a > times out",
  "Error: Test timed out in 5000ms.",
  " FAIL  packages/flow-state-v3/tests/a.test.ts > a > breaks",
  "AssertionError: expected 1 to be 2",
  summary("2 failed | 6 passed (8)", "1 failed (1)"),
].join("\n");

assert.ok(verdictOf({ kind: "ran", passed: false, out: mixed }).startsWith("caught"));
assert.deepEqual(
  credited(verdictOf({ kind: "ran", passed: false, out: timedOut }), [
    "packages/flow-state-v3/tests/generated/pairs-0.stress.test.ts > the pair sweep over every drive seed, shard 0 of 4 > shop-store: every reachable (phase, fault) cell keeps every run rule, and the unreachable ones are named",
  ], new Set()).tests,
  [],
  "a timed-out test is credited with no catch",
);

console.log("timeout: ok");
