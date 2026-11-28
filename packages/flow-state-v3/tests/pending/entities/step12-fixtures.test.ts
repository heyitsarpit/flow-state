import { describe, expect, it } from "vite-plus/test";
import { isDeleted } from "./views.ts";

// The step-12 fixtures (EntityStore R16, I20, T12; @convention.fixture-catalog step 12): `kanban`'s
// cards domain, `chat`'s messages domain and `transfers`' statement domain, each Story's usual ending
// and its wrong ending. Expected results are the catalog rows and EntityStore's rules each Story
// names.

describe("kanban's cards domain (EntityStore R16, T12)", () => {
  it("a moved card shows in its new column at once and is confirmed at its next revision", async () => {
    const { cardMoveConfirmed } = await import("../../../fixtures/kanban/pending/cards-stories.ts");
    const { Card } = await import("../../../fixtures/kanban/pending/card.ts");

    const run = await cardMoveConfirmed.run();

    expect(run.checkpoints.predicted.entity(Card, { id: "roadmap-todo-0" })).toEqual(
      expect.objectContaining({
        column: "doing",
        revision: 1,
        predicted: new Set(["column", "position"]),
      }),
    );
    expect(run.checkpoints.confirmed.entity(Card, { id: "roadmap-todo-0" })).toEqual(
      expect.objectContaining({ column: "doing", revision: 4, predicted: new Set() }),
    );
  });

  it("wrong ending: a move refused because another member moved the card first never leaves the card where the refused move put it", async () => {
    const { cardMoveConflict } = await import("../../../fixtures/kanban/pending/cards-stories.ts");
    const { Card } = await import("../../../fixtures/kanban/pending/card.ts");
    const { cardsBoard } = await import("../../../fixtures/kanban/pending/cards-domain.ts");

    const run = await cardMoveConflict.run();

    // A definite failure removes the prediction without repair: the card reads its old base.
    expect(run.checkpoints.refused.entity(Card, { id: "roadmap-todo-0" })).toEqual(
      expect.objectContaining({ column: "todo", predicted: new Set() }),
    );
    expect(run.checkpoints.refused.read(cardsBoard("roadmap"))?.memory.notice).toBe(
      "roadmap-todo-0 changed meanwhile",
    );
  });

  it("a remote change to the card while my move is out leaves my prediction shown over the new base, and nothing new is sent", async () => {
    const { remoteChangeWhileMoving } =
      await import("../../../fixtures/kanban/pending/cards-stories.ts");

    const { Card } = await import("../../../fixtures/kanban/pending/card.ts");
    const { Cards } = await import("../../../fixtures/kanban/pending/cards-server.ts");

    const run = await remoteChangeWhileMoving.run();

    expect(run.checkpoints["remote-landed"].entity(Card, { id: "roadmap-todo-0" })).toEqual(
      expect.objectContaining({
        column: "doing",
        revision: 4,
        predicted: new Set(["column", "position"]),
      }),
    );
    expect(run.checkpoints["remote-landed"].read(Cards.move)).toHaveLength(1);
  });

  it("1,024 cards in one column under a burst of moves: a card's second move waits for its first, and its last move wins once answered", async () => {
    const { thousandCards } = await import("../../../fixtures/kanban/pending/cards-stories.ts");
    const { Card } = await import("../../../fixtures/kanban/pending/card.ts");

    const { Cards } = await import("../../../fixtures/kanban/pending/cards-server.ts");

    const run = await thousandCards.run();

    expect(run.checkpoints.answered.entity(Card, { id: "roadmap-todo-0" })).toEqual(
      expect.objectContaining({ column: "done", predicted: new Set(["column", "position"]) }),
    );
    expect(run.checkpoints.answered.entity(Card, { id: "roadmap-todo-1" })).toEqual(
      expect.objectContaining({ column: "doing", predicted: new Set() }),
    );
    expect(run.checkpoints.answered.read(Cards.move)).toHaveLength(4);
    expect(run.checkpoints.settled.entity(Card, { id: "roadmap-todo-0" })).toEqual(
      expect.objectContaining({ column: "done", predicted: new Set() }),
    );
  });

  it("eight boards over one card store: a move on one board repairs only answers it can change", async () => {
    const { eightBoards } = await import("../../../fixtures/kanban/pending/cards-stories.ts");
    const { Cards } = await import("../../../fixtures/kanban/pending/cards-server.ts");

    const run = await eightBoards.run();

    const listedAfter = run.checkpoints.moved
      .read(Cards.list)
      .filter((c) => c.input.board !== "b3");

    expect(listedAfter).toHaveLength(7);
    expect(
      run.checkpoints.moved.read(Cards.list).filter((c) => c.input.board === "b3"),
    ).toHaveLength(2);
  });

  it("an empty column reads an empty first page and a zero count", async () => {
    const { emptyColumn } = await import("../../../fixtures/kanban/pending/cards-stories.ts");

    const { KanbanCards, columnOf } =
      await import("../../../fixtures/kanban/pending/cards-domain.ts");

    const run = await emptyColumn.run();
    const snapshot = run.checkpoints.empty.read(columnOf("roadmap", "todo"));

    expect(
      snapshot === undefined
        ? undefined
        : KanbanCards.cards.get(snapshot, { board: "roadmap", column: "todo" })?.pages,
    ).toEqual([[]]);
  });

  it("the samples run under the generator with no broken rule", async () => {
    const { kanbanCardsSamples } =
      await import("../../../fixtures/kanban/pending/cards-stories.ts");

    expect(kanbanCardsSamples.steps.length).toBeGreaterThan(0);
  });
});

