import { describe, expect, it } from "vite-plus/test";
import { Boards } from "../../../fixtures/kanban/server/boards.ts";
import { played } from "../../rules/played.ts";
import { sweptClean } from "../../fragments.ts";

// A card's comment box, closed by its panel in the turn it posts. Expected results: Changes R16
// and its End table as the last-will rule reads it (a listed cancel releases only work in flight
// before the ending turn; commands of the ending turn go out), R17 (a write's ending is heard by
// the next instance of its subject, or recorded).

const stories = () => import("../../../fixtures/kanban/pending/comment-stories.ts");

const card = async () =>
  (await import("../../../fixtures/kanban/pending/comment-app.ts")).firstCard;

const sent = (run: Awaited<ReturnType<typeof played>>) =>
  run.evidence.filter((e) => e._tag === "Sent" && e.operation === "box.addComment").length;

describe("save and close (Changes R16, R17: the last will)", () => {
  it.fails("Changes R16: a comment posted in the turn its box is closed goes out despite the listed cancel; the reopened box hears its answer. Wrong ending: withdrawn unsent", async () => {
    const run = await played((await stories()).commentStories.commentSaveClose);
    const firstCard = await card();

    expect(run.checkpoints.closed.read(firstCard)?.memory.box).toBeUndefined();
    expect(sent(run)).toBe(1);
    expect(run.checkpoints.heard.read(Boards).comments).toEqual(["Looks good"]);
    expect(run.checkpoints.heard.read(firstCard)?.memory.box).toEqual(
      expect.objectContaining({ posted: 1 }),
    );
  });

  it("Changes R16: comments still out from earlier turns are released when their box is closed; the one on the wire ends unknown and the one waiting behind it never lands", async () => {
    const run = await played((await stories()).commentStories.commentStale);

    expect(run.checkpoints.released.read(Boards).comments).not.toContain("One more thing");
    expect(
      run.evidence.flatMap((e) =>
        e._tag === "Ended" && e.operation === "box.addComment" ? [`${e.channel} ${e.reason}`] : [],
      ),
    ).toContain("unknown Cancelled");
  });

  it.fails("Changes R16: on one lane, the comment from an earlier turn is released and the one posted in the closing turn goes out", async () => {
    const run = await played((await stories()).commentStories.commentStaleThenClose);
    const endings = run.evidence.flatMap((e) =>
      e._tag === "Ended" && e.operation === "box.addComment" ? [`${e.channel} ${e.reason}`] : [],
    );

    expect(endings).toEqual(["unknown Cancelled", "success success"]);
    expect(run.checkpoints.released.read(Boards).comments).toContain("Shipped");
  });

  it.fails("Changes I14: a reload at every step of the comment Stories breaks no run rule", async () => {
    await sweptClean(Object.values((await stories()).commentStories));
  });
});
