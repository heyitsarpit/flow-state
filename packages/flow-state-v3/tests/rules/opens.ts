import type { StoryRun } from "../../src/host/testing/index.ts";
import { TraceRecord } from "../../src/host/trace.ts";

/**
 * The tab open each evidence record of a run came from, as `name:open`, by its index: a run of
 * several tabs interleaves their Runtimes' evidence, and the trace records each with its tab in
 * the same order.
 */
export const opensOfEvidence = (run: StoryRun<string>) =>
  run.trace.events.flatMap((e) =>
    TraceRecord.$is("Runtime")(e.record) ? [`${e.tab.name}:${String(e.tab.open)}`] : [],
  );
