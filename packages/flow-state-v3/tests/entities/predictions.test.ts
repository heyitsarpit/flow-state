import { Evidence } from "../../src/host/internals.ts";
import { describe, expect, it } from "vite-plus/test";
import { isDeleted } from "./views.ts";

// Pure frozen predictions and their faults (EntityStore R6, I9, T5; `OverlayReplay`). Expected
// results are those rules: a prediction's function gets frozen arguments and runs twice under
// `checkReplays`; a per-field fault is Uncomputed with PredictionFault, a whole-callback fault shows
// no overlay; the write is sent either way. R15 and I17 (a store defect fails closed) are reached
// only by a planted fault, which runs outside the per-Task loop.

describe("predictions (EntityStore R6, I9, T5, OverlayReplay)", () => {
  it("OverlayReplay: two increments stay two increments, replayed in mint order over each new confirmed base", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer, fakeFeed } =
      await import("./ledger.ts");

    const run = await ledgerStory("ledger/two-increments")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      // The second adjust queues behind the first in the teller's lane: only the first is sent.
      .world(LedgerServer.adjust.hold())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 7 }))
      .checkpoint("both")
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 4, id: "a", balance: 200, version: 4 },
        ),
      )
      .checkpoint("rebased")
      .run();

    expect(run.checkpoints.both.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 112 }),
    );
    expect(run.checkpoints.rebased.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 212, version: 4, predicted: new Set(["balance"]) }),
    );
  });

  it("EntityStore R6, I9: a prediction function that writes to its frozen record is a PredictionFault; the field shows the value beneath, Uncomputed, and the write is still sent", async () => {
    const { notesStory, editor, Editor, Note, NotesServer } = await import("./notes.ts");

    const run = await notesStory("notes/frozen-mutation")
      .ensure(editor)
      .send(editor, Editor.E.Open())
      .world(NotesServer.save.hold())
      .send(editor, Editor.E.Save({ body: "three four five" }))
      .checkpoint("predicted")
      .run();

    expect(run.checkpoints.predicted.entity(Note, { id: "n1" })).toEqual(
      expect.objectContaining({
        body: "three four five",
        words: 2,
        uncomputed: new Set(["words"]),
        predicted: new Set(["body", "words"]),
      }),
    );
    expect(run.evidence.some((e) => Evidence.$is("PredictionFault")(e))).toBe(true);
    expect(run.checkpoints.predicted.read(NotesServer.save)).toHaveLength(1);
  });

  it("EntityStore R6, I9 (checkReplays): a prediction that answers differently on its second call is a PredictionFault and shows the value beneath", async () => {
    const { notesStory, editor, Editor, Note, NotesServer } = await import("./notes.ts");

    const run = await notesStory("notes/replay-differs")
      .ensure(editor)
      .send(editor, Editor.E.Open())
      .world(NotesServer.stamp.hold())
      .send(editor, Editor.E.Stamp())
      .checkpoint("predicted")
      .run();

    expect(run.checkpoints.predicted.entity(Note, { id: "n1" })).toEqual(
      expect.objectContaining({ words: 2, uncomputed: new Set(["words"]) }),
    );
    expect(run.evidence.filter((e) => Evidence.$is("PredictionFault")(e))).toHaveLength(1);
    expect(run.checkpoints.predicted.read(NotesServer.stamp)).toHaveLength(1);
  });

  it("EntityStore R6 (top-level throw): a predicts callback that throws shows no overlay, reports PredictionFault, and the write is still sent", async () => {
    const { notesStory, editor, Editor, Note, NotesServer } = await import("./notes.ts");

    const run = await notesStory("notes/predicts-throws")
      .ensure(editor)
      .send(editor, Editor.E.Open())
      .world(NotesServer.save.hold())
      .send(editor, Editor.E.Save({ body: "" }))
      .checkpoint("predicted")
      .run();

    expect(run.checkpoints.predicted.entity(Note, { id: "n1" })).toEqual(
      expect.objectContaining({ body: "one two", predicted: new Set() }),
    );
    expect(run.evidence.some((e) => Evidence.$is("PredictionFault")(e))).toBe(true);
    expect(run.checkpoints.predicted.read(NotesServer.save)).toHaveLength(1);
  });

  it("OverlayReplay (Absent): a patch over a record the store does not hold shows nothing and waits with its Attempt until a base lands", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/patch-over-absent")
      .ensure(teller("t1"))
      .world(LedgerServer.adjust.hold())
      .send(teller("t1"), Teller.E.Adjust({ account: "b", by: 5 }))
      .checkpoint("absent")
      .send(teller("t1"), Teller.E.Look({ id: "b" }))
      .checkpoint("base-landed")
      .run();

    expect(run.checkpoints.absent.entity(Account, { id: "b" })).toBeUndefined();
    expect(run.checkpoints["base-landed"].entity(Account, { id: "b" })).toEqual(
      expect.objectContaining({ balance: 55, predicted: new Set(["balance"]) }),
    );
  });

  it("OverlayReplay (Delete claim): a predicted delete reads Deleted everywhere; its definite failure restores the row", async () => {
    const { reversalFailed } = await import("../../fixtures/transfers/domain/statement-stories.ts");

    const { Transfer } = await import("../../fixtures/transfers/domain/statement.ts");
    const { statementOf } = await import("../../fixtures/transfers/domain/statement-domain.ts");

    const run = await reversalFailed.run();

    expect(isDeleted(run.checkpoints.hidden.entity(Transfer, { id: "acct-1-t1" }))).toBe(true);
    expect(run.checkpoints.restored.entity(Transfer, { id: "acct-1-t1" })).toEqual(
      expect.objectContaining({ id: "acct-1-t1", predicted: new Set() }),
    );
    expect(run.checkpoints.restored.read(statementOf("acct-1"))?.memory.error).toBe(
      "POST_DELETE_FAILED",
    );
  });
});
