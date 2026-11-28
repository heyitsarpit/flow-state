import { Layer } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { actorRef, app, runtimeSetup } from "../../../src/index.ts";
import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { BoardsLive } from "../adapters/boards.ts";
import { board, workspace } from "../app.ts";
import { CardsLive } from "../domain/cards-adapter.ts";
import { Board, BoardMachine } from "../machines/board.ts";
import { CardDetail, CardDetailMachine } from "../machines/card-detail.ts";
import { ColumnCardsMachine } from "../machines/column-cards.ts";
import { Workspace, WorkspaceMachine } from "../machines/workspace.ts";
import { kanbanFakes } from "../server/fakes.ts";
import { BoardSocketLive } from "../streams/board-socket.ts";

/**
 * The tracker with the card detail panel loaded on demand: the board ships first, and the panel's
 * code loads when a card is opened.
 */
export const kanbanLazyDetail = app({
  id: "kanban",
  machines: {
    workspace: WorkspaceMachine,
    boards: { machine: BoardMachine, context: { member: workspace } },
    details: {
      id: "Kanban/CardDetail",
      load: () => import("../machines/card-detail.ts").then((m) => m.CardDetailMachine),
      context: { columns: board("roadmap") },
    },
    columns: { machine: ColumnCardsMachine, context: { member: workspace } },
  },
});

/**
 * The lazy tracker's real setup, as the tracker's own.
 */
export const kanbanLazyDetailSetup = runtimeSetup({
  app: kanbanLazyDetail,
  services: Layer.mergeAll(
    BoardsLive("https://boards.example"),
    CardsLive("https://cards.example"),
    BoardSocketLive("wss://boards.example/ws"),
    layerIndexedDb(),
  ),
  scope: "kanban",
  persistence: { captureMs: 0 },
});

/**
 * The second card's panel, as the panel's own module names it.
 */
export const secondCard = actorRef(CardDetailMachine, { card: "c2" });

/**
 * Ada on the roadmap, with two columns: the menu of the second card is asked to open before any
 * panel was opened, then she opens the panel and its menu; the panel lists the roadmap's columns.
 */
export const lazyDetailOpened = Story.app(kanbanLazyDetailSetup, {
  id: "kanban/lazy-detail-opened",
  fixtures: kanbanFakes,
  runRules,
})
  .ensure(workspace)
  .send(workspace, Workspace.E.SignIn({ member: "ada" }))
  .ensure(board("roadmap"))
  .send(board("roadmap"), Board.E.AddColumn({ id: "todo", title: "To do" }))
  .send(board("roadmap"), Board.E.AddColumn({ id: "done", title: "Done" }))
  .send(secondCard, CardDetail.E.OpenMenu())
  .checkpoint("board")
  .ensure(secondCard)
  .send(secondCard, CardDetail.E.OpenMenu())
  .checkpoint("menu");
