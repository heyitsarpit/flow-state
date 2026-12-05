import { expect } from "vite-plus/test";
import { Evidence } from "../src/host/internals.ts";
import { buildRunIndex, Step, type Scripted, type StoryRun } from "../src/host/testing/index.ts";
import { played } from "./rules/played.ts";
import { sampledPositions } from "./rules/shards.ts";
import { forked, type Positions } from "./rules/sweep.ts";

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

  const index = buildRunIndex(run);

  expect(instanceRules({ ...oracles, ...release }).flatMap((r) => r.broken(run, index))).toEqual(
    [],
  );

  return run;
};

/**
 * Each Story run with a reload at the positions `positionsOf` gives for its length, its sampled
 * ones ({@link sampledPositions}) by default, each forked from the world saved there: its own run
 * completes, and no variant breaks a run rule.
 */
export const sweptClean = async (
  stories: ReadonlyArray<Scripted<string>>,
  positionsOf: (length: number) => Positions = sampledPositions,
) => {
  const reload = Step.reload({ reattach: true, inflight: "abort" });

  for (const story of stories) {
    const positions = positionsOf(story.steps.length);
    // oxlint-disable-next-line no-await-in-loop -- one sweep at a time: each is its own world
    const swept = await forked(story, reload, positions);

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
    Evidence.$is("ListRepair")(e) ? [{ address: e.address, keys: e.keys }] : [],
  );

/**
 * The `InstanceReset` reports of a run.
 */
export const instanceResets = (run: StoryRun) =>
  run.evidence.filter((e) => Evidence.$is("Reported")(e) && e.code === "InstanceReset");

/**
 * Whether a state is at or below a path, as a host's state is while its subroutine runs
 * (`CHALLENGE.OPEN.BANK` is under `CHALLENGE`).
 */
export const under = (state: string, path: string) =>
  state === path || state.startsWith(`${path}.`);
