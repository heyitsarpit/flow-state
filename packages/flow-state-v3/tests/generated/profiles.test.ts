import { Duration, Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { LIMITS } from "../limits.ts";
import {
  generate,
  type Generated,
  print,
  profileTables,
  type Step,
} from "../../src/host/testing/index.ts";
import { samples as pay } from "../../fixtures/shop/stories/usual.ts";
import { samples } from "./fixtures.ts";

const SEEDS = Array.from({ length: 20 }, (_, n) => n + 1);

const millisOf = (step: Step) =>
  step._tag === "advance" ? Duration.toMillis(Duration.fromInputUnsafe(step.duration)) : 0;

// The virtual time at which a step began: every advance before it.
const timeAt = (steps: ReadonlyArray<Step>, at: number) =>
  steps.slice(0, Math.max(0, at)).reduce((t, s) => t + millisOf(s), 0);

// The lengths of runs of one sample step sent again and again.
const burstsOf = (steps: ReadonlyArray<Step>) => {
  const runs: Array<number> = [];

  for (const [n, s] of steps.entries())
    runs.push(s._tag === "send" && steps[n - 1] === s ? (runs.pop() ?? 0) + 1 : 1);

  return runs;
};

const band = (value: number, lo: number, hi: number) => value >= lo && value <= hi;

// The stress mixes, in percent, keyed as the run's tally names them.
const ANSWER_MIX = Object.fromEntries(profileTables.answers.stress);

const WRITE_MIX = Object.fromEntries(
  profileTables.writes.stress.map(([w, p]) => [`write ${w}`, p]),
);

const wordsOf = (run: { readonly steps: ReadonlyArray<Step> }) =>
  run.steps.flatMap((s) => (s._tag === "world" ? s.words : []));

const share = (part: number, whole: number) => (whole === 0 ? 0 : part / whole);

// What the tests read of a run: its steps, draws and offline span, and the calls and batches its
// end recorded. A whole run keeps every open's world alive through its cut, about 15 MB for a
// stress run, so the 1,380 stress runs are kept as this alone.
const kept = (r: Generated) => ({
  steps: r.steps,
  tally: r.tally,
  offline: r.offline,
  run: {
    steps: r.run.steps,
    end: { calls: r.run.end.calls, records: { batches: r.run.end.records.batches } },
  },
});

// The runs a profile's tests read, each of which must have run the app: a run with no evidence makes
// every mix below hold trivially, so it fails the whole file.
const runsOf = (profile: "usual" | "stress") => {
  const silent: Array<string> = [];

  const runs = samples.flatMap((sampled) =>
    SEEDS.map((seed) => {
      const generated = generate(sampled, { drawing: profile, seed });

      if (generated.run.evidence.length === 0) silent.push(generated.run.trace.storyId);

      return kept(generated);
    }),
  );

  expect(silent).toEqual([]);

  return runs;
};

// A describe's runs, drawn by its first test that reads them: their time is a test's, so the
// sequencer knows this file is long and starts it early.
// RETURN_TYPE: the made value's own type, read by every test of the describe.
const once = <A>(make: () => A): (() => A) => {
  const made: Array<A> = [];

  return () => {
    const known = made[0];

    if (known !== undefined) return known;

    const value = make();
    made.push(value);

    return value;
  };
};

describe("generated runs: seeds (Testing O6)", () => {
  it("the same seed gives the same steps and the same printed Story; another seed gives others", () => {
    // Seed 2's run is a long one; seed 3's ends in a disposal before it does much.
    const one = generate(pay, { drawing: "stress", seed: 2 });
    const again = generate(pay, { drawing: "stress", seed: 2 });
    const other = generate(pay, { drawing: "stress", seed: 4 });

    expect(again.steps).toEqual(one.steps);
    expect(print(pay, "x", again.steps)).toBe(print(pay, "x", one.steps));
    expect(other.steps).not.toEqual(one.steps);
    expect(one.run.evidence.filter((e) => e._tag === "Turn").length).toBeGreaterThan(10);
  });
});

describe("generated runs: the usual profile", () => {
  const usual = once(() => {
    const runs = runsOf("usual");

    return {
      steps: runs.flatMap((r) => r.steps),
      words: runs.flatMap(wordsOf),
      calls: runs.flatMap((r) => r.run.end.calls),
    };
  });

  it(
    "takes no reload, no disposal, and no lost or refused answer or write",
    () => {
      const { steps, words, calls } = usual();
      expect(
        steps.filter(
          (s) => s._tag === "reload" || s._tag === "disposeRuntime" || s._tag === "dispose",
        ),
      ).toEqual([]);
      expect(
        words.filter(
          (w) =>
            w._tag === "storage" || (w._tag === "wire" && (w.word === "drop" || w.word === "lose")),
        ),
      ).toEqual([]);
      expect(calls.filter((c) => c.status.startsWith("dropped"))).toEqual([]);
    },
    LIMITS.usualProfile,
  );

  it(
    "moves time by think times of 80 ms to 20 s, cut at answers, and the quiet phase's 2 minutes",
    () => {
      const { steps } = usual();
      expect(steps.filter((s) => millisOf(s) > 20_000 && millisOf(s) !== 120_000)).toEqual([]);
      expect(steps.some((s) => millisOf(s) >= 80)).toBe(true);
    },
    LIMITS.usualProfile,
  );

  it(
    "holds each answer for a latency and draws at most 5% domain failures",
    () => {
      const { words, calls } = usual();
      const failing = new Set(samples.flatMap((s) => s.failures));

      const failures = words.filter((w) => failing.has(w)).length;

      expect(
        share(calls.filter((c) => c.status === "answered" && c.step >= 0).length, calls.length),
      ).toBeGreaterThan(0.5);
      expect(0.05).toBeGreaterThanOrEqual(share(failures, calls.length));
    },
    LIMITS.usualProfile,
  );
});

describe("generated runs: the stress profile", () => {
  const stress = once(() => {
    const runs = runsOf("stress");

    return {
      runs,
      calls: runs.flatMap((r) => r.run.end.calls),
      batches: runs.flatMap((r) => r.run.end.records.batches),
      // Each distinct draw once: Arbitrary favours the ends of its range, so runs repeat a draw's
      // digit, and a repeated draw is one sample, not many.
      draws: new Map(runs.flatMap((r) => [...r.tally])),
    };
  });

  it(
    "has exactly one offline span of 5 to 120 s per run, in which every answer is lost or never comes",
    () => {
      const { runs } = stress();
      const spans = runs.flatMap((r) => Option.toArray(r.offline));

      const late = runs.flatMap((r) =>
        Option.match(r.offline, {
          onNone: () => [],
          onSome: (o) =>
            r.run.end.calls.filter(
              (c) =>
                c.step >= o.fromStep && c.step < o.untilStep && c.status !== "dropped at request",
            ),
        }),
      );

      expect(spans).toHaveLength(runs.length);
      expect(spans.filter((o) => !(o.fromStep < o.untilStep && o.untilStep < Infinity))).toEqual(
        [],
      );
      expect(
        spans.filter((o, n) => timeAt(runs[n]?.run.steps ?? [], o.untilStep) < o.until),
      ).toEqual([]);
      expect(spans.filter((o) => o.until - o.from < 5000 || o.until - o.from > 120_000)).toEqual(
        [],
      );
      expect(late).toEqual([]);
    },
    LIMITS.stressProfile,
  );

  it(
    "reloads, disposes, and bursts 50 to 2,000 sends",
    () => {
      const { runs } = stress();
      const steps = runs.flatMap((r) => r.steps);
      const bursts = runs.flatMap((r) => burstsOf(r.steps)).filter((n) => n >= 50);

      expect(steps.some((s) => s._tag === "reload")).toBe(true);
      expect(steps.some((s) => s._tag === "disposeRuntime")).toBe(true);
      expect(bursts.length).toBeGreaterThan(0);
      expect(bursts.filter((n) => n > 2000)).toEqual([]);
    },
    LIMITS.stressProfile,
  );

  const drawn = (kind: string) => [...stress().draws.values()].filter((k) => k === kind).length;

  // The shares drawn that fall outside three standard errors of their mix, in percent.
  const offMix = (mix: Readonly<Record<string, number>>) => {
    const total = Object.keys(mix).reduce((n, k) => n + drawn(k), 0);

    return Object.entries(mix).flatMap(([k, p]) => {
      const got = (100 * drawn(k)) / total;
      const tolerance = 300 * Math.sqrt(((p / 100) * (1 - p / 100)) / total);

      return band(got, p - tolerance, p + tolerance) ? [] : [`${k}: ${got} not ${p} of ${total}`];
    });
  };

  it(
    "draws each answer outside the offline span from its mix, within three standard errors",
    () => {
      expect(offMix(ANSWER_MIX)).toEqual([]);
    },
    LIMITS.stressProfile,
  );

  it(
    "draws each write from its mix, within three standard errors",
    () => {
      const { calls, batches } = stress();
      expect(offMix(WRITE_MIX)).toEqual([]);
      // The floor reads the batches the store answered (one landed or aborted by its tab's death
      // never met its drawn answer), refused as a drawn refusal says: `failed`, not a closed
      // connection's refusal of every later batch.
      const answered = batches.filter((b) => Option.isSome(b.answered));
      const drawnRefusals = answered.filter((b) => b.status === "refused" && b.reason === "failed");

      expect(share(drawnRefusals.length, answered.length)).toBeGreaterThan(0.05);
      expect(calls.filter((c) => c.status === "dropped at request").length).toBeGreaterThan(0);
    },
    LIMITS.stressProfile,
  );
});
