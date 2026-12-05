import type { Broken, Rule, RunIndex, StoryRun, TabOpen } from "../../src/host/testing/index.ts";
import { TraceRecord } from "../../src/host/trace.ts";

const DEFAULT_TAB: TabOpen = { name: "main", open: 1 };

/**
 * Converts a textual breach finding into a structured {@link Broken} record with resolved step, tab,
 * and runtime trace evidence when present in the summary.
 */
// RETURN_TYPE: preserves generic rule literal R on the returned Broken record.
export const toBroken = <R extends string>(
  rule: R,
  summary: string,
  run: StoryRun<string>,
): Broken<R> => {
  const evMatch = /\bevidence (\d+)\b/u.exec(summary);
  const stepMatch = /\bstep (\d+)\b/u.exec(summary);
  const evIndex = evMatch ? Number(evMatch[1]) : -1;

  const runtimeEvent =
    evIndex >= 0
      ? run.trace.events.filter((e) => TraceRecord.$is("Runtime")(e.record)).at(evIndex)
      : undefined;

  const stepNum = runtimeEvent?.step ?? (stepMatch ? Number(stepMatch[1]) : 0);

  const tab =
    runtimeEvent?.tab ??
    run.trace.events.find((e) => e.step === stepNum)?.tab ??
    run.trace.events[0]?.tab ??
    DEFAULT_TAB;

  return {
    rule,
    step: stepNum,
    tab,
    at: "run",
    evidence: runtimeEvent ? [runtimeEvent.record] : [],
    summary,
  };
};

/**
 * Builds a typed {@link Rule} from an oracle rule id and message finder.
 */
// RETURN_TYPE: preserves generic rule literal R on the constructed Rule.
export const makeRule = <R extends string>(
  rule: R,
  find: (run: StoryRun<string>, index: RunIndex) => ReadonlyArray<string>,
): Rule<R> => ({
  rule,
  broken: (run, index) => find(run, index).map((summary) => toBroken(rule, summary, run)),
});
