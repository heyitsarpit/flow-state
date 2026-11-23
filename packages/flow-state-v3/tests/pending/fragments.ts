import { expect } from "vite-plus/test";
import { Step, type Story, type StoryRun } from "../../src/host/testing/index.ts";
import { played } from "../rules/played.ts";
import { replayed } from "../rules/sweep.ts";
import { instanceRules } from "./rules/instances.ts";
import { oracles } from "./rules/oracles.ts";

/**
 * The evidence of a run with the given tag.
 */
export const tagged = (run: StoryRun, tag: string) => run.evidence.filter((e) => e._tag === tag);

/**
 * Runs a fragment Story as `played` does, then checks the instance rules (Changes I1, I2, I3, I8,
 * I10, I11 by the oracle of Changes T4) after every step it published.
 */
export const playedFragments = async <Names extends string>(story: Story<Names>) => {
  const run = await played(story);

  expect(instanceRules(oracles).flatMap((r) => r.breaches(run))).toEqual([]);

  return run;
};

/**
 * Each Story run with a reload at every step: its own run completes, and no variant breaks a run
 * rule.
 */
export const sweptClean = async (stories: ReadonlyArray<Story<string>>) => {
  const reload = Step.reload({ reattach: true, heldWrites: "abort" });

  for (const story of stories) {
    // oxlint-disable-next-line no-await-in-loop -- one sweep at a time: each is its own world
    const swept = await replayed(story, reload);

    expect(swept.own.kind).toBe("ran");
    expect(swept.verdicts.flatMap((v) => v.failed)).toEqual([]);
  }
};

/**
 * The keys each `ListRepair` record of a run dropped, by the slot it names, in run order (Changes
 * Instances: each drop is a `Repair` of an address and the keys dropped from its list).
 */
export const repairsOf = (run: StoryRun) =>
  run.evidence.flatMap((e) =>
    e._tag === "ListRepair"
      ? [{ address: String(Reflect.get(e, "address")), keys: Reflect.get(e, "keys") }]
      : [],
  );

/**
 * The `InstanceReset` reports of a run.
 */
export const instanceResets = (run: StoryRun) =>
  run.evidence.filter((e) => e._tag === "Reported" && e.code === "InstanceReset");
