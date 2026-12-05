import { Result } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { pushesClient } from "../../fixtures/lanes/app.ts";
import { headShown } from "../../fixtures/lanes/stories/pushes.ts";
import { remoteHead } from "../../fixtures/services/git/operations/reads.ts";
import { Git } from "../../fixtures/services/git/server/git.ts";
import { FlowError } from "../../src/index.ts";

// Operations R19, I31: `resource.get(snapshot, input)` reads the entry a snapshot's store held,
// starts and holds nothing, and throws for a key with no form.

describe("a passive read (Operations R19, I31)", () => {
  it("Operations R19: a snapshot taken once the head was read gives its row and writes nothing (one call, the placement's); one taken while asked gives that revision's", async () => {
    const run = await headShown.run();
    const asked = run.checkpoints.asked.read(pushesClient);
    const shown = run.checkpoints.shown.read(pushesClient);
    const flow = { repo: "flow" };

    const before = structuredClone({ memory: shown?.memory, state: shown?.state });
    const row = shown === undefined ? undefined : remoteHead.get(shown, flow);

    expect({ memory: shown?.memory, state: shown?.state }).toEqual(before);
    expect(run.end.read(Git.remoteHead)).toHaveLength(1);

    expect([row?._tag, row?.data, row?.predicted]).toEqual(["Ready", { head: "a1b2c3" }, false]);
    expect(asked === undefined ? undefined : remoteHead.get(asked, flow)?._tag).toBe("Pending");
  });

  it("Operations R19 (must-not): a key the snapshot's store has no entry for gives undefined", async () => {
    const run = await headShown.run();
    const shown = run.checkpoints.shown.read(pushesClient);

    expect(shown === undefined ? "none" : remoteHead.get(shown, { repo: "docs" })).toBeUndefined();
  });

  it("Operations R19: an input whose key has no valid form throws one FlowError, InvalidKey at that key field", async () => {
    const run = await headShown.run();
    const shown = run.checkpoints.shown.read(pushesClient);

    const read = Result.try({
      try: () => (shown === undefined ? undefined : remoteHead.get(shown, { repo: "\uD800" })),
      catch: (e) => e,
    });

    expect(
      Result.isFailure(read) && read.failure instanceof FlowError
        ? read.failure.diagnostics.map((d) => [d.code, d.path])
        : [],
    ).toEqual([["InvalidKey", ["Git/remote-head", "get", "key", "repo"]]]);
  });
});
