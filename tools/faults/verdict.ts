// How the faults runner judges one test run: the run's outcome, its printed summary, and its
// verdict on a planted fault.

export type Run =
  | { readonly kind: "ran"; readonly passed: boolean; readonly out: string }
  | { readonly kind: "broken"; readonly why: string };

export const summaryOf = (out: string) => /^\s*Tests\s+(.*)$/mu.exec(out)?.[1]?.trim();

export const filesOf = (out: string) => /^\s*Test Files\s+(.*)$/mu.exec(out)?.[1]?.trim() ?? "";

// The failed tests a run names, each once, as "file > describe > title".
export const failedTestsOf = (out: string) => [
  ...new Set([...out.matchAll(/^\s*FAIL\s+(\S+ > .*?)\s*$/gmu)].map((match) => match[1] ?? "")),
];

// The failed tests a run names whose error is a time limit. Tests that share one error print as
// consecutive FAIL lines before it, so the error belongs to the whole group.
export const timedOutTestsOf = (out: string) => {
  const timedOut = new Set<string>();
  const group: Array<string> = [];
  let closed = false;

  for (const line of out.split("\n")) {
    const test = /^\s*FAIL\s+(\S+ > .*?)\s*$/u.exec(line)?.[1];

    if (test !== undefined) {
      if (closed) group.length = 0;
      closed = false;
      group.push(test);
    } else if (group.length > 0) {
      closed = true;

      if (/Test timed out in \d+ms/u.test(line)) for (const name of group) timedOut.add(name);
    }
  }

  return timedOut;
};

// The failed tests a run names that failed on an assertion or a rule, not on a time limit.
export const judgedTestsOf = (out: string) => {
  const timedOut = timedOutTestsOf(out);

  return failedTestsOf(out).filter((test) => !timedOut.has(test));
};

// Whether a run shows a failed test: in its summary, or as a failed test's own line. A run stopped
// at its first failure can print a summary without it; a file that would not load fails no test.
const failedTest = (summary: string, out: string) =>
  /\d+ failed/u.test(summary) || /^\s*FAIL\s+\S+ > /mu.test(out);

// A run's verdict on a planted fault: caught only when the run fails and shows a failed test; a
// failing exit with no failed test (a file that would not load) is not judged.
export const verdictOf = (result: Run) => {
  if (result.kind === "broken") return `NOT JUDGED (${result.why})`;
  const summary = summaryOf(result.out);

  if (summary === undefined) return "NOT JUDGED (no test summary)";

  if (result.passed) return "MISSED";

  if (!failedTest(summary, result.out)) return "NOT JUDGED (no failed test)";

  // The clock, not an assertion or a run rule, failed a test that ran out of time: under load a
  // slow target times out with the fault planted or not.
  if (failedTestsOf(result.out).length > 0 && judgedTestsOf(result.out).length === 0)
    return `NOT JUDGED (only time limits failed: ${timedOutTestsOf(result.out).size})`;

  // A run stopped at its first failure exits non-zero with a partial summary.
  return `caught (${summary}${filesOf(result.out) === "" ? "" : `; test files ${filesOf(result.out)}`})`;
};

// A file's text with each of its edits applied in turn, each `find` occurring exactly once in the
// text as the edits before it left it; undefined when one does not, or when the edits leave the
// text as it was (a plant that changes no line), so the fault is stale.
export const applyEdits = (
  text: string,
  edits: ReadonlyArray<{ readonly find: string; readonly replace: string }>,
): string | undefined => {
  const planted = edits.reduce<string | undefined>(
    (current, edit) =>
      current === undefined || current.split(edit.find).length !== 2
        ? undefined
        : current.replace(edit.find, () => edit.replace),
    text,
  );

  return planted === text ? undefined : planted;
};

