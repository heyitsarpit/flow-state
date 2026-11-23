import { describe, expect, it } from "vite-plus/test";
import { playedFragments } from "../fragments.ts";

// Sync's `RateLimit`, a root trait on `Repo` whose own exponential schedule asks the client to
// sync again while it is limited. Expected results: Changes R13, R23 (an instance's schedules are
// its scope's), Schedules (an Effect `Schedule`'s steps; `disarmOn`).

const stories = () => import("../../../fixtures/sync/pending/stories.ts");

describe("a trait's own schedule (Changes R23; Schedules)", () => {
  it.fails("Changes R23: armed by the host's raise into the trait, the backoff fires at 1, 3 and 7 seconds", async () => {
    const { limitBackoff } = await stories();
    const { limitedRepo } = await import("../../../fixtures/sync/pending/app.ts");
    const run = await playedFragments(limitBackoff);

    const retries = (name: "limited" | "just before 1 s" | "at 1 s" | "at 3 s" | "at 7 s") =>
      run.checkpoints[name].read(limitedRepo)?.memory.limit.retries;

    expect([
      retries("limited"),
      retries("just before 1 s"),
      retries("at 1 s"),
      retries("at 3 s"),
      retries("at 7 s"),
    ]).toEqual([0, 0, 1, 2, 3]);
  });
});
