import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { Workspace } from "../machines/workspace.ts";
import { BoardsFake } from "../server/boards.ts";
import { kanbanToldSetup, roadmap, workspace } from "../told-app.ts";
import { Board } from "../machines/board.ts";

/**
 * Ada on the roadmap with two columns, a card in each and three items on the first card, the
 * second card's one item sharing the first item's id.
 */
export const toldFilled = (id: string) =>
  Story.app(kanbanToldSetup, { id, fixtures: [BoardsFake], runRules })
    .ensure(workspace)
    .send(workspace, Workspace.E.SignIn({ member: "ada" }))
    .ensure(roadmap)
    .send(roadmap, Board.E.AddColumn({ id: "todo", title: "To do" }))
    .send(roadmap, Board.E.AddColumn({ id: "doing", title: "Doing" }))
    .send(roadmap, Board.E.AddCard({ column: "todo", id: "c1", title: "Write the spec" }))
    .send(roadmap, Board.E.AddCard({ column: "doing", id: "c3", title: "Fix the build" }))
    .send(roadmap, Board.E.AddItem({ card: "c1", id: "i1", text: "Draft", signOff: false }))
    .send(roadmap, Board.E.AddItem({ card: "c1", id: "i2", text: "Review", signOff: false }))
    .send(roadmap, Board.E.AddItem({ card: "c1", id: "i3", text: "Publish", signOff: false }))
    .send(roadmap, Board.E.AddItem({ card: "c3", id: "i1", text: "Bisect", signOff: false }));

const checked = (column: string, card: string, item: string, text: string) =>
  ({
    name: "Checked",
    payload: { text },
    address: `lanes[${column}]/stack[${card}]/checklist[${item}]`,
  }) as const;

/**
 * "Check all" on the first card tells the view once per item, in the card's order, each under its
 * column, card and item; then the second card's item, whose id is the first card's first, is told
 * under its own column and card.
 */
export const toldChecked = toldFilled("kanban/told-checked")
  .send(roadmap, Board.E.CheckAll({ card: "c1" }))
  .emits(roadmap, [
    checked("todo", "c1", "i1", "Draft"),
    checked("todo", "c1", "i2", "Review"),
    checked("todo", "c1", "i3", "Publish"),
  ])
  .checkpoint("first card")
  .send(roadmap, Board.E.CheckAll({ card: "c3" }))
  .emits(roadmap, [checked("doing", "c3", "i1", "Bisect")])
  .checkpoint("second card");

/**
 * An item that needs a sign-off refuses the whole "check all", so no item tells the view; "check
 * all" on the other card still tells. Wrong ending: the plain items tick in the view while the
 * board shows them unchecked.
 */
export const toldRefused = toldFilled("kanban/told-refused")
  .send(roadmap, Board.E.AddItem({ card: "c1", id: "i4", text: "Sign off", signOff: true }))
  .send(roadmap, Board.E.CheckAll({ card: "c1" }))
  .emits(roadmap, [])
  .checkpoint("refused")
  .send(roadmap, Board.E.CheckAll({ card: "c3" }))
  .emits(roadmap, [checked("doing", "c3", "i1", "Bisect")])
  .checkpoint("other card");

/**
 * In the table view the columns wait frozen: "check all" reaches none of them and nothing is told;
 * back on the board they thaw unchecked and tell nothing; the next "check all" tells once per
 * item. A reload tells nothing.
 */
export const toldFrozen = toldFilled("kanban/told-frozen")
  .send(roadmap, Board.E.ShowTable())
  .send(roadmap, Board.E.CheckAll({ card: "c1" }))
  .emits(roadmap, [])
  .checkpoint("table")
  .send(roadmap, Board.E.ShowBoard())
  .reload()
  .emits(roadmap, [])
  .checkpoint("reloaded")
  .send(roadmap, Board.E.CheckAll({ card: "c1" }))
  .emits(roadmap, [
    checked("todo", "c1", "i1", "Draft"),
    checked("todo", "c1", "i2", "Review"),
    checked("todo", "c1", "i3", "Publish"),
  ])
  .checkpoint("checked");

/**
 * Every Story of the board that tells its view, by name.
 */
export const toldStories = { toldChecked, toldRefused, toldFrozen };
