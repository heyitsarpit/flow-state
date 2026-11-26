import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { faults } from "./faults.ts";

// Each new rule of the sequence sweep and the harness has a planted fault its own targets catch.
// The sequence sweep's faults are caught by the sequence sweep alone: a twin of a hand-test fault
// plants the same edits and names only the sweep's files, so the hand-written test is left out of
// the targets. The harness's faults target the harness.

const SWEEP = /^tests\/generated\/(pairs|sequences)[\w.-]*\.test\.ts$/u;

const named = (name: string) => faults.find((f) => f.name === name);

// The sweep's twins of hand-test faults, with the rule the sweep catches each by.
const TWINS = [
  ["dispose-clears-kept-swept", "dispose-clears-kept", "Records I4"],
  ["capture-ignores-fate-swept", "capture-ignores-fate", "Records I4"],
  ["forget-over-pending-write-swept", "forget-over-pending-write", "Records I20 (forget)"],
  ["crash-heard-not-sent-swept", "crash-heard-not-sent", "WriteAhead I17"],
  // A regression guard, not a new requirement: today's stress sweep already catches this fault for
  // its own rule (the cells and draft-document cells); the twin keeps the deeper sweep catching it.
  [
    "acknowledged-before-landing-swept",
    "acknowledged-before-landing",
    "WriteAhead I15 (regression guard)",
  ],
  ["fate-out-of-order-swept", "fate-out-of-order", "Host I8"],
  ["forgotten-kept-mark-wins-swept", "forgotten-kept-mark-wins", "Records I20 (progress)"],
] as const;

describe("the sequence sweep catches the committed prefix's faults alone (Records I4, I20)", () => {
  for (const [twin, of, rule] of TWINS)
    it(`${rule}: ${twin} plants ${of}'s edits and only the sweep's files are its targets`, () => {
      const planted = named(twin);

      expect(planted?.edits).toEqual(named(of)?.edits);
      expect(planted?.tests.length ?? 0).toBeGreaterThan(0);
      expect(planted?.tests.filter((t) => !SWEEP.test(t)) ?? ["not planted"]).toEqual([]);
    });

  it("Records R13 (whole-state summary): summary-drops-store, a summary that leaves out the fake store, is caught by the two-witness check over the sweep's files", () => {
    expect(named("summary-drops-store")?.tests.every((t) => SWEEP.test(t)) ?? false).toBe(true);
  });
});

// The harness faults: one per routed tooling rule, each aimed at its own target.
const HARNESS = [
  ["skip-drops-breaches", "Stories R13 (reload sweep)", "tests/rules/reloads.test.ts"],
  ["skip-outside-window", "Stories R13 (reload sweep)", "tests/rules/reloads.test.ts"],
  ["dispose-exit-dropped", "Stories R5", "tests/stories/"],
  ["fixture-key-ignored", "Testing O3 (idempotency keys)", "tests/draft/"],
] as const;

describe("the harness rules routed to the host tests' port each have a planted fault", () => {
  for (const [name, rule, target] of HARNESS)
    it(`${rule}: ${name} is planted and its targets are under ${target}`, () => {
      const planted = named(name);

      expect(planted?.tests.length ?? 0).toBeGreaterThan(0);
      expect(planted?.tests.every((t) => t.startsWith(target)) ?? false).toBe(true);
    });
});

// The faults of an ending reaching the copy that started its work, one per fix: each planted with
// the rule it breaks, its edits in Flow's source, and one target whose test titles cite that rule;
// `nub run faults` judges that the target catches it alone.
const COPY_ENDINGS = [
  ["released-rows-kept", "WriteLanes I15", "tests/draft/sections.test.ts"],
  ["released-ending-heard", "WriteLanes R16", "tests/kanban/comment.test.ts"],
  ["decline-heard-at-root", "Changes R3", "tests/draft/sections.test.ts"],
  ["copy-read-heard-again", "Changes R17", "tests/home/probes.test.ts"],
  ["restored-row-at-root", "Changes R3", "tests/draft/sections.test.ts"],
  ["displaced-subject-dropped", "WriteAhead I21", "tests/draft/sections.test.ts"],
] as const;

describe("an ending reaches the copy that started its work: each fix has a planted fault", () => {
  for (const [name, rule, target] of COPY_ENDINGS)
    it(`${rule}: ${name} is planted in Flow's source and aimed at ${target}, whose titles cite it`, () => {
      const planted = named(name);

      expect(planted?.rule).toBe(rule);
      expect(planted?.tests).toEqual([target]);
      expect(planted?.edits.length ?? 0).toBeGreaterThan(0);
      expect(planted?.edits.every((e) => e.file.startsWith("src/")) ?? false).toBe(true);
      expect(
        readFileSync(new URL(`./${target.slice("tests/".length)}`, import.meta.url), "utf8"),
      ).toContain(`${rule}`);
    });
});
