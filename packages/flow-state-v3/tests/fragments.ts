import { expect } from "vite-plus/test";
import { Step, type Scripted, type StoryRun } from "../src/host/testing/index.ts";
import { played } from "./rules/played.ts";
import { forked } from "./rules/sweep.ts";

export { LIMITS } from "./limits.ts";

import { instanceRules, type Oracle } from "./rules/instances.ts";
import { oracles } from "./rules/oracles.ts";

export { droppedOracles, editedOracles } from "./rules/oracles.ts";

/**
 * The evidence of a run with the given tag.
 */
export const tagged = (run: StoryRun, tag: string) => run.evidence.filter((e) => e._tag === tag);

/**
 * Runs a fragment Story as `played` does, then checks the instance rules (Changes I1, I2, I3, I8,
 * I10, I11 by the oracle of Changes T4) after every step it published; a Story of a later release
 * names the oracles of the machines that release edits.
 */
export const playedFragments = async <Names extends string>(
  story: Scripted<Names>,
  release: Readonly<Record<string, Oracle>> = {},
) => {
  const run = await played(story);

  expect(instanceRules({ ...oracles, ...release }).flatMap((r) => r.breaches(run))).toEqual([]);

  return run;
};

// The most reload positions a default-tier sweep forks for one Story: a longer Story, a load
// Story of hundreds of copies, is swept at that many evenly spaced positions, its last included.
const POSITIONS = 24;

/**
 * The reload positions a sweep of a Story of `length` steps forks at: every one, or at most
 * {@link POSITIONS} evenly spaced over a longer Story; `every` sweeps every one regardless.
 */
export const positionsOf = (length: number, every = false) => {
  const stride = every ? 1 : Math.max(1, Math.ceil(length / POSITIONS));

  return (at: number) => at % stride === 0 || at === length;
};

/**
 * Each Story run with a reload at its positions (every step but a load Story's, see
 * {@link positionsOf}), each forked from the world saved there: its own run completes, and no
 * variant breaks a run rule.
 */
export const sweptClean = async (stories: ReadonlyArray<Scripted<string>>, every = false) => {
  const reload = Step.reload({ reattach: true, heldWrites: "abort" });

  for (const story of stories) {
    // oxlint-disable-next-line no-await-in-loop -- one sweep at a time: each is its own world
    const swept = await forked(story, reload, positionsOf(story.steps.length, every));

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
    e._tag === "ListRepair" ? [{ address: e.address, keys: e.keys }] : [],
  );

/**
 * The `InstanceReset` reports of a run.
 */
export const instanceResets = (run: StoryRun) =>
  run.evidence.filter((e) => e._tag === "Reported" && e.code === "InstanceReset");

/**
 * Whether a state is at or below a path, as a host's state is while its subroutine runs
 * (`CHALLENGE.OPEN.BANK` is under `CHALLENGE`).
 */
export const under = (state: string, path: string) =>
  state === path || state.startsWith(`${path}.`);
