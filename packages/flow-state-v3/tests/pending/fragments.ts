import { expect } from "vite-plus/test";
import { Step, type Story, type StoryRun } from "../../src/host/testing/index.ts";
import { replayed } from "../rules/sweep.ts";

/**
 * The evidence of a run with the given tag.
 */
export const tagged = (run: StoryRun, tag: string) => run.evidence.filter((e) => e._tag === tag);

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
