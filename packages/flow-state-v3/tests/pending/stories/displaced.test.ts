import { describe, expect, it } from "vite-plus/test";
import { Cancel } from "../../../fixtures/lanes/machines/clients.ts";
import { cancelClient, lanesSetup } from "../../../fixtures/lanes/app.ts";
import { GitFakeSteadfast } from "../../../fixtures/lanes/server/layer.ts";
import { Git } from "../../../fixtures/services/git/server/git.ts";
import { runRules } from "../../../fixtures/rules.ts";
import { Evidence, TraceRecord } from "../../../src/host/internals.ts";
import { Story, type StoryRun } from "../../../src/host/testing/index.ts";

type Trace = StoryRun["trace"];

// Owed items and the property-test and Runtime options (Operations T8 owed from the operations
// claims slice; Testing O6's shrink bound; Stories R28, R29).

// Each sync ending's sequence and channel, in order.
const syncEndings = (trace: Trace) =>
  trace.events.flatMap((e) =>
    TraceRecord.$is("Runtime")(e.record) &&
    Evidence.$is("Ended")(e.record.evidence) &&
    e.record.evidence.operation === "sync"
      ? [
          {
            sequence: e.sequence,
            ending: `${e.record.evidence.channel} ${e.record.evidence.reason}`,
          },
        ]
      : [],
  );

describe("a displaced Cancelling call that answers definitely (Operations R16, I27, T8)", () => {
  it("Operations T8: under cancel, a commit displaces a Cancelling head whose call outlives it; its success answer is delivered, a frame shows it, and it is never read as unknown Cancelled (wrong ending: unknown Cancelled)", async () => {
    const run = await Story.app(lanesSetup, {
      id: "lane-cells/cancel-displaced-answers",
      fixtures: [GitFakeSteadfast],
      runRules,
    })
      .ensure(cancelClient)
      .world(Git.sync.hold())
      .send(cancelClient, Cancel.E.Commit({ repo: "flow" }))
      .send(cancelClient, Cancel.E.CancelCommit({ repo: "flow" }))
      .world(Git.sync.release())
      .checkpoint("answered")
      .run();

    const endings = syncEndings(run.trace);
    const displaced = endings.at(-1);

    expect(endings.map((e) => e.ending)).toEqual(["success success", "success success"]);
    expect(run.checkpoints.answered.read(Git.sync).map((c) => c.status)).toEqual([
      "answered",
      "answered",
    ]);
    expect(run.frames.some((f) => f.cause === displaced?.sequence)).toBe(true);
    expect(
      run.evidence.filter((e) => Evidence.$is("Delivered")(e) && e.operation === "sync"),
    ).toHaveLength(2);
  });
});
