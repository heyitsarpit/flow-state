import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { Option } from "effect";
import { manifests } from "../../fixtures/index.ts";
import { pairSweep, type Samples } from "../../src/host/testing/index.ts";
import { bench } from "../declare.ts";

const repo = join(import.meta.dirname, "..", "..", "..", "..");

// The longest a tooling run may take before it counts as stuck.
const LIMIT_MS = 30 * 60 * 1000;

const count = (out: string, pattern: RegExp) => Number(pattern.exec(out)?.[1] ?? Number.NaN);

// One run of a workspace script under `/usr/bin/time -l`, which reports its peak resident memory.
const runScript = (script: string) => {
  const start = performance.now();

  const done = spawnSync("/usr/bin/time", ["-l", "nub", "run", script], {
    cwd: repo,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: LIMIT_MS,
    maxBuffer: 256 * 1024 * 1024,
  });

  const ms = performance.now() - start;
  const out = `${done.stdout}\n${done.stderr}`;

  return {
    ms,
    out,
    status: done.status ?? -1,
    peakBytes: count(out, /^\s*(\d+)\s+maximum resident set size/mu),
    tests: count(out, /^\s*Tests\s+.*?(\d+)\s+passed/mu),
    failed: count(out, /^\s*Tests\s+.*?(\d+)\s+failed/mu),
  };
};

type Script = "test" | "test:stress" | "faults";

// What a run's output shows: tests run and failed, peak memory, and for the faults run, how many
// of its planted faults were caught.
const countersOf = (script: Script, done: ReturnType<typeof runScript>) => {
  const ran = {
    exit: done.status,
    tests: Number.isNaN(done.tests) ? 0 : done.tests,
    failed: Number.isNaN(done.failed) ? 0 : done.failed,
    peakMiB: Math.round(done.peakBytes / 1024 / 1024),
  };

  const caught = /faults caught: (\d+) of (\d+)/u.exec(done.out);

  if (script !== "faults") {
    if (ran.tests === 0) throw new Error(`${script} ran no tests (exit ${done.status})`);

    return ran;
  }

  if (caught === null) throw new Error("the faults run printed no caught count");

  return { ...ran, caught: Number(caught[1]), planted: Number(caught[2]) };
};

const toolingSubject = async (script: Script) => ({
  op: async () => {
    const done = runScript(script);

    return { units: 1, counters: countersOf(script, done), sample: Option.some(done.ms) };
  },
  // The script is one the workspace runs: `nub run` lists it.
  proof: async () => {
    const listed = spawnSync("nub", ["run"], { cwd: repo, encoding: "utf8", timeout: 30_000 });
    const names = `${listed.stdout}\n${listed.stderr}`.split("\n").map((l) => l.trim());

    return names.includes(`- ${script}`)
      ? Option.none()
      : Option.some(`nub run lists no ${script} script`);
  },
  shape: async () => ({}),
});

/**
 * Every `tooling` bench: the wall time of the package suite, the stress run and the planted
 * faults, each run once from the workspace root, with tests run, failures, peak memory and, for
 * the faults, how many of the planted faults were caught.
 */
export const toolingBenches = (["test", "test:stress", "faults"] as const).map((script) =>
  bench({
    id: `tooling.${script.replace(":", "-")}.wall-ms`,
    concern: "tooling",
    tags: ["command", script],
    size: { n: 1, unit: "run" },
    headline: ["median"],
    budget: Option.none(),
    workers: 1,
    minRuns: 1,
    warm: false,
    timeoutMs: Option.some(30 * 60 * 1000),
    load: () => toolingSubject(script),
  }),
);

// The depths a pair sweep's sequences are timed at: the usual tier's and the stress tier's.
const DEPTHS = [2, 3, 4, 5] as const;

// One pair sweep's sequences alone, to a depth: no cells and no rules judged, so the time is the
// search's, which sets each tier's depth.
const sequenceSubject = async (samples: Samples, depth: number) => ({
  op: async () => {
    const start = performance.now();
    const { sequences } = pairSweep(samples, { properties: [], seeds: [], stopAt: [], depth });
    const last = sequences.depths.at(-1)?.summaries ?? 0;

    return {
      units: 1,
      counters: { summaries: last, saturated: Option.isSome(sequences.saturated) ? 1 : 0 },
      sample: Option.some(performance.now() - start),
    };
  },
  proof: async () => Option.none(),
  shape: async () => ({ depth }),
});

/**
 * One `tooling` bench per persisted pairs entry and depth: the wall time of its pair sweep's
 * sequences to that depth, with the distinct summaries its last depth reached. The tiers' depths in
 * `tests/generated/pairs.ts` and `tests/generated/sequences.ts` are read from these.
 */
export const sequenceBenches = manifests
  .flatMap((m) => m.pairs)
  .filter((p) => p.reach.persisted)
  .flatMap(({ samples }) =>
    DEPTHS.map((depth) =>
      bench({
        id: `tooling.sequences.${samples.id}.depth-${String(depth)}.wall-ms`,
        concern: "tooling",
        tags: ["sequences", samples.id],
        size: { n: depth, unit: "depth" },
        headline: ["median"],
        budget: Option.none(),
        workers: 1,
        minRuns: 1,
        warm: false,
        timeoutMs: Option.some(10 * 60 * 1000),
        load: () => sequenceSubject(samples, depth),
      }),
    ),
  );
