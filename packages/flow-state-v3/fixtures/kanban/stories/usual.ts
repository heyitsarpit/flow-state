import { Story } from "../../../src/host/testing/index.ts";
import { Cards } from "../domain/cards-server.ts";
import { kanbanFakes } from "../server/fakes.ts";
import { runRules } from "../../rules.ts";
import { Workspace } from "../machines/workspace.ts";
import { board, kanbanSetup, workspace } from "../app.ts";
import { Boards } from "../server/boards.ts";
import { CardDetailMachine } from "../machines/card-detail.ts";
import { Board } from "../machines/board.ts";

/**
 * The tracker with a store and no server: every board Story starts here.
 */
export const kanbanStory = (id: string) =>
  Story.app(kanbanSetup, { id, fixtures: kanbanFakes, runRules });

/**
 * The roadmap board.
 */
export const roadmap = board("roadmap");

/**
 * Ada signed in, on the roadmap with three columns, three cards and a two-item checklist on the
 * first card.
 */
export const filled = (id: string) =>
  kanbanStory(id)
    .ensure(workspace)
    .send(workspace, Workspace.E.SignIn({ member: "ada" }))
    .ensure(roadmap)
    .send(roadmap, Board.E.AddColumn({ id: "todo", title: "To do" }))
    .send(roadmap, Board.E.AddColumn({ id: "doing", title: "Doing" }))
    .send(roadmap, Board.E.AddColumn({ id: "done", title: "Done" }))
    .send(roadmap, Board.E.AddCard({ column: "todo", id: "c1", title: "Write the spec" }))
    .send(roadmap, Board.E.AddCard({ column: "todo", id: "c2", title: "Pick a name" }))
    .send(roadmap, Board.E.AddCard({ column: "doing", id: "c3", title: "Fix the build" }))
    .send(roadmap, Board.E.AddItem({ card: "c1", id: "i1", text: "Draft", signOff: false }))
    .send(roadmap, Board.E.AddItem({ card: "c1", id: "i2", text: "Review", signOff: false }));

/**
 * The board filled, then "check all" on the first card: its two items are checked, nothing else.
 */
export const boardUsual = filled("kanban/board-usual")
  .checkpoint("filled")
  .send(roadmap, Board.E.CheckAll({ card: "c1" }))
  .checkpoint("checked");

/**
 * The table view and back: the columns wait as they were, a column removed meanwhile is gone,
 * and one added meanwhile appears only once the board view is back; the filter bar, placed on the
 * board view only, starts again.
 */
export const boardTable = filled("kanban/board-table")
  .send(roadmap, Board.E.Filter({ text: "spec" }))
  .send(roadmap, Board.E.CheckAll({ card: "c1" }))
  .checkpoint("board")
  .send(roadmap, Board.E.ShowTable())
  .checkpoint("table")
  .send(roadmap, Board.E.AddColumn({ id: "later", title: "Later" }))
  .send(roadmap, Board.E.RemoveColumn({ id: "done" }))
  .checkpoint("table edited")
  .send(roadmap, Board.E.ShowBoard())
  .checkpoint("board again");

/**
 * "Check all" on a card one of whose items needs a sign-off: that item refuses, so the whole
 * "check all" is refused and no item is checked.
 */
export const boardCheckSignOff = filled("kanban/board-check-sign-off")
  .send(roadmap, Board.E.AddItem({ card: "c1", id: "i3", text: "Sign off", signOff: true }))
  .send(roadmap, Board.E.CheckAll({ card: "c1" }))
  .checkpoint("refused");

/**
 * "Check all" on a card with no checklist, and on a card no column holds: each reaches no item,
 * and nothing changes.
 */
export const boardCheckNone = filled("kanban/board-check-none")
  .send(roadmap, Board.E.CheckAll({ card: "c2" }))
  .send(roadmap, Board.E.CheckAll({ card: "nowhere" }))
  .checkpoint("nothing");

/**
 * "Check all" sent from the table view, where every column waits frozen: the raise reaches no copy,
 * and back on the board the items are as they were.
 */
export const boardCheckInTable = filled("kanban/board-check-in-table")
  .send(roadmap, Board.E.ShowTable())
  .send(roadmap, Board.E.CheckAll({ card: "c1" }))
  .checkpoint("checked in table")
  .send(roadmap, Board.E.ShowBoard())
  .checkpoint("board again");

