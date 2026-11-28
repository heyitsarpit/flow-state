import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { firstCard } from "../../fixtures/kanban/app.ts";
import { Boards } from "../../fixtures/kanban/server/boards.ts";
import { commentNotice } from "../../fixtures/kanban/machines/comment-box.ts";
import { commentStories } from "../../fixtures/kanban/stories/comments.ts";
import { brokenOf } from "../rules/rules.ts";
import { played } from "../rules/played.ts";
import { sweptClean } from "../fragments.ts";
import { Evidence, StepData } from "../../src/host/internals.ts";
import { TraceRecord } from "../../src/host/trace.ts";

// A card's comment box, closed by its panel in the turn it posts. Expected results: Changes R16
// and its End table as the last-will rule reads it (a listed cancel releases only work in flight
// before the ending turn; commands of the ending turn go out), R17 (a write's ending is heard by
// the next instance of its subject, or recorded).

const sent = (run: Awaited<ReturnType<typeof played>>) =>
  run.evidence.filter((e) => Evidence.$is("Sent")(e) && e.operation === "box.addComment").length;

describe("save and close (Changes R16, R17: the last will)", () => {
  it("Changes R16: a comment posted in the turn its box is closed goes out despite the listed cancel; the reopened box hears its answer. Wrong ending: withdrawn unsent", async () => {
    const run = await played(commentStories.commentSaveClose);

    expect(run.checkpoints.closed.read(firstCard)?.memory.box).toBeUndefined();
    expect(sent(run)).toBe(1);
    expect(run.checkpoints.heard.read(Boards).comments).toEqual(["Looks good"]);
    expect(run.checkpoints.heard.read(firstCard)?.memory.box).toEqual(
      expect.objectContaining({ posted: 1 }),
    );
  });

  it("Changes R16: comments still out from earlier turns are released when their box is closed; the one on the wire ends unknown and the one waiting behind it never lands", async () => {
    const run = await played(commentStories.commentStale);

    expect(run.checkpoints.released.read(Boards).comments).not.toContain("One more thing");
    expect(
      run.evidence.flatMap((e) =>
        Evidence.$is("Ended")(e) && e.operation === "box.addComment"
          ? [`${e.channel} ${e.reason}`]
          : [],
      ),
    ).toContain("unknown Cancelled");
  });

  it("Changes R16: on one lane, the comment from an earlier turn is released and the one posted in the closing turn goes out", async () => {
    const run = await played(commentStories.commentStaleThenClose);

    const endings = run.evidence.flatMap((e) =>
      Evidence.$is("Ended")(e) && e.operation === "box.addComment"
        ? [`${e.channel} ${e.reason}`]
        : [],
    );

    expect(endings).toEqual(["unknown Cancelled", "success success"]);
    expect(run.checkpoints.released.read(Boards).comments).toContain("Shipped");
  });

  it("WriteLanes R16, T11: a discard releases the comments still out in that turn, the one on the wire as Released evidence the I15 rule judges", async () => {
    const run = await commentStories.commentStaleReopened.run();

    const discarded = run.trace.events.findIndex(
      (e) =>
        TraceRecord.$is("Step")(e.record) &&
        StepData.$is("checkpoint")(e.record.step) &&
        e.record.step.name === "discarded",
    );

    const released = run.trace.events
      .slice(0, discarded)
      .flatMap((e) =>
        TraceRecord.$is("Runtime")(e.record) &&
        Evidence.$is("Lane")(e.record.evidence) &&
        e.record.evidence.kind === "Released" &&
        e.record.evidence.operation === "box.addComment"
          ? Option.toArray(e.record.evidence.attempt)
          : [],
      );

    const minted = run.evidence.flatMap((e) =>
      Evidence.$is("Minted")(e) && e.operation === "box.addComment" ? [e.attempt] : [],
    );

    expect(released).toEqual(minted.slice(0, 1));
  });

  it("WriteLanes R16, I15: the box opened again after a discard hears nothing of the released comments. Wrong ending: it shows the released comment's doubt", async () => {
    const run = await commentStories.commentStaleReopened.run();

    for (const cut of [run.checkpoints.reopened, run.checkpoints.released])
      expect(cut.read(firstCard)?.memory.box).toEqual(
        expect.objectContaining({ notice: commentNotice.posted, posted: 0 }),
      );
    expect(brokenOf(run)).toEqual([]);
  });

  it("Changes R3, R17: a comment that cannot be encoded, saved as its box closes, is never sent; the box is gone, so the ending waits for the next box, which hears why. Wrong ending: the panel hears it", async () => {
    const run = await commentStories.commentBrokenSaveClose.run();

    expect(
      run.evidence.flatMap((e) =>
        Evidence.$is("Ended")(e) && e.operation === "box.addComment"
          ? [`${e.channel} ${e.reason}`]
          : [],
      ),
    ).toEqual(["notSent Unencodable"]);
    expect(run.checkpoints.closed.read(firstCard)?.memory.box).toBeUndefined();
    expect(run.checkpoints.reopened.read(firstCard)?.memory.box).toEqual(
      expect.objectContaining({ notice: commentNotice.notSent("Unencodable") }),
    );
    expect(brokenOf(run)).toEqual([]);
  });

  it("Changes I14: a reload at sampled steps of the comment Stories breaks no run rule", async () => {
    await sweptClean(Object.values(commentStories));
  });
});