// A fault's verdict once the tests already red in the unchanged run are set aside: the failed tests
// it is credited with, and MISSED when only such tests failed. A verdict that is no catch credits
// no test.
export const credited = (verdict: string, failed: ReadonlyArray<string>, knownRed: ReadonlySet<string>) => {
  const tests = verdict.startsWith("caught") ? failed.filter((test) => !knownRed.has(test)).toSorted() : [];

  return {
    verdict: verdict.startsWith("caught") && tests.length === 0 ? "MISSED (only tests red in the unchanged run failed)" : verdict,
    tests,
  };
};

// Whether a planted copy type-checks, and the compiler's first error when it does not.
export type Compile = { readonly kind: "compiles" } | { readonly kind: "fails"; readonly why: string };

// A fault's verdict over its target files alone. The planted copy must type-check first: a plant
// that does not compile is NOT JUDGED and runs no test, so a test that fails on its crash is never
// its catch. The run stops at its first failing test unless a target holds a test red in the
// unchanged run (or every catch is asked for), and a stopped run that lost its failed test's report
// runs the same targets again whole. A fault its targets let through is MISSED: no other file runs,
// so a wrong target shows as a miss and is re-aimed.
export const judge = async (
  asked: {
    readonly files: ReadonlyArray<string>;
    readonly pkg: string;
    readonly knownRed: ReadonlySet<string>;
    readonly everyCatch: boolean;
  },
  steps: {
    readonly compile: () => Promise<Compile>;
    readonly run: (files: ReadonlyArray<string>, flags: ReadonlyArray<string>) => Promise<Run>;
  },
) => {
  const compiled = await steps.compile();

  if (compiled.kind === "fails") return { verdict: `NOT JUDGED (the planted copy does not compile: ${compiled.why})`, tests: [] };
  const { run } = steps;
  const paths = new Set(asked.files.map((file) => `${asked.pkg}/${file}`));
  const mayBail = !asked.everyCatch && ![...asked.knownRed].some((test) => paths.has(test.split(" > ")[0] ?? ""));
  const first = await run(asked.files, mayBail ? ["--bail=1"] : []);
  const result = verdictOf(first) === "NOT JUDGED (no failed test)" ? await run(asked.files, []) : first;

  return credited(verdictOf(result), result.kind === "ran" ? judgedTestsOf(result.out) : [], asked.knownRed);
};

// What a run is asked for: every fault, or with `--only` (repeatable) the named ones in the order
// given; `--background` for a low-priority run. An unknown flag (`--only=x` included), a name not
// after `--only`, `--only` with no name, a duplicated name or an unknown name is refused, so a typo
// never passes for a clean run.
export const parseArgs = <F extends { readonly name: string }>(
  all: ReadonlyArray<F>,
  argv: ReadonlyArray<string>,
): { readonly faults: ReadonlyArray<F>; readonly only: boolean; readonly background: boolean } | { readonly refused: string } => {
  const names: Array<string> = [];
  // Where the reader is: before any `--only`, right after one (a name must follow), or among names.
  let at: "free" | "only" | "names" = "free";
  let only = false;
  let background = false;

  for (const arg of argv) {
    if (arg === "--background" || arg === "--only") {
      if (at === "only") return { refused: "--only names no fault" };
      background ||= arg === "--background";
      only ||= arg === "--only";
      at = arg === "--only" ? "only" : "free";
    } else if (arg.startsWith("-")) return { refused: `unknown flag ${arg}` };
    else if (at === "free") return { refused: `${arg} is not after --only` };
    else if (names.includes(arg)) return { refused: `${arg} named twice` };
    else {
      names.push(arg);
      at = "names";
    }
  }

  if (at === "only") return { refused: "--only names no fault" };
  const unknown = names.filter((name) => !all.some((fault) => fault.name === name));

  if (unknown.length > 0) return { refused: `no fault named ${unknown.join(", ")}` };

  return { faults: only ? names.flatMap((name) => all.filter((fault) => fault.name === name)) : all, only, background };
};
