import { samplesOf } from "../../../src/host/testing/index.ts";
import { Cards } from "../domain/cards-server.ts";
import { workspace } from "../app.ts";
import { Board } from "../machines/board.ts";
import { Boards } from "../server/boards.ts";
import { kanbanStory, roadmap } from "./usual.ts";
import { Workspace } from "../machines/workspace.ts";
import { Preferences } from "../machines/preferences.ts";
import { Toaster } from "../machines/toaster.ts";
import { Workspaces } from "../server/workspace.ts";
import { preferences, toaster } from "../ui-app.ts";
import { plain, toasterStory } from "./toaster.ts";

/**
 * What members do on a board, for generated runs: columns, cards and items added (an empty id, a
 * repeated card, an item needing sign-off), check-all on a card and on none, a card removed, the
 * table view and back, a filter, an empty comment, and moves, one into a locked column.
 */
export const boardSamples = samplesOf({
  id: "kanban-board",
  story: kanbanStory("kanban-board/samples"),
  names: {
    setup: "kanbanSetup",
    fixtures: ["BoardsFake", "CardsFake", "fakeCardEvents.layer(BoardSocket)"],
  },
  actors: { workspace, roadmap },
  servers: { Boards, Cards },
  failures: [Cards.lock({ column: "done" })],
  landedFailures: [],
  values: {},
  controls: [],
  steps: (story) =>
    story
      .send(workspace, Workspace.E.SignIn({ member: "ada" }))
      .send(roadmap, Board.E.AddColumn({ id: "todo", title: "To do" }))
      .send(roadmap, Board.E.AddColumn({ id: "", title: "" }))
      .send(roadmap, Board.E.AddCard({ column: "todo", id: "c1", title: "Spec" }))
      .send(roadmap, Board.E.AddCard({ column: "todo", id: "c1", title: "Again" }))
      .send(roadmap, Board.E.AddItem({ card: "c1", id: "i1", text: "", signOff: false }))
      .send(roadmap, Board.E.AddItem({ card: "c1", id: "i2", text: "Sign", signOff: true }))
      .send(roadmap, Board.E.CheckAll({ card: "c1" }))
      .send(roadmap, Board.E.CheckAll({ card: "nowhere" }))
      .send(roadmap, Board.E.Comment({ card: "c1", text: "" }))
      .send(roadmap, Board.E.RemoveCard({ column: "todo", id: "c1" }))
      .send(roadmap, Board.E.ShowTable())
      .send(roadmap, Board.E.ShowBoard())
      .send(roadmap, Board.E.Filter({ text: "" }))
      .send(
        roadmap,
        Board.E.MoveCard({ card: "c1", from: "todo", to: "done", title: "Spec", position: 0 }),
      ),
});

/**
 * What the page and its member do to the toaster, for generated runs: E1, closing, pressing and
 * updating on an empty toaster; E5, lengths of 0, −1, 2^31 − 1 and 2^31 ms; a sticky toast, an
 * update and a toast shown again under its id; an archive, its card refused, an undo and a card
 * archived elsewhere; the pointer over the toasts and gone; a press let go and a swipe; closing one
 * and all; and the member showing one toast at a time for two seconds.
 */
export const toasterSamples = samplesOf({
  id: "kanban-toaster",
  story: toasterStory("kanban-toaster/samples"),
  names: {
    setup: "kanbanUiSetup",
    fixtures: ["BoardsFake", "CardsFake", "fakeCardEvents.layer(BoardSocket)", "WorkspaceFake"],
  },
  actors: { preferences, toaster },
  servers: { Workspaces },
  failures: [Workspaces.refuse({ card: "c1", reason: "locked" })],
  landedFailures: [],
  values: {},
  controls: [Workspaces.allow({ card: "c1" })],
  steps: (story) =>
    story
      .send(toaster, Toaster.E.DismissAll())
      .send(toaster, Toaster.E.Dismiss({ id: "a", how: "close" }))
      .send(toaster, Toaster.E.Press({ id: "a" }))
      .send(toaster, plain("a"))
      .send(toaster, plain("zero", 0))
      .send(toaster, plain("negative", -1))
      .send(toaster, plain("longest", 2 ** 31 - 1))
      .send(toaster, plain("past", 2 ** 31))
      .send(toaster, plain("pinned", "sticky"))
      .send(
        toaster,
        Toaster.E.Update({ id: "a", title: "a again", description: "", kind: "error" }),
      )
      .send(toaster, plain("a", 1000))
      .send(toaster, Toaster.E.Archive({ id: "t1", card: "c1", title: "Write the spec" }))
      .send(toaster, Toaster.E.Archived({ id: "t2", card: "c2", title: "Pick a name" }))
      .send(toaster, Toaster.E.Undo({ id: "t2" }))
      .send(toaster, Toaster.E.Hover({ over: true }))
      .send(toaster, Toaster.E.Hover({ over: false }))
      .send(toaster, Toaster.E.Press({ id: "t2" }))
      .send(toaster, Toaster.E.Release({ id: "t2", swiped: false }))
      .send(toaster, Toaster.E.Release({ id: "t2", swiped: true }))
      .send(toaster, Toaster.E.Dismiss({ id: "a", how: "close" }))
      .send(toaster, Toaster.E.DismissAll())
      .send(preferences, Preferences.E.SetToasts({ showFor: 2000, visible: 1 })),
});
