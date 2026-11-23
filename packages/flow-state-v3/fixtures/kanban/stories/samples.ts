import { samplesOf } from "../../../src/host/testing/index.ts";
import { workspace } from "../app.ts";
import { Board } from "../machines/board.ts";
import { Boards } from "../server/boards.ts";
import { kanbanStory, roadmap } from "./usual.ts";
import { Workspace } from "../machines/workspace.ts";

/**
 * What members do on a board, for generated runs: columns, cards and items added (an empty id, a
 * repeated card, an item needing sign-off), check-all on a card and on none, a card removed, the
 * table view and back, a filter, an empty comment, and moves, one into a locked column.
 */
export const boardSamples = samplesOf({
  id: "kanban-board",
  story: kanbanStory("kanban-board/samples"),
  names: { setup: "kanbanSetup", fixtures: ["BoardsFake"] },
  actors: { workspace, roadmap },
  servers: { Boards },
  failures: [Boards.lock({ column: "done" })],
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
      .send(roadmap, Board.E.MoveCard({ card: "c1", from: "todo", to: "done", title: "Spec" })),
});