/**
 * Reloads with the board live and in the table view: every column, card and item comes back as it
 * was, at every depth, the frozen ones frozen.
 */
export const boardReloaded = filled("kanban/board-reloaded")
  .send(roadmap, Board.E.CheckAll({ card: "c1" }))
  .checkpoint("checked")
  .reload()
  .checkpoint("reloaded")
  .send(roadmap, Board.E.ShowTable())
  .reload()
  .checkpoint("reloaded in table")
  .send(roadmap, Board.E.ShowBoard())
  .checkpoint("board again");

/**
 * A card removed from its column takes its checklist with it; the column's other cards stay.
 */
export const boardCardRemoved = filled("kanban/board-card-removed")
  .send(roadmap, Board.E.RemoveCard({ column: "todo", id: "c1" }))
  .checkpoint("removed");

/**
 * Two hundred cards in one column, then "check all" on the last: the column holds them in order
 * and the raise passes through every one.
 */
export const boardManyCards = Array.from(
  { length: 200 },
  (_, n) => `k${String(n).padStart(3, "0")}`,
)
  .reduce(
    (story, id) => story.send(roadmap, Board.E.AddCard({ column: "doing", id, title: id })),
    filled("kanban/load-board-many-cards"),
  )
  .send(roadmap, Board.E.AddItem({ card: "k199", id: "x", text: "Last", signOff: false }))
  .send(roadmap, Board.E.CheckAll({ card: "k199" }))
  .checkpoint("many");

/**
 * Fifty-one items on one card that places fifty: the last gets no copy.
 */
export const boardChecklistFull = Array.from(
  { length: 51 },
  (_, n) => `j${String(n).padStart(2, "0")}`,
)
  .reduce(
    (story, id) =>
      story.send(roadmap, Board.E.AddItem({ card: "c2", id, text: id, signOff: false })),
    filled("kanban/board-checklist-full"),
  )
  .checkpoint("full");

/**
 * Moves: the first card to Doing is confirmed and lands there; one to a locked column is refused
 * and stays; a quick second move of the same card while the first is on the wire replaces the
 * queued one, and only the last lands.
 */
export const boardMoves = filled("kanban/board-moves")
  .send(
    roadmap,
    Board.E.MoveCard({
      card: "c1",
      from: "todo",
      to: "doing",
      title: "Write the spec",
      position: 0,
    }),
  )
  .checkpoint("moved")
  .world(Cards.lock({ column: "done" }))
  .send(
    roadmap,
    Board.E.MoveCard({
      card: "c3",
      from: "doing",
      to: "done",
      title: "Fix the build",
      position: 0,
    }),
  )
  .checkpoint("refused")
  .world(Cards.move.hold())
  .send(
    roadmap,
    Board.E.MoveCard({ card: "c2", from: "todo", to: "doing", title: "Pick a name", position: 0 }),
  )
  .send(
    roadmap,
    Board.E.MoveCard({ card: "c2", from: "todo", to: "later", title: "Pick a name", position: 0 }),
  )
  .send(
    roadmap,
    Board.E.MoveCard({ card: "c2", from: "todo", to: "doing", title: "Pick a name", position: 0 }),
  )
  .world(Cards.move.release())
  .checkpoint("settled");

/**
 * A card's detail panel, opened by the view, reads the roadmap's columns as they change.
 */
export const cardDetail = filled("kanban/card-detail")
  .create(CardDetailMachine, { input: { card: "c1" } })
  .checkpoint("opened")
  .send(roadmap, Board.E.AddColumn({ id: "later", title: "Later" }))
  .checkpoint("column added");

/**
 * The board is disposed while a card's comment is on the wire: the comment, whose cancel no
 * fragment lists, is kept going on the wire with the Runtime.
 */
export const boardDisposedMidComment = filled("kanban/board-disposed-mid-comment")
  .world(Boards.comment.hold())
  .send(roadmap, Board.E.Comment({ card: "c1", text: "Looks good" }))
  .checkpoint("posting")
  .dispose(roadmap)
  .checkpoint("disposed");

/**
 * Every board Story, by name.
 */
export const boardStories = {
  boardUsual,
  boardTable,
  boardCheckSignOff,
  boardCheckNone,
  boardCheckInTable,
  boardReloaded,
  boardCardRemoved,
  boardManyCards,
  boardChecklistFull,
  boardMoves,
  cardDetail,
  boardDisposedMidComment,
};