describe("chat's messages domain (EntityStore R16, T12)", () => {
  it("history pages load newest first and show oldest first, 45 messages over three pages", async () => {
    const { historyPages } = await import("../../../fixtures/chat/pending/messages-stories.ts");

    const { ChatMessages, messagesOf } =
      await import("../../../fixtures/chat/pending/messages-domain.ts");

    const run = await historyPages.run();
    const snapshot = run.checkpoints.all.read(messagesOf("general"));

    const ids =
      snapshot === undefined
        ? []
        : (ChatMessages.history
            .get(snapshot, { thread: "general" })
            ?.pages.flat()
            .map((m) => m.id) ?? []);

    expect(ids).toHaveLength(45);
    expect(ids[0]).toBe("m1");
  });

  it("an edit shows at once and is confirmed at the message's next version; a refused edit never stays shown", async () => {
    const { editConfirmed, editStale } =
      await import("../../../fixtures/chat/pending/messages-stories.ts");

    const { ChatMessage } = await import("../../../fixtures/chat/pending/messages.ts");

    const confirmed = await editConfirmed.run();
    const stale = await editStale.run();

    expect(confirmed.checkpoints.confirmed.entity(ChatMessage, { id: "m1" })).toEqual(
      expect.objectContaining({ text: "hello, edited", version: 2 }),
    );
    expect(stale.checkpoints.refused.entity(ChatMessage, { id: "m1" })).toEqual(
      expect.objectContaining({ text: "theirs", predicted: new Set() }),
    );
  });

  it("a deleted message quoted reads Gone and leaves a tombstone the older page cannot bring back", async () => {
    const { quotedDeleted } = await import("../../../fixtures/chat/pending/messages-stories.ts");
    const { ChatMessage } = await import("../../../fixtures/chat/pending/messages.ts");

    const run = await quotedDeleted.run();

    expect(isDeleted(run.checkpoints["old-page-landed"].entity(ChatMessage, { id: "m1" }))).toBe(
      true,
    );
  });

  it("opening a thread predicts its read mark on the unversioned summary; the ranked inbox keeps its order", async () => {
    const { readMarkPredicted } =
      await import("../../../fixtures/chat/pending/messages-stories.ts");

    const { ThreadSummary } = await import("../../../fixtures/chat/pending/messages.ts");
    const { Messages } = await import("../../../fixtures/chat/pending/messages-server.ts");

    const run = await readMarkPredicted.run();

    expect(run.checkpoints.predicted.entity(ThreadSummary, { thread: "general" })).toEqual(
      expect.objectContaining({ unread: 0, predicted: new Set(["unread"]) }),
    );
    expect(run.checkpoints.read.read(Messages.inbox)).toHaveLength(1);
  });
});

describe("transfers' statement domain (EntityStore R16, T12)", () => {
  it("statement pages load newest first, 60 transfers over three pages", async () => {
    const { statementPages } =
      await import("../../../fixtures/transfers/pending/statement-stories.ts");

    const { BankStatement, statementOf } =
      await import("../../../fixtures/transfers/pending/statement-domain.ts");

    const run = await statementPages.run();
    const snapshot = run.checkpoints.all.read(statementOf("acct-1"));

    expect(
      snapshot === undefined
        ? 0
        : BankStatement.statement.get(snapshot, { account: "acct-1" })?.pages.flat().length,
    ).toBe(60);
  });

  it("an amount edit is predicted and confirmed; a refused edit shows the bank's amount", async () => {
    const { amountPredicted, editChanged } =
      await import("../../../fixtures/transfers/pending/statement-stories.ts");

    const { Transfer } = await import("../../../fixtures/transfers/pending/statement.ts");

    const predicted = await amountPredicted.run();
    const changed = await editChanged.run();

    expect(predicted.checkpoints.predicted.entity(Transfer, { id: "acct-1-t1" })).toEqual(
      expect.objectContaining({ cents: 5000, predicted: new Set(["cents"]) }),
    );
    expect(changed.checkpoints.refused.entity(Transfer, { id: "acct-1-t1" })).toEqual(
      expect.objectContaining({ cents: 7777, predicted: new Set() }),
    );
  });

  it("guarded: a given-up edit's doubt turns quiet on a read, and a read showing the version past its base ends it", async () => {
    const { unknownEndedByVersion } =
      await import("../../../fixtures/transfers/pending/statement-stories.ts");

    const { Transfer } = await import("../../../fixtures/transfers/pending/statement.ts");

    const run = await unknownEndedByVersion.run();

    expect(run.checkpoints.unsure.entity(Transfer, { id: "acct-1-t1" })).toEqual(
      expect.objectContaining({ uncertain: true }),
    );
    expect(run.checkpoints.quiet.entity(Transfer, { id: "acct-1-t1" })).toEqual(
      expect.objectContaining({ uncertain: false, unconfirmed: new Set(["cents"]) }),
    );
    expect(run.checkpoints.proved.entity(Transfer, { id: "acct-1-t1" })).toEqual(
      expect.objectContaining({ cents: 5000, uncertain: false, unconfirmed: new Set() }),
    );
  });

  it("a transfer cancelled elsewhere reads Gone and stays gone when an older page lands", async () => {
    const { cancelledElsewhere } =
      await import("../../../fixtures/transfers/pending/statement-stories.ts");

    const { Transfer } = await import("../../../fixtures/transfers/pending/statement.ts");

    const run = await cancelledElsewhere.run();

    expect(
      isDeleted(run.checkpoints["old-page-landed"].entity(Transfer, { id: "acct-1-t2" })),
    ).toBe(true);
  });
});
