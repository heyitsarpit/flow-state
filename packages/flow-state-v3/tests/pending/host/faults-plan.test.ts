import { describe, expect, it } from "vite-plus/test";
import { faults } from "../../faults.ts";

// The sequence sweep's faults it does not catch yet, each red until the sweep reaches and judges
// it: a twin plants the original's edits and names only the sweep's files as its targets.

const SWEEP = /^tests\/generated\/(pairs|sequences)[\w.-]*\.test\.ts$/u;

const named = (name: string) => faults.find((f) => f.name === name);

const TWINS = [
  ["marks-not-recarried-swept", "marks-not-recarried", "Records I20 (image)"],
  ["fate-out-of-order-swept", "fate-out-of-order", "Records I20 (progress)"],
] as const;

describe("the sequence sweep catches the committed prefix's faults alone (Records I20)", () => {
  for (const [twin, of, rule] of TWINS)
    it(`${rule}: ${twin} plants ${of}'s edits and only the sweep's files are its targets`, () => {
      const planted = named(twin);

      expect(planted?.edits).toEqual(named(of)?.edits);
      expect(planted?.tests.length ?? 0).toBeGreaterThan(0);
      expect(planted?.tests.filter((t) => !SWEEP.test(t)) ?? ["not planted"]).toEqual([]);
    });

  it("Changes I1: started-host-starts-no-child is caught by a Story the sweep reaches, its targets naming the sweep", () => {
    expect(named("started-host-starts-no-child")?.tests.some((t) => SWEEP.test(t))).toBe(true);
  });
});
