// The repo's vitest reporter: what matters first, in as few lines as possible. A passing test prints
// nothing. Each failure prints its file and full name, the first stack frame inside
// packages/flow-state-v3, the message, expected and actual with a diff capped at DIFF_LINES, and that
// test's own console logs capped at LOG_LINES. A test is flagged slow when it runs more than
// SLOW_FACTOR times the median of its file (once the file has MEDIAN_MIN tests and the test took at
// least SLOW_FLOOR_MS, so a file of microsecond tests does not flag noise). The last line is one
// parseable summary: `tests passed=N failed=N skipped=N time=Ns`, with `slow=N` and `errors=N` before
// time only when above 0 (errors: a module or the run failed outside any test). Colour only on a TTY. Exit codes are vitest's own.
import { relative } from "node:path";

export const DIFF_LINES = 20;
export const LOG_LINES = 10;
export const SLOW_FACTOR = 3;
export const SLOW_FLOOR_MS = 2000;
export const MEDIAN_MIN = 5;
const SLOW_LISTED = 5;
const WIDTH = 160;
const FRAME = "packages/flow-state-v3/";

export type ReportedError = {
  readonly message?: string;
  readonly stack?: string;
  readonly stacks?: ReadonlyArray<{ readonly file: string; readonly line: number; readonly column: number }>;
  // Vitest passes the matcher's own values: a string for most, a number for `toBeGreaterThan`.
  readonly expected?: unknown;
  readonly actual?: unknown;
  readonly diff?: string;
};

export type ReportedTest = {
  readonly fullName: string;
  readonly options: { readonly fails?: boolean | undefined };
  readonly module: {
    readonly moduleId: string;
    readonly project: { readonly config: { readonly root: string } };
  };
  readonly result: () => {
    readonly state: string;
    readonly errors?: ReadonlyArray<ReportedError> | undefined;
  };
  readonly diagnostic: () => { readonly duration: number } | undefined;
  readonly logs: () => ReadonlyArray<{ readonly content: string }>;
};

export type ReportedModule = { readonly moduleId: string; readonly errors: () => ReadonlyArray<ReportedError> };

export type Options = { readonly out?: (line: string) => void; readonly color?: boolean; readonly now?: () => number };

