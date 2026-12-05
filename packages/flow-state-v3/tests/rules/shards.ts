import { expect, it } from "vite-plus/test";
import type { Scripted } from "../../src/host/testing/index.ts";
import { every, LONG, type Positions, slices, sweep, swept } from "./sweep.ts";

/**
 * The items shard `shard` of `of` covers, so the shards take about the same work: the costliest
 * item first, each given to the shard with the least cost so far. Every item lands in exactly one
 * shard, and the choice is deterministic.
 */
export const shardOf = <T>(
  items: ReadonlyArray<T>,
  cost: (item: T) => number,
  shard: number,
  of: number,
) => {
  const load = Array.from({ length: of }, () => 0);
  const sized = items.map((item) => ({ item, cost: cost(item), owner: 0 }));

  for (const entry of sized.toSorted((a, b) => b.cost - a.cost)) {
    const least = load.indexOf(Math.min(...load));

    entry.owner = least;
    load[least] = (load[least] ?? 0) + entry.cost;
  }

  return sized.filter((entry) => entry.owner === shard).map((entry) => entry.item);
};

/** A Story's sweep cost: a run's work grows with its steps, and a sweep runs one at every position. */
export const sweepCost = (story: Scripted<string>) => (story.steps.length + 1) ** 2;

// How many reload positions the default suite samples in a Story: its middle and its end. The
// stress run sweeps every position.
const SAMPLED = 2;

// How many reload positions the stress run sweeps in a load Story, whose hundreds of steps are too
// many to sweep at every one.
const DEEP = 24;

// RETURN_TYPE: the Positions contract a sweep reads, which a bare predicate would widen.
const spaced = (count: number, length: number): Positions => {
  const stride = Math.max(1, Math.ceil(length / count));

  return (at) => at > 0 && (at % stride === 0 || at === length);
};

/**
 * The reload positions a sampled sweep of a Story of `length` steps forks at: {@link SAMPLED}
 * evenly spaced positions after its start, its last included.
 */
export const sampledPositions = (length: number) => spaced(SAMPLED, length);

/**
 * The reload positions a deep sweep of a load Story of `length` steps forks at: {@link DEEP}
 * evenly spaced positions after its start, its last included.
 */
export const deepPositions = (length: number) => spaced(DEEP, length);

/** The three reload sweeps: a reload that restores held writes, lands them, or attaches nothing. */
export type SweepMode = "abort" | "land" | "unattached";

/**
 * One shard of the reload sweeps under the modes given, all three by default. The rest's shards
 * split its Stories by `sweepCost` and sweep every position once per mode; the sampled shards split
 * every Story but the stress ones by length and sweep each at its {@link sampledPositions} in one
 * mode, the modes taking the Stories in turn. The stress shards each sweep every stress Story at
 * every `of`-th position, since one stress Story's sweep can outlast a shard's whole limit and its
 * cost by steps alone underrates it; across them every stress Story runs at every position once per
 * mode.
 */
export const sweepShard = (
  scope: "rest" | "sampled" | "stress" | "long",
  shard: number,
  of: number,
  ms: number,
  modes: ReadonlyArray<SweepMode> = ["abort", "land", "unattached"],
) => {
  const mine = {
    rest: () =>
      shardOf(
        slices.rest.filter((s) => !slices.long.includes(s)),
        sweepCost,
        shard,
        of,
      ),
    sampled: () => shardOf(slices.rest, (s) => s.steps.length + 1, shard, of),
    stress: () => slices.stress,
    long: () => slices.long,
  }[scope]();

  const positionsFor = {
    rest: () => every,
    sampled: (story: Scripted<string>) => sampledPositions(story.steps.length),
    stress: () => (at: number) => at % of === shard,
    long: () => every,
  }[scope];

  const stories = {
    rest: "every step of every fixture Story but the stress and long ones",
    sampled:
      "sampled steps of a third of the fixture Stories but the stress ones, each third its own mode",
    stress: "every step of every stress Story",
    long: `every step of the long Stories (${[...LONG].join(", ")})`,
  }[scope];

  const titles: Record<SweepMode, string> = {
    abort: `a reload at ${stories} breaks no rule`,
    land: `a reload that lands every held write unheard, at ${stories}, breaks no rule`,
    unattached: `a reload that attaches nothing, at ${stories}, breaks no rule`,
  };

  // A sampled shard sweeps each Story in one mode only, the modes taking its Stories in turn.
  const storiesOf = (mode: SweepMode) =>
    scope === "sampled" ? mine.filter((_, n) => n % modes.length === modes.indexOf(mode)) : mine;

  const runs: Record<SweepMode, () => ReturnType<typeof sweep>> = {
    abort: () => sweep(storiesOf("abort"), true, "abort", positionsFor),
    land: () => sweep(storiesOf("land"), true, "land", positionsFor),
    unattached: () => sweep(storiesOf("unattached"), false, "abort", positionsFor),
  };

  for (const mode of modes)
    it(
      titles[mode],
      async () => {
        const result = await runs[mode]();
        swept(result);

        // A long Story is swept whole here: one variant at every position, each run or skipped.
        if (scope === "long")
          expect(result.variants).toBe(
            slices.long.reduce((n, story) => n + story.steps.length + 1, 0),
          );
      },
      ms,
    );
};
