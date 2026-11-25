import type { StoryRun } from "../../src/host/testing/index.ts";

/**
 * The tab open each evidence record of a run came from, as `name:open`, by its index: a run of
 * several tabs interleaves their Runtimes' evidence, and the trace records each with its tab in
 * the same order.
 */
export const opensOfEvidence = (run: StoryRun<string>) =>
  run.trace.events.flatMap((e) =>
    e.record._tag === "Runtime" ? [`${e.tab.name}:${String(e.tab.open)}`] : [],
  );
