import { Cause, Formatter } from "effect";
import type { StoryRun } from "../../../src/host/testing/index.ts";

/**
 * Whether a run's evidence or reports name a code, wherever the build lands it: an evidence tag,
 * a reported FlowError's code.
 */
export const names = (run: StoryRun, code: string) =>
  Formatter.formatJson(run.evidence).includes(code) ||
  run.reports.some((cause) => Cause.pretty(cause).includes(code));
