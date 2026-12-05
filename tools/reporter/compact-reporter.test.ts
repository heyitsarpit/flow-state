// The compact reporter on synthetic vitest results: a failure prints its name, file, first in-package
// frame, expected, actual, capped diff and own logs; a pass prints nothing; the last line is the
// parseable summary; colour only when asked. Two planted wrong reporters (one drops a failure, one
// prints a passing name) must each be caught by the same check.
//
//   node --experimental-strip-types tools/reporter/compact-reporter.test.ts
import assert from "node:assert/strict";
import CompactReporter, { DIFF_LINES, LOG_LINES } from "./compact-reporter.ts";
import type { Options, ReportedError, ReportedTest } from "./compact-reporter.ts";

const root = "/repo";
const file = "/repo/packages/flow-state-v3/tests/a.test.ts";

const test = (
  fullName: string,
  state: "passed" | "failed" | "skipped",
  extra: { errors?: Array<ReportedError>; ms?: number; logs?: Array<string> } = {},
): ReportedTest => ({
  fullName,
  options: {},
  module: { moduleId: file, project: { config: { root } } },
  result: () => ({ state, errors: extra.errors }),
  diagnostic: () => ({ duration: extra.ms ?? 1 }),
  logs: () => (extra.logs ?? []).map((content) => ({ content })),
});

const failure: ReportedError = {
  message: "expected 1 to be 2",
  expected: "2",
  actual: "1",
  diff: Array.from({ length: 40 }, (_, i) => `- line ${i}`).join("\n"),
  stacks: [
    { file: "/repo/node_modules/vitest/dist/x.js", line: 1, column: 1 },
    { file: "/repo/packages/flow-state-v3/src/core/step.ts", line: 42, column: 7 },
  ],
};

type Make = new (options: Options) => CompactReporter;

const run = (Reporter: Make, tests: ReadonlyArray<ReportedTest>, color = false) => {
  const out: Array<string> = [];
  let clock = 0;
  const reporter = new Reporter({ out: (line) => out.push(line), color, now: () => (clock += 2500) });

  reporter.onTestRunStart();
  for (const t of tests) reporter.onTestCaseResult(t);
  reporter.onTestRunEnd([], []);

  return out;
};

// The check every reporter must pass; returns what is wrong, empty when nothing is.
const problems = (Reporter: Make): Array<string> => {
  const wrong: Array<string> = [];
  const out = run(Reporter, [
    test("suite > works fine", "passed"),
    test("suite > breaks", "failed", { errors: [failure], logs: Array.from({ length: 30 }, (_, i) => `log ${i}`) }),
    test("suite > later", "skipped"),
  ]);
  const text = out.join("\n");

  if (text.includes("works fine")) wrong.push("printed a passing name");
  if (!text.includes("FAIL packages/flow-state-v3/tests/a.test.ts > suite > breaks")) wrong.push("dropped the failure");
  if (!text.includes("at packages/flow-state-v3/src/core/step.ts:42:7")) wrong.push("no in-package frame");
  if (text.includes("node_modules")) wrong.push("printed a foreign frame");
  if (!text.includes("expected: 2") || !text.includes("actual:   1")) wrong.push("no expected and actual");
  if (out.filter((line) => line.includes("- line")).length !== DIFF_LINES) wrong.push("diff not capped");
  if (out.filter((line) => line.includes("log: log")).length !== LOG_LINES) wrong.push("logs not capped");
  if (out.at(-1) !== "tests passed=1 failed=1 skipped=1 time=2.5s") wrong.push(`summary was ${out.at(-1)}`);

  return wrong;
};

assert.deepEqual(problems(CompactReporter), []);

// An all-green run is one line.
assert.deepEqual(run(CompactReporter, [test("a", "passed"), test("b", "passed")]), [
  "tests passed=2 failed=0 skipped=0 time=2.5s",
]);

// Colour only when asked.
assert.ok(!run(CompactReporter, [test("a", "failed", { errors: [failure] })]).join("").includes("\u001b"));
assert.ok(run(CompactReporter, [test("a", "failed", { errors: [failure] })], true).join("").includes("\u001b"));

// Slow: over 3x the file median with enough tests; a quick file flags nothing.
const quick = Array.from({ length: 6 }, (_, i) => test(`q${i}`, "passed", { ms: 10 }));
const summary = (tests: ReadonlyArray<ReportedTest>) => run(CompactReporter, tests).at(-1) ?? "";

assert.ok(summary([...quick, test("lag", "passed", { ms: 2400 })]).includes("slow=1"));
assert.ok(!summary([test("big", "passed", { ms: 60_000 })]).includes("slow"));
assert.ok(!summary([...quick, test("ok", "passed", { ms: 30 })]).includes("slow"));
assert.ok(!summary([test("alone", "passed", { ms: 900 })]).includes("slow"));

// A passing test's own console output is never printed.
assert.deepEqual(run(CompactReporter, [test("noisy", "passed", { logs: ["USAGE flow <subcommand>", "trace"] })]), [
  "tests passed=1 failed=0 skipped=0 time=2.5s",
]);

// A matcher that compares numbers hands the reporter numbers, not text: they print, and the run's
// summary still ends the output.
const counted = run(CompactReporter, [
  test("numbers", "failed", { errors: [{ message: "expected 0 to be greater than 0", expected: 0, actual: 0 }] }),
]);

assert.ok(counted.includes("  expected: 0") && counted.includes("  actual:   0"));
assert.equal(counted.at(-1), "tests passed=0 failed=1 skipped=0 time=2.5s");

// Planted wrong reporters, each caught by the same check.
class DropsAFailure extends CompactReporter {
  override onTestCaseResult(t: ReportedTest) {
    if (t.result().state !== "failed") super.onTestCaseResult(t);
  }
}

class PrintsAPass extends CompactReporter {
  readonly #emit: (line: string) => void;

  constructor(options: Options) {
    super(options);
    this.#emit = options.out ?? (() => undefined);
  }

  override onTestCaseResult(t: ReportedTest) {
    if (t.result().state === "passed") this.#emit(`ok ${t.fullName}`);
    super.onTestCaseResult(t);
  }
}

assert.ok(problems(DropsAFailure).includes("dropped the failure"));
assert.ok(problems(PrintsAPass).includes("printed a passing name"));

console.log("compact-reporter: ok");