const ansi = /\u001b\[[0-9;]*m/gu;

const flat = (value: unknown): string =>
  (typeof value === "string" ? value : (JSON.stringify(value) ?? String(value))).replace(/\s*\n\s*/gu, " ");
const clip = (text: string): string => (text.length > WIDTH ? `${text.slice(0, WIDTH - 1)}…` : text);
const lines = (text: string): Array<string> => text.split("\n").map((line) => line.trimEnd());
const capped = (all: ReadonlyArray<string>, max: number): Array<string> =>
  all.length > max ? [...all.slice(0, max), `… ${all.length - max} more lines`] : [...all];

const median = (values: ReadonlyArray<number>): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

/** The first stack frame inside the package, as `path:line:col`, or undefined. */
export const packageFrame = (error: ReportedError, root: string): string | undefined => {
  const parsed = error.stacks?.find((frame) => frame.file.includes(FRAME) && !frame.file.includes("node_modules"));

  if (parsed !== undefined) return `${relative(root, parsed.file)}:${parsed.line}:${parsed.column}`;

  const text = (error.stack ?? "").split("\n").find((line) => line.includes(FRAME) && !line.includes("node_modules"));
  const at = text?.match(/(\S*packages\/flow-state-v3\/[^\s)]*?:\d+:\d+)/u)?.[1];

  return at === undefined ? undefined : relative(root, at.replace(/^file:\/\//u, ""));
};

export default class CompactReporter {
  readonly #out: (line: string) => void;
  readonly #color: boolean;
  readonly #now: () => number;
  readonly #tests: Array<ReportedTest> = [];
  #start = 0;

  constructor(options: Options = {}) {
    this.#out = options.out ?? ((line) => void process.stdout.write(`${line}\n`));
    this.#color = options.color ?? process.stdout.isTTY === true;
    this.#now = options.now ?? Date.now;
  }

  onTestRunStart() {
    this.#start = this.#now();
    this.#tests.length = 0;
  }

  onTestCaseResult(test: ReportedTest) {
    this.#tests.push(test);
  }

  onTestRunEnd(
    modules: ReadonlyArray<ReportedModule>,
    unhandled: ReadonlyArray<ReportedError>,
  ) {
    const counts = { passed: 0, failed: 0, skipped: 0 };
    const byFile = new Map<string, Array<{ readonly test: ReportedTest; readonly ms: number }>>();

    for (const test of this.#tests) {
      const result = test.result();

      if (result.state === "failed") {
        counts.failed += 1;
        this.#failure(test, result.errors ?? []);
      } else if (result.state === "skipped") counts.skipped += 1;
      else if (result.state === "passed") {
        counts.passed += 1;

        const ms = test.diagnostic()?.duration;

        if (ms !== undefined) byFile.set(test.module.moduleId, [...(byFile.get(test.module.moduleId) ?? []), { test, ms }]);
      }
    }

    const slow = this.#slow(byFile);
    const broken = [
      ...modules.flatMap((module) => module.errors().map((error) => ({ where: module.moduleId, error }))),
      ...unhandled.map((error) => ({ where: "unhandled", error })),
    ];

    for (const { where, error } of broken) {
      this.#out(this.#paint("31", `ERROR ${where}`));
      for (const line of capped(lines((error.message ?? "").replace(ansi, "")), 3)) this.#out(`  ${clip(line)}`);
    }
    for (const { line } of slow.slice(0, SLOW_LISTED)) this.#out(this.#paint("33", line));
    if (slow.length > SLOW_LISTED) this.#out(this.#paint("33", `slow: ${slow.length - SLOW_LISTED} more`));

    const seconds = ((this.#now() - this.#start) / 1000).toFixed(1);
    const flags = [slow.length > 0 ? `slow=${slow.length}` : "", broken.length > 0 ? `errors=${broken.length}` : ""];

    this.#out(
      this.#paint(
        counts.failed + broken.length > 0 ? "31" : "2",
        [`tests passed=${counts.passed} failed=${counts.failed} skipped=${counts.skipped}`, ...flags.filter(Boolean), `time=${seconds}s`].join(" "),
      ),
    );
  }

  #paint(code: string, text: string): string {
    return this.#color ? `\u001b[${code}m${text}\u001b[0m` : text;
  }

  #slow(
    byFile: ReadonlyMap<string, ReadonlyArray<{ readonly test: ReportedTest; readonly ms: number }>>,
  ): Array<{ readonly line: string; readonly ms: number }> {
    const found: Array<{ readonly line: string; readonly ms: number }> = [];

    for (const entries of byFile.values()) {
      const mid = median(entries.map((entry) => entry.ms));

      for (const { test, ms } of entries) {
        const overFile = entries.length >= MEDIAN_MIN && ms >= SLOW_FLOOR_MS && ms > SLOW_FACTOR * mid;

        if (overFile) {
          const root = test.module.project.config.root;

          found.push({
            line: `slow ${relative(root, test.module.moduleId)} > ${test.fullName} ${Math.round(ms)}ms (file median ${Math.round(mid)}ms)`,
            ms,
          });
        }
      }
    }

    return found.sort((a, b) => b.ms - a.ms);
  }

  #failure(test: ReportedTest, errors: ReadonlyArray<ReportedError>) {
    const root = test.module.project.config.root;

    this.#out(this.#paint("31", `FAIL ${relative(root, test.module.moduleId)} > ${test.fullName}`));
    for (const error of errors) {
      const frame = packageFrame(error, root);

      if (frame !== undefined) this.#out(`  at ${frame}`);
      for (const line of capped(lines((error.message ?? "").replace(ansi, "")), 3)) this.#out(`  ${clip(line)}`);
      if (error.expected !== undefined) this.#out(`  expected: ${clip(flat(error.expected))}`);
      if (error.actual !== undefined) this.#out(`  actual:   ${clip(flat(error.actual))}`);
      if (error.diff !== undefined) {
        const diff = this.#color ? error.diff : error.diff.replace(ansi, "");

        const shown = lines(diff).filter((line) => line.trim() !== "" && !/^[-+] (Expected|Received)$/u.test(line.replace(ansi, "")));

        for (const line of capped(shown, DIFF_LINES)) this.#out(`  ${clip(line)}`);
      }
    }
    for (const log of capped(test.logs().flatMap((entry) => lines(entry.content)).filter((line) => line !== ""), LOG_LINES))
      this.#out(`  log: ${clip(log)}`);
  }
}
