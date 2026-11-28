import { describe, expect, it } from "vite-plus/test";
import { saveCleanupDies } from "../../fixtures/sign-in/stories/structure.ts";
import { Evidence, StepData, WorldWord } from "../../src/host/internals.ts";
import { contextStories, reactionTurnsOf, reload } from "./reloads.ts";
import { fixtureStories, judgedSkip, skipBound } from "./sweep.ts";

describe("reloads over a consistent saved world (Actors R9, R19; Restore R2)", () => {
  for (const { story, steps } of contextStories)
    it(`Actors R9, R19: ${story.id}, reloaded at its end, hears no onContext event it did not hear before, and three reloads hear no more`, async () => {
      const ran = story.steps.slice(0, steps);

      const counts = await Promise.all(
        [0, 1, 3].map((n) =>
          reactionTurnsOf(story, [...ran, ...Array.from({ length: n }, () => reload)]),
        ),
      );

      expect(counts.filter((c) => String(c).includes("faulted"))).toEqual([]);
      expect(counts.slice(1)).toEqual([counts[0], counts[0]]);
    });
});

describe("the reload sweep judges what it skips (Stories R13, R18)", () => {
  // A Story with a storage hold and its later release: a reload may skip inside that window, and a
  // reload before any word (position 0) must run.
  const held = fixtureStories.find((story) => {
    const at = (word: string) =>
      story.steps.findIndex(
        (s) =>
          StepData.$is("world")(s) &&
          s.words.some((w) => WorldWord.$is("storage")(w) && w.word === word),
      );

    return at("hold") > 0 && at("release") > at("hold");
  });

  const holdAt =
    held?.steps.findIndex(
      (s) =>
        StepData.$is("world")(s) &&
        s.words.some((w) => WorldWord.$is("storage")(w) && w.word === "hold"),
    ) ?? 0;

  it("Stories R13: skipBound gives the positions a reload may skip at: inside a storage hold's window, never before the first word", async () => {
    expect(held).toBeDefined();
    const batches = held === undefined ? [] : (await held.run()).end.records.batches;
    const bound = held === undefined ? new Set<number>() : skipBound(held, batches, true);

    expect(bound.has(holdAt + 1)).toBe(true);
    expect(bound.has(0)).toBe(false);
  });

  it("Stories R13: a reload variant stopped by a skippable script fault is judged on the run it recorded before the fault: its breaches are kept, an honest run's none", async () => {
    expect(held).toBeDefined();
    const real = await saveCleanupDies.run();

    // A run broken before the skip: its evidence cut to one publication, which no turn began.
    const broken = {
      ...real,
      evidence: real.evidence.filter(Evidence.$is("Published")).slice(0, 1),
    };

    const judged = (run: typeof real) =>
      held === undefined ? ["no held Story"] : judgedSkip(held, 1, run).failed;

    expect(judged(broken).length).toBeGreaterThan(0);
    expect(judged(real)).toEqual([]);
  });
});
