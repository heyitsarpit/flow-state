import { Fake, samplesOf, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { BoardsFake } from "../server/boards.ts";
import { BoardSocket, boardEvents } from "../streams/board-events.ts";
import { Board, ColumnCards, cardsBoard, columnOf, kanbanCardsSetup } from "./cards-domain.ts";
import { Cards, CardsFake } from "./cards-server.ts";

/**
 * The deterministic board events the Stories push.
 */
export const fakeCardEvents = Fake.stream(boardEvents);

const fixtures = [BoardsFake, CardsFake, fakeCardEvents.layer(BoardSocket)];

const roadmap = cardsBoard("roadmap");

const todo = columnOf("roadmap", "todo");

const doing = columnOf("roadmap", "doing");

const moveEvent = (card: string, to: string, position: number) =>
  Board.E.MoveCard({ card, from: "todo", to, title: card, position });

/**
 * Story: a column loads, a card is moved, shown in its new column at once and confirmed by the
 * server at its next revision.
 */
export const cardMoveConfirmed = Story.app(kanbanCardsSetup, {
  id: "kanban/card-move-confirmed",
  fixtures,
  runRules,
})
  .world(Cards.seed({ board: "roadmap", column: "todo", count: 3 }))
  .ensure(todo)
  .ensure(doing)
  .ensure(roadmap)
  .checkpoint("loaded")
  .world(Cards.move.hold())
  .send(roadmap, moveEvent("roadmap-todo-0", "doing", 0))
  .checkpoint("predicted")
  .world(Cards.move.release())
  .checkpoint("confirmed");

/**
 * Story of the wrong ending: another member moved the card first, so the guarded move is refused
 * and the card shows where the server has it, never where the refused move put it.
 */
export const cardMoveConflict = Story.app(kanbanCardsSetup, {
  id: "kanban/card-move-conflict",
  fixtures,
  runRules,
})
  .world(Cards.seed({ board: "roadmap", column: "todo", count: 3 }))
  .ensure(todo)
  .ensure(roadmap)
  .world(Cards.moveBy({ card: "roadmap-todo-0", to: "done", position: 9 }))
  .send(roadmap, moveEvent("roadmap-todo-0", "doing", 0))
  .checkpoint("refused");

/**
 * Story: the move's answer is lost; the card stays predicted and uncertain while one forced repair
 * asks the server, then the user tries the move again.
 */
export const cardMoveUnknown = Story.app(kanbanCardsSetup, {
  id: "kanban/card-move-unknown",
  fixtures,
  runRules,
})
  .world(Cards.seed({ board: "roadmap", column: "todo", count: 3 }))
  .ensure(todo)
  .ensure(roadmap)
  .world(Cards.move.drop())
  .send(roadmap, moveEvent("roadmap-todo-0", "doing", 0))
  .checkpoint("unsure")
  .send(roadmap, Board.E.RetryMove({ card: "roadmap-todo-0" }))
  .checkpoint("retried");

/**
 * Story: another member deletes a card; opening it reads NotFound, which leaves a tombstone, and a
 * page asked before the delete cannot bring it back.
 */
export const cardDeletedByOther = Story.app(kanbanCardsSetup, {
  id: "kanban/card-deleted-by-other",
  fixtures,
  runRules,
})
  .world(Cards.seed({ board: "roadmap", column: "todo", count: 3 }))
  .world(Cards.list.hold())
  .ensure(todo)
  .world(Cards.removeBy({ card: "roadmap-todo-1" }))
  .send(todo, ColumnCards.E.Open({ card: "roadmap-todo-1" }))
  .checkpoint("gone")
  .world(Cards.list.release())
  .checkpoint("stale-page-landed");

/**
 * Story: another member's change to the card arrives on the board events while my move is out; my
 * prediction stays shown over the new base and nothing new is sent.
 */
export const remoteChangeWhileMoving = Story.app(kanbanCardsSetup, {
  id: "kanban/remote-change-while-moving",
  fixtures,
  runRules,
})
  .world(Cards.seed({ board: "roadmap", column: "todo", count: 3 }))
  .ensure(todo)
  .ensure(roadmap)
  .world(fakeCardEvents.live({ board: "roadmap" }, { proof: "ok" }))
  .world(Cards.move.hold())
  .send(roadmap, moveEvent("roadmap-todo-0", "doing", 0))
  .world(Cards.renameBy({ card: "roadmap-todo-0", title: "Renamed" }))
  .world(
    fakeCardEvents.emit({ board: "roadmap" }, { seq: 4, cardId: "roadmap-todo-0", column: "todo" }),
  )
  .checkpoint("remote-landed")
  .world(Cards.move.release())
  .checkpoint("settled");

/**
 * Story: a column of 120 cards loads two pages, then a card leaving it on the board events rebuilds
 * both pages at once.
 */
export const cardPagesRepaired = Story.app(kanbanCardsSetup, {
  id: "kanban/card-pages-repaired",
  fixtures,
  runRules,
})
  .world(Cards.seed({ board: "roadmap", column: "todo", count: 120 }))
  .ensure(todo)
  .send(todo, ColumnCards.E.LoadMore())
  .checkpoint("two-pages")
  .world(fakeCardEvents.live({ board: "roadmap" }, { proof: "ok" }))
  .world(
    fakeCardEvents.emit(
      { board: "roadmap" },
      { seq: 200, cardId: "roadmap-todo-5", column: "done" },
    ),
  )
  .checkpoint("repaired");

/**
 * Story: 1,024 cards in one column, with a burst of moves faster than the server answers them: the
 * first three are held on the wire; the card moved twice sends its second move only after its first
 * answers, and that one is held too until the last release.
 */
export const thousandCards = Story.app(kanbanCardsSetup, {
  id: "kanban/cards-one-column",
  fixtures,
  runRules,
})
  .world(Cards.seed({ board: "roadmap", column: "todo", count: 1024 }))
  .ensure(todo)
  .ensure(roadmap)
  .world(Cards.move.hold({ times: 4 }))
  .send(roadmap, moveEvent("roadmap-todo-0", "doing", 0))
  .send(roadmap, moveEvent("roadmap-todo-1", "doing", 1))
  .send(roadmap, moveEvent("roadmap-todo-2", "doing", 2))
  .send(roadmap, moveEvent("roadmap-todo-0", "done", 0))
  .checkpoint("burst")
  .world(Cards.move.release(), Cards.move.release(), Cards.move.release())
  .checkpoint("answered")
  .world(Cards.move.release())
  .checkpoint("settled");

const BOARDS = ["b1", "b2", "b3", "b4", "b5", "b6", "b7", "b8"] as const;

/**
 * Story: eight boards, each with a column view and a search open, all reading the one card store;
 * a move on one board repairs only the answers it can change.
 */
export const eightBoards = BOARDS.reduce(
  (story, board) =>
    story
      .world(Cards.seed({ board, column: "todo", count: 8 }))
      .ensure(columnOf(board, "todo"))
      .send(columnOf(board, "todo"), ColumnCards.E.Search({ text: "Card" })),
  Story.app(kanbanCardsSetup, { id: "kanban/cards-eight-boards", fixtures, runRules }),
)
  .ensure(cardsBoard("b3"))
  .send(
    cardsBoard("b3"),
    Board.E.MoveCard({
      card: "b3-todo-2",
      from: "todo",
      to: "doing",
      title: "Card 2",
      position: 0,
    }),
  )
  .checkpoint("moved");

/**
 * Story of an empty domain: a column with no cards loads an empty first page and a zero count.
 */
export const emptyColumn = Story.app(kanbanCardsSetup, {
  id: "kanban/cards-empty-column",
  fixtures,
  runRules,
})
  .ensure(todo)
  .checkpoint("empty");

/**
 * Sample event: a card moved to a column the server locked.
 */
export const moveIntoLocked = moveEvent("roadmap-todo-0", "done", 0);

/**
 * Generated sample seed for the cards domain: moves, deletes, opens and pages, with lost, held and
 * refused answers and another member's changes.
 */
export const kanbanCardsSamples = samplesOf({
  id: "kanban-cards",
  story: Story.app(kanbanCardsSetup, { id: "kanban-cards/samples", fixtures, runRules }).world(
    Cards.seed({ board: "roadmap", column: "todo", count: 4 }),
  ),
  names: {
    setup: "kanbanCardsSetup",
    fixtures: ["BoardsFake", "CardsFake", "fakeCardEvents.layer(BoardSocket)"],
  },
  actors: { roadmap, todo },
  servers: { Cards },
  failures: [Cards.lock({ column: "done" }), fakeCardEvents.down({ board: "roadmap" }, "ws-drop")],
  landedFailures: [],
  values: {
    moveIntoLocked,
    moveFarDown: moveEvent("roadmap-todo-1", "doing", Number.MAX_SAFE_INTEGER),
    moveToEmptyColumn: moveEvent("roadmap-todo-2", "", 0),
  },
  controls: [
    Cards.moveBy({ card: "roadmap-todo-1", to: "doing", position: 3 }),
    Cards.renameBy({ card: "roadmap-todo-2", title: "Renamed" }),
    Cards.removeBy({ card: "roadmap-todo-3" }),
    fakeCardEvents.live({ board: "roadmap" }, { proof: "ok" }),
  ],
  steps: (story) =>
    story
      .ensure(todo)
      .ensure(roadmap)
      .send(roadmap, moveIntoLocked)
      .send(roadmap, moveEvent("roadmap-todo-1", "doing", 0))
      .send(todo, ColumnCards.E.Delete({ card: "roadmap-todo-2" }))
      .send(todo, ColumnCards.E.Open({ card: "roadmap-todo-3" }))
      .send(todo, ColumnCards.E.LoadMore()),
});
