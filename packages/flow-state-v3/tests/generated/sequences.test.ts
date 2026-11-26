import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { HOST_EVENTS, pairSweep, type StoryRun } from "../../src/host/testing/index.ts";
import { LIMITS } from "../limits.ts";
import { rules } from "../rules/rules.ts";
import { depthsHold } from "./sequences.ts";
import { persistedPairs, seeds } from "./sweep-probes.ts";

// The pair sweep goes deeper (Records R13, I4, I20 across sequences): one sweep, whose depth 2 is
// today's pairs, crossing lifecycle verbs breadth first from each fixture's start. The default tier
// stays at depth 2 within the pair sweep's limit; the deeper rows are in sequences.stress.test.ts.

describe("the pair sweep's depth 2 is its sequences' first depth (Records R13)", () => {
  for (const { samples } of persistedPairs)
    it(
      `Records R13: ${samples.id}'s default sweep reports depth 2 with its distinct summaries`,
      () => {
        const result = pairSweep(samples, { properties: rules, seeds, stopAt: [], depth: 2 });

        const depths: ReadonlyArray<{ readonly depth: number; readonly summaries: number }> =
          result.sequences.depths;

        expect(depths.map((d) => d.depth)).toEqual([2]);
        expect(depths[0]?.summaries ?? 0).toBeGreaterThan(0);
      },
      LIMITS.pairSweep,
    );

  it("Records R13 (one host-event alphabet): every host word the sweep draws is a word of HOST_EVENTS, and every honest store, page and clock word of one tab is drawn", () => {
    const pair = persistedPairs.find((p) => p.samples.id === "transfers");

    const drawn: ReadonlyArray<string> =
      pair === undefined
        ? []
        : pairSweep(pair.samples, { properties: rules, seeds, stopAt: [], depth: 2 }).sequences
            .hostWords;

    const known = new Set(HOST_EVENTS.map((e) => e.word));

    const oneTab = HOST_EVENTS.filter(
      (e) =>
        e.honest &&
        (e.resource === "store" || e.resource === "page" || e.resource === "clock") &&
        e.word !== "freeze" &&
        e.word !== "resume",
    ).map((e) => e.word);

    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.filter((w) => !known.has(w))).toEqual([]);
    expect(oneTab.filter((w) => !drawn.includes(w))).toEqual([]);
  });

  it("Records R13 (run rules after every step): a rule a sequence breaks at its dispose is reported at that step, not only at the sequence's end", () => {
    const pair = persistedPairs.find((p) => p.samples.id === "transfers");
    const runs: Array<StoryRun> = [];

    // Breaks in any run holding a dispose step. A sweep that judges only finished sequences (depth
    // 2) reports none of length 1; one that judges after every step reports the one-step dispose.
    const atDispose = {
      rule: "Probe R1",
      breaches: (run: StoryRun) => {
        runs.push(run);

        return run.steps.some((s) => s._tag === "dispose") ? ["Probe R1: a dispose"] : [];
      },
    };

    const failures: ReadonlyArray<{ readonly verbs: ReadonlyArray<string> }> =
      pair === undefined
        ? []
        : pairSweep(pair.samples, { properties: [atDispose], seeds, stopAt: [], depth: 2 })
            .sequences.failures;

    expect(failures.some((f) => f.verbs.length === 1 && f.verbs[0] === "dispose")).toBe(true);
    expect(runs.length).toBeGreaterThan(0);
  });
});

describe("the stress tier's depth row (Records R13)", () => {
  const at = (depths: ReadonlyArray<readonly [number, number]>) =>
    depths.map(([depth, summaries]) => ({ depth, summaries }));

  it("Records R13: a sweep that ran nothing, or skipped a depth, breaks the depth row; one that saturates at its last depth, or runs to its depth, keeps it", () => {
    expect(depthsHold({ depths: [], saturated: Option.some(0), bounded: 0 }, 5)).toBe(false);
    expect(depthsHold({ depths: at([[3, 4]]), saturated: Option.none(), bounded: 5 }, 5)).toBe(
      false,
    );
    expect(
      depthsHold(
        {
          depths: at([
            [2, 9],
            [3, 0],
          ]),
          saturated: Option.some(3),
          bounded: 3,
        },
        5,
      ),
    ).toBe(true);
    expect(
      depthsHold(
        {
          depths: at([
            [2, 9],
            [3, 4],
          ]),
          saturated: Option.none(),
          bounded: 3,
        },
        3,
      ),
    ).toBe(true);
    expect(
      depthsHold(
        {
          depths: at([
            [2, 9],
            [3, 4],
          ]),
          saturated: Option.none(),
          bounded: 3,
        },
        5,
      ),
    ).toBe(false);
  });
});
