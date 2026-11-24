import { describe, expect, it } from "vite-plus/test";
import { contextStories, reactionTurnsOf, reload } from "./reloads.ts";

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
