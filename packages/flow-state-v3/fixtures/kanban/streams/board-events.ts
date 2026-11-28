import { samplesOf, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { Boards } from "../server/boards.ts";
import { board, kanbanSetup } from "../app.ts";
import { Cards } from "../domain/cards-server.ts";
import { Board } from "../machines/board.ts";
import { fakeCardEvents, kanbanFakes } from "../server/fakes.ts";
import { BoardSocketLost } from "./board-socket.ts";

/**
 * Story: two boards share the multiplexed stream factory with key isolation and receive staggered remote changes while local moves run.
 */
export const boardMultiplexAndMoveStory = Story.app(kanbanSetup, {
  id: "kanban/board-events-multiplex",
  fixtures: kanbanFakes,
  runRules,
})
  .ensure(board("roadmap"))
  .ensure(board("bugs"))
  .world(fakeCardEvents.live({ board: "roadmap" }, { proof: "ok" }))
  .world(fakeCardEvents.live({ board: "bugs" }, { proof: "ok" }))
  .send(
    board("roadmap"),
    Board.E.MoveCard({
      card: "c1",
      from: "todo",
      to: "doing",
      title: "Spec",
      position: 0,
    }),
  )
  .world(fakeCardEvents.emit({ board: "roadmap" }, { seq: 1, cardId: "c2", column: "done" }))
  .world(fakeCardEvents.emit({ board: "bugs" }, { seq: 1, cardId: "b1", column: "triage" }));

/**
 * Story of wrong ending: switching to `TABLE` leaves `boardEvents` unplaced (`O.boardEvents.get` -> `Option.none()`).
 */
export const boardUnplacedInTableStory = Story.app(kanbanSetup, {
  id: "kanban/board-unplaced-table",
  fixtures: kanbanFakes,
  runRules,
})
  .ensure(board("roadmap"))
  .send(board("roadmap"), Board.E.ShowTable())
  .checkpoint("in-table")
  .send(board("roadmap"), Board.E.ShowBoard())
  .world(fakeCardEvents.live({ board: "roadmap" }, { proof: "ok" }))
  .checkpoint("back-in-board");

/**
 * Story of wrong ending: enabling a second operation on the same `(contract, key)` emits `DuplicateSession` while each session runs independently.
 */
export const boardDuplicateSessionStory = Story.app(kanbanSetup, {
  id: "kanban/board-duplicate-session",
  fixtures: kanbanFakes,
  runRules,
})
  .ensure(board("roadmap"))
  .world(fakeCardEvents.live({ board: "roadmap" }, { proof: "ok" }))
  .send(board("roadmap"), Board.E.ToggleAudit())
  .world(fakeCardEvents.emit({ board: "roadmap" }, { seq: 1, cardId: "c1", column: "doing" }))
  .checkpoint("duplicate-session");

/**
 * Sample event moving a card to the locked done column.
 */
export const moveLockedCardEvent = Board.E.MoveCard({
  card: "c1",
  from: "todo",
  to: "done",
  title: "Spec",
  position: 0,
});

/**
 * Sample event toggling the audit stream for duplicate-session testing.
 */
export const toggleBoardAuditEvent = Board.E.ToggleAudit();

/**
 * Generated sample seed for `boardEvents` multiplexing, `TABLE` unplacement, and `DuplicateSession`.
 */
export const kanbanEventsSamples = samplesOf({
  id: "kanban-board-events",
  story: Story.app(kanbanSetup, {
    id: "kanban-board-events/samples",
    fixtures: kanbanFakes,
    runRules,
  }),
  names: {
    setup: "kanbanEventsSetup",
    fixtures: ["BoardsFake", "CardsFake", "fakeCardEvents.layer(BoardSocket)"],
  },
  actors: { roadmap: board("roadmap") },
  servers: { Boards },
  failures: [
    Cards.lock({ column: "done" }),
    fakeCardEvents.down({ board: "roadmap" }, "ws-drop"),
    fakeCardEvents.fail({ board: "roadmap" }, new BoardSocketLost({ code: 1006 })),
  ],
  landedFailures: [],
  values: { moveLockedCardEvent, toggleBoardAuditEvent },
  controls: [
    fakeCardEvents.live({ board: "roadmap" }, { proof: "ok" }),
    fakeCardEvents.emit({ board: "roadmap" }, { seq: 1, cardId: "c2", column: "done" }),
  ],
  steps: (story) =>
    story
      .ensure(board("roadmap"))
      .send(board("roadmap"), moveLockedCardEvent)
      .send(board("roadmap"), toggleBoardAuditEvent)
      .send(board("roadmap"), Board.E.ShowTable())
      .send(board("roadmap"), Board.E.ShowBoard()),
});
