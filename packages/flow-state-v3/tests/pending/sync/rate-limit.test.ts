import { describe, expect, it } from "vite-plus/test";
import { played } from "../../rules/played.ts";

// Sync's `RateLimit`, a root trait on `Repo` whose own exponential schedule asks the client to
// sync again while it is limited. Expected results: Changes R13, R23 (an instance's schedules are
// its scope's), Schedules (an Effect `Schedule`'s steps; `disarmOn`).

const stories = () => import("../../../fixtures/sync/pending/stories.ts");

describe("a trait's own schedule (Changes R23; Schedules)", () => {
  it.fails("Changes R23: armed by the host's raise into the trait, the backoff fires at 1, 3 and 7 seconds", async () => {
    const { limitBackoff } = await stories();
    const { limitedRepo } = await import("../../../fixtures/sync/pending/app.ts");
    const run = await played(limitBackoff);

    expect(run.checkpoints.limited.read(limitedRepo)?.memory.limit).toEqual({ retries: 0 });
    expect(run.checkpoints["backing off"].read(limitedRepo)?.memory.limit).toEqual({ retries: 3 });
  });
});
