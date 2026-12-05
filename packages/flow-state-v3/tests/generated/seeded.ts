import { expect, it } from "vite-plus/test";
import { propertyTest, PropertyTestFailed } from "../../src/host/testing/index.ts";
import { LIMITS, limitFrom } from "../limits.ts";
import { rules } from "../rules/rules.ts";
import { samples, seeds, stressSamples } from "./fixtures.ts";

// A test's limit grows with the seeds it runs, so `FLOW_SEEDS` lengthens it with the run.
const perSeed = (profile: "usual" | "stress", id: string) => {
  if (profile === "usual") return LIMITS.usualSeed;

  return id === "palette" ? LIMITS.paletteStressSeed : LIMITS.stressSeed;
};

const limitOf = (profile: "usual" | "stress", id: string, count: number) =>
  limitFrom(perSeed(profile, id) * count);

type Shard = readonly [index: number, of: number];

const inShard = ([index, of]: Shard, i: number) => i % of === index;

/**
 * The part of a profile's runs one file declares: the fixtures it picks, its shard of them, and
 * its shard of the seeds. Across the files of a split every fixture runs every seed once.
 */
export type SeededPart = {
  readonly fixtures: (id: string) => boolean;
  readonly fixtureShard: Shard;
  readonly seedShard: Shard;
};

/** Every fixture at every seed, in one file. */
export const whole: SeededPart = { fixtures: () => true, fixtureShard: [0, 1], seedShard: [0, 1] };

/**
 * Every fixture at its first seed only: the default suite's sample of a profile's seeds. No index
 * but the first is a multiple of an infinite shard count.
 */
export const firstSeed: SeededPart = {
  fixtures: () => true,
  fixtureShard: [0, 1],
  seedShard: [0, Number.POSITIVE_INFINITY],
};

/**
 * Declares one test per fixture: its runs of a profile from the fixed seeds keep every run rule.
 */
export const seededRuns = (profile: "usual" | "stress", part: SeededPart = whole) => {
  const picked = (profile === "stress" ? stressSamples : samples)
    .filter((s) => part.fixtures(s.id))
    .filter((_, i) => inShard(part.fixtureShard, i));

  const runs = seeds(profile).filter((_, i) => inShard(part.seedShard, i));

  for (const sampled of picked)
    it(
      `${sampled.id}: ${profile} runs from fixed seeds keep every run rule`,
      async () => {
        const failures = await propertyTest(sampled, {
          profile,
          properties: rules,
          seeds: runs,
        }).then(
          (r) => r.failures,
          (e) => {
            if (e instanceof PropertyTestFailed) return e.result.failures;
            throw e;
          },
        );

        expect(
          failures.map(
            (f) => `${f.rule} from seed ${f.seed}:\n${f.breaches.join("\n")}\n${f.story}`,
          ),
        ).toEqual([]);
      },
      limitOf(profile, sampled.id, runs.length),
    );
};
