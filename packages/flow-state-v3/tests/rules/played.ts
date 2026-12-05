import { expect } from "vite-plus/test";
import { Evidence, StepData } from "../../src/host/internals.ts";
import { Step, type Scripted, type StoryRun } from "../../src/host/testing/index.ts";
import { render, TraceRecord } from "../../src/host/trace.ts";
import { type Machine, RuntimeDefaults } from "../../src/index.ts";
import { brokenOf } from "./rules.ts";

const disposals = (run: StoryRun, open: number) =>
  run.trace.events.filter(
    (e) =>
      e.tab.open === open &&
      TraceRecord.$is("Runtime")(e.record) &&
      Evidence.$is("RuntimeDisposed")(e.record.evidence),
  ).length;

/**
 * Runs a Story as a hand case does and returns the run: every run rule holds; a second run prints
 * the same trace (Turn I17, Stories I21); and the same steps, then the Runtime's disposal and its
 * disposal bound (`RuntimeDefaults.disposalBound`), end the disposal once in the last open (Actors R22, R23).
 */
export const played = async <Names extends string, C>(
  story: Scripted<Names, Machine["definition"], C>,
) => {
  const run = await story.run();
  expect(brokenOf(run)).toEqual([]);
  const again = await story.run();

  expect(render(again.trace, "text")).toBe(render(run.trace, "text"));

  const reloads = story.steps.filter((s) => StepData.$is("reload")(s)).length;
  const last = story.steps.findLastIndex((s) => StepData.$is("reload")(s));
  const disposed = story.steps.slice(last + 1).some((s) => StepData.$is("disposeRuntime")(s));

  const bound = Step.advance({ duration: RuntimeDefaults.disposalBound });

  const steps = disposed
    ? [...story.steps, bound]
    : [...story.steps, Step.disposeRuntime({ forget: false }), bound];

  const ended = await story.run({ steps });
  expect(brokenOf(ended)).toEqual([]);

  expect(disposals(ended, reloads + 1)).toBe(1);

  return run;
};
