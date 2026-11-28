import { Predicate } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { samples } from "../../fixtures/chat/stories/samples.ts";
import { TraceRecord } from "../../src/host/trace.ts";
import { generate, Step } from "../../src/host/testing/index.ts";
import { brokenOf } from "../rules/rules.ts";

// Operations T1 and T2 on the real runtime: generated sequences of the read cues a chat user can
// cause (joins, opens, refreshes, posts heard, leaves, sends and their echoes, sign-outs and closes
// over two threads and the sidebar), with the history read held, dropped and answered in any
// order, judged after every run by the run rules and by the messages server's own call log (the history is
// the messages domain's paged read), never by
// the entry table: no step starts two history requests for one thread (R3, I6: an Ask joins a
// request that is current or wants one trailing request), except a step that leaves the thread
// (Clear on a Running entry releases the call and starts another).

const SEEDS = Array.from({ length: 40 }, (_, n) => n + 1);

const runs = SEEDS.map((seed) => {
  const run = generate(samples, { drawing: "usual", seed }).run;

  expect(brokenOf(run)).toEqual([]);

  return { seed, run };
});

const sentIn = (run: (typeof runs)[number]["run"], tags: ReadonlySet<string>) =>
  new Set(
    run.steps.flatMap((step, n) =>
      Step.$is("send")(step) && tags.has(step.event._tag) ? [n] : [],
    ),
  );

const leaves = (run: (typeof runs)[number]["run"]) => sentIn(run, new Set(["Leave"]));

// A step that invalidates a running read: its answer settles behind and the trailing request
// starts, in the same step when the server answers at once (entry table: Invalidate, Running;
// Settled, behind).
const invalidates = (run: (typeof runs)[number]["run"]) => sentIn(run, new Set(["Posted"]));

const historyCalls = (run: (typeof runs)[number]["run"]) =>
  run.end.calls.filter((call) => call.endpoint === "page");

describe("the entry table over generated read sequences (Operations T1, T2; R3, I6)", () => {
  it("Operations R3, I6, T2: across 40 generated runs, no step starts two requests for one history page unless it leaves the thread, or invalidates a running read and starts its one trailing request", () => {
    const breaches = runs.flatMap(({ seed, run }) => {
      const started = new Map<string, { readonly step: number; readonly count: number }>();

      for (const call of historyCalls(run)) {
        const key = `${String(call.input["thread"])}/${String(call.input["before"])} @${String(call.step)}`;
        started.set(key, { step: call.step, count: (started.get(key)?.count ?? 0) + 1 });
      }

      return [...started]
        .filter(
          ([, { step, count }]) =>
            count > 1 && !leaves(run).has(step) && !(count === 2 && invalidates(run).has(step)),
        )
        .map(
          ([key, { count }]) => `seed ${String(seed)}: ${key} started ${String(count)} requests`,
        );
    });

    expect(breaches).toEqual([]);
  });

  it("Operations T2 (the build-time choice on `again`): no request is started and then released in the step that leaves its thread", () => {
    const wasted = runs.flatMap(({ seed, run }) =>
      historyCalls(run)
        .filter((call) => call.status === "handled" && leaves(run).has(call.step))
        .map(
          (call) => `seed ${String(seed)}: ${String(call.input["thread"])} @${String(call.step)}`,
        ),
    );

    expect(wasted).toEqual([]);
  });

  it("Operations T2 (the exception's case is reached): some runs invalidate a running page read and start its trailing request in the same step, the case the first check allows", () => {
    // A thread places its history only while joined, so a leave unplaces it and the generated
    // runs no longer reach a leave with the read still wanted; the invalidation's trailing request
    // is the case the first check judges now.
    const reached = runs.filter(({ run }) => {
      const steps = historyCalls(run)
        .filter((call) => invalidates(run).has(call.step))
        .map((call) => `${String(call.input["thread"])} @${String(call.step)}`);

      return steps.length > new Set(steps).size;
    });

    expect(reached.length).toBeGreaterThan(0);
  });

  it("Operations T1 (Settled, Running behind): the generated runs reach a history answer that went behind and lands nothing", () => {
    // A history read is superseded either by a slot's newer lookup (a join or an open) or by its
    // own answer settling behind; only the second happens in a step that looks nothing up.
    const LOOKUPS = new Set(["Join", "Open"]);

    const behind = runs.filter(({ run }) => {
      let looksUp = false;

      return run.trace.events.some(({ record }) => {
        if (TraceRecord.$is("Step")(record))
          looksUp = Step.$is("send")(record.step) && LOOKUPS.has(record.step.event._tag);

        return (
          TraceRecord.$is("Runtime")(record) &&
          Predicate.isTagged(record.evidence, "Lane") &&
          record.evidence.kind === "Superseded" &&
          record.evidence.operation === "Chat:history" &&
          !looksUp
        );
      });
    });

    expect(behind.length).toBeGreaterThan(0);
  });
});
