import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { PreferencesMachine } from "../../fixtures/kanban/machines/preferences.ts";
import { samples } from "../../fixtures/transfers/stories/samples.ts";
import { app, runtimeSetup } from "../../src/index.ts";
import { propertyTest, PropertyTestFailed, type Rule } from "../../src/host/testing/index.ts";

import { endingOf } from "./rejection.ts";

// Owed items and the property-test and Runtime options (Operations T8 owed from the operations
// claims slice; Testing O6's shrink bound; Stories R28, R29).

describe("propertyTest's shrink bound (Testing O6)", () => {
  it("Testing O6: a property whose failure never converges stops at exactly 1,000 candidates and says the bound was hit", async () => {
    // Fails on the first run, then on about one candidate in seven, by the length of each run's
    // trace against the first's, so each shrink tries several candidates before a smaller failure
    // and the search runs past the bound.
    let first = Option.none<number>();

    const restless: Rule<"pending/Restless"> = {
      rule: "pending/Restless",
      broken: (run) => {
        if (Option.isNone(first)) first = Option.some(run.trace.events.length % 7);

        return Option.contains(first, run.trace.events.length % 7)
          ? [
              {
                rule: "pending/Restless",
                step: 0,
                tab: { name: "main", open: 1 },
                at: "end",
                evidence: [],
                summary: "odd",
              },
            ]
          : [];
      },
    };

    const failures = await propertyTest(samples, {
      profile: "stress",
      properties: [restless],
      seeds: [1],
    }).then(
      (r) => r.failures,
      (e: unknown) => (e instanceof PropertyTestFailed ? e.result.failures : []),
    );

    expect(failures[0]?.shrinks).toBe(1000);
    expect(failures[0]?.shrinkBoundHit).toBe(true);
    // A thousand shrink candidates are a thousand runs.
  }, 120_000);

  it("Stories R28: quietWithin 0 makes pending work Inconclusive, never Pass; a negative quietWithin is InvalidDuration before any run", async () => {
    // Seed 11 draws an answer that comes back after the run's last draw: with no time to quiet in,
    // it is still held at the horizon; with the default horizon it comes back and the run passes.
    const quietly = await propertyTest(samples, { profile: "usual", properties: [], seeds: [11] });

    expect(quietly.failures).toEqual([]);

    const quiet = await propertyTest(samples, {
      profile: "usual",
      properties: [],
      seeds: [11],
      quietWithin: 0,
    }).then(
      () => "pass",
      (e: unknown) =>
        e instanceof PropertyTestFailed ? (e.result.failures[0]?.rule ?? "none") : "other",
    );

    expect(quiet).toBe("inconclusive");
    expect(
      await endingOf(
        propertyTest(samples, { profile: "usual", properties: [], seeds: [1], quietWithin: -1 }),
      ),
    ).toBe("InvalidDuration");
  });
});

describe("the Runtime's test options (Stories R29)", () => {
  it("Stories R29: runtimeSetup takes repairSlots and checkReplays, and refuses a repairSlots that is not a positive safe integer", () => {
    const plain = app({ id: "pending/plain", machines: { preferences: PreferencesMachine } });

    expect(() =>
      runtimeSetup({ app: plain, repairSlots: 1, checkReplays: true }).construct(),
    ).not.toThrow();
    expect(() => runtimeSetup({ app: plain, repairSlots: 0 })).toThrow("repairSlots");
  });
});
