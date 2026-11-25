import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { manifests } from "../../../fixtures/index.ts";
import { type Property, pairSweep, type StoryRun } from "../../../src/host/testing/index.ts";
import { rules } from "../../rules/rules.ts";
import {
  archiveAfterClose,
  disposedInOrder,
  forgetWithHoldOut,
  hostStartsWithChildren,
  keysPerOperation,
  persistedPairs,
  probe,
  seeds,
  sendsWhileHeld,
  twoArchivesOut,
} from "./sweep-probes.ts";

// The sequence sweep at its full depth, under FLOW_STRESS (Records R13, I4, I20): each fixture with
// persisted records runs from depth 2 until a depth reaches no new whole-state summary, at least 5.
// Red until the sequence sweep is built: `pairSweep` returns today's cells only.

const pairOf = (id: string) => manifests.flatMap((m) => m.pairs).find((p) => p.samples.id === id);

const sweepOf = (id: string, properties: ReadonlyArray<Property>, depth = 5) => {
  const pair = pairOf(id);

  return pair === undefined
    ? undefined
    : pairSweep(pair.samples, { properties: [...rules, ...properties], seeds, stopAt: [], depth });
};

// Whether a sweep of the samples reaches a run the test matches.
const reaches = (id: string, test: (run: StoryRun) => boolean) => {
  const { seen, property } = probe(test);

  sweepOf(id, [property]);

  return seen.matched;
};

const VERBS = [
  "ensure",
  "send",
  "capture",
  "dispose",
  "forget",
  "reload",
  "newer release's write",
] as const;

describe("the pair sweep runs lifecycle sequences until no new summary is reached (Records R13, I4, I20)", () => {
  for (const { samples } of persistedPairs)
    it(`Records R13, I4: ${samples.id}'s sweep reports depths 2 to at least 5, each with its distinct summaries, and saturates or names the depth it reached`, () => {
      const result = sweepOf(samples.id, []);
      const depths: ReadonlyArray<{ readonly depth: number; readonly summaries: number }> =
        result?.sequences?.depths ?? [];

      expect(depths.map((d) => d.depth).slice(0, 4)).toEqual([2, 3, 4, 5]);
      expect(depths.every((d) => d.summaries > 0)).toBe(true);
      expect(
        Option.isSome(result?.sequences?.saturated ?? Option.none()) ||
          (result?.sequences?.bounded ?? 0) >= 5,
      ).toBe(true);
    });

  it("Records R13: transfers' sweep crosses every lifecycle verb: ensure, send, capture, dispose, forget, reload and a newer release's write", () => {
    const verbs: ReadonlyArray<string> = sweepOf("transfers", [])?.sequences?.verbs ?? [];

    expect(VERBS.filter((v) => !verbs.includes(v))).toEqual([]);
  });

  // The summary's own wrong ending (a field left out) is the planted fault summary-drops-store,
  // caught by the two-witness check; this row asserts the check ran and found nothing.
  it("Records R13 (whole-state summary): a second path to a known summary is extended one step beside the first, and no field of the two differs", () => {
    const result = sweepOf("transfers", []);

    expect(result?.sequences?.witnessed ?? 0).toBeGreaterThan(0);
    expect(result?.sequences?.mismatches ?? ["not built"]).toEqual([]);
  });

  it("Records R13 (key bound): the report's keys per operation equal the most keys the sweep minted Attempts under for one operation, at most two", () => {
    const runs: Array<StoryRun> = [];
    const noting = { rule: "Probe R0", breaches: (run: StoryRun) => (runs.push(run), []) };
    const report: string = sweepOf("transfers", [noting])?.sequences?.report ?? "";
    const stated = /with (\d+) keys? per operation/u.exec(report)?.[1];

    expect(report).toMatch(/(saturated at depth \d+|bounded to depth \d+) over \d+ words/u);
    expect(Number(stated)).toBe(keysPerOperation(runs));
    expect(keysPerOperation(runs)).toBeLessThanOrEqual(2);
  });

  it("Records I20 (restore): after a reload under any fault, the summary reached is one the sweep also reaches by a clean reload over an honest store", () => {
    expect(sweepOf("transfers", [])?.sequences?.restores ?? ["not built"]).toEqual([]);
  });

  it("Stories R16: a sequence that breaks a rule prints as a Story of the fixture's own setup, its steps written out, with the rule's breaches", () => {
    const pair = pairOf("transfers");
    const deep = {
      rule: "Probe R1",
      breaches: (run: StoryRun) => (run.steps.length >= 3 ? ["Probe R1: three steps"] : []),
    };
    const failures: ReadonlyArray<{
      readonly story: string;
      readonly breaches: ReadonlyArray<string>;
    }> =
      pair === undefined
        ? []
        : (pairSweep(pair.samples, { properties: [deep], seeds, stopAt: [], depth: 3 })?.sequences
            ?.failures ?? []);
    const story = failures[0]?.story ?? "";

    expect(story).toContain(pair?.samples.setup ?? "no setup");
    expect(
      story.split("\n").filter((line) => /^\s+\.\w+\(/u.test(line)).length,
    ).toBeGreaterThanOrEqual(3);
    expect(failures[0]?.breaches).toContain("Probe R1: three steps");
  });

  it("Actors R21: transfers' sweep reaches an actor forgotten while a call or a batch is held", () => {
    expect(reaches("transfers", forgetWithHoldOut)).toBe(true);
  });

  it("Runtime life L5: transfers' sweep reaches two sends to one actor while the first's answer is held", () => {
    expect(reaches("transfers", sendsWhileHeld)).toBe(true);
  });

  for (const order of ["child first", "parent first"] as const)
    it(`Runtime life S6: transfers' sweep reaches a consumer and its provider disposed ${order}`, () => {
      const pair = pairOf("transfers");

      expect(pair !== undefined && reaches("transfers", disposedInOrder(pair.samples, order))).toBe(
        true,
      );
    });

  it("UI rules over kanban: the toaster joins kanban's pairs, and the sweep reaches two cards archived while the first archive is held", () => {
    expect(pairOf("kanban-toaster")).toBeDefined();
    expect(reaches("kanban-toaster", twoArchivesOut)).toBe(true);
  });

  it("UI rules over kanban: the sweep reaches a toast archived again after it was closed", () => {
    expect(reaches("kanban-toaster", archiveAfterClose)).toBe(true);
  });

  it("Changes I1 (the instances table): wizard's sweep reaches a host whose first publication already shows its children", () => {
    expect(reaches("wizard-booking", hostStartsWithChildren)).toBe(true);
  });
});
