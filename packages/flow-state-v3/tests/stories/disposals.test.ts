import { Cause, Exit } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { saveCleanupDies } from "../../fixtures/sign-in/stories/structure.ts";

describe("a Story keeps its Runtime disposal's Exit (Stories R5)", () => {
  // `run.disposals`, one Exit per disposeRuntime step in order, on the run, not on its end cut (a
  // checkpoint is a Cut too): a second disposal keeps its own Exit beside the first.
  it("Stories R5, Actors R23: a disposeRuntime whose cleanup dies past the bound keeps its failed Exit, the CleanupFailed dispose() answered", async () => {
    const run = await saveCleanupDies.run();
    const first = run.disposals[0];

    expect(first !== undefined && Exit.isFailure(first)).toBe(true);
    expect(first !== undefined && Exit.isFailure(first) ? Cause.pretty(first.cause) : "").toContain(
      "CleanupFailed",
    );
  });
});
