import { describe, expect, it } from "vite-plus/test";
import { playedFragments } from "../fragments.ts";
import type { Cut } from "../../../src/host/testing/index.ts";

// Kanban's moves (`moveCard`, `latest` per card) and a card's detail panel (a local actor reading
// the board's columns as context). Expected results: Operations O1 to O3 (endings mapped to
// events; `latest` sends the first and the last), Machines O7 (context) and Changes R15 (the
// raises into the columns on a confirmed move).

const stories = () => import("../../../fixtures/kanban/pending/stories.ts");

const stacksAt = async (cut: Cut) =>
  Object.fromEntries(
    cut
      .read((await stories()).roadmap)
      ?.memory.lanes.map((c: { key: string; stack: ReadonlyArray<{ key: string }> }) => [
        c.key,
        c.stack.map((k) => k.key),
      ]) ?? [],
  );

describe("moves (Operations O1 to O3; Changes R15)", () => {
  it.fails("Changes R15: a confirmed move leaves the card's column and joins the other", async () => {
    const run = await playedFragments((await stories()).boardMoves);

    expect(await stacksAt(run.checkpoints.moved)).toEqual({
      todo: ["c2"],
      doing: ["c3", "c1"],
      done: [],
    });
  });

  it.fails("Operations O3: a move the service refuses leaves the card where it was, with the refusal shown", async () => {
    const run = await playedFragments((await stories()).boardMoves);

    expect((await stacksAt(run.checkpoints.refused)).doing).toContain("c3");
    expect(run.checkpoints.refused.read((await stories()).roadmap)?.memory.notice).toBe(
      "done is locked",
    );
  });

  it.fails("Operations O2, `latest`: of three quick moves of one card, the first and the last are sent and the card lands in the last's column", async () => {
    const run = await playedFragments((await stories()).boardMoves);
    const { Boards } = await import("../../../fixtures/kanban/pending/boards-server.ts");

    expect(
      run.checkpoints.settled
        .read(Boards.move)
        .filter((c) => c.input.card === "c2")
        .map((c) => c.input.to),
    ).toEqual(["doing", "doing"]);
    expect((await stacksAt(run.checkpoints.settled)).doing).toContain("c2");
  });
});

describe("a card's detail panel (Machines O7)", () => {
  it.fails("Machines O7: a local detail panel reads the board's columns as context, and sees one added", async () => {
    const run = await playedFragments((await stories()).cardDetail);
    const panel = (cut: Cut) =>
      cut.inspection.actors.find(({ snapshot }) => snapshot.memory["card"] === "c1")?.snapshot;

    expect(panel(run.checkpoints.opened)?.context).toMatchObject({
      columns: [{ id: "todo" }, { id: "doing" }, { id: "done" }],
    });
    expect(panel(run.checkpoints["column added"])?.context.columns).toHaveLength(4);
  });
});

describe("a write the author keeps when the actor ends (Changes R16, its default)", () => {
  it.fails("Changes R16: a disposal applies only the cancels a fragment lists; a card's comment, listing none, stays on the wire", async () => {
    const run = await playedFragments((await stories()).boardDisposedMidComment);
    const commentLanes = (cut: Cut) =>
      cut.unsettled
        .flatMap((u) => u.lanes)
        .filter((l) => l.operation.endsWith("addComment"))
        .map((l) => l.state);

    expect(commentLanes(run.checkpoints.posting)).toEqual(["InFlight"]);
    expect(commentLanes(run.checkpoints.disposed)).toEqual(["InFlight"]);
  });
});
