import { Layer } from "effect";
import { layerIndexedDb } from "../../src/host/persistence.ts";
import { actorRef, app, runtimeSetup } from "../../src/index.ts";
import { WorkspaceMachine } from "./machines/workspace.ts";
import { BoardMachine } from "./machines/board.ts";
import { BoardsLive } from "./adapters/boards.ts";
import { CardDetailMachine } from "./machines/card-detail.ts";
import { ColumnCardsMachine } from "./machines/column-cards.ts";
import { CardsLive } from "./domain/cards-adapter.ts";
import { BoardSocketLive } from "./streams/board-socket.ts";

/**
 * The workspace of this device's member.
 */
export const workspace = actorRef(WorkspaceMachine, "main");

/**
 * A board, named by its id.
 */
export const board = (id: string) => actorRef(BoardMachine, { board: id });

/**
 * The detail panel of the roadmap's first card, with its comment box.
 */
export const firstCard = actorRef(CardDetailMachine, { card: "c1" });

/**
 * The tracker: the workspace, its boards, each reading the member, card details opened by the view,
 * each reading the roadmap's columns, and each column's cards read from the cards domain.
 */
export const kanbanApp = app({
  id: "kanban",
  machines: {
    workspace: WorkspaceMachine,
    boards: { machine: BoardMachine, context: { member: workspace } },
    details: { machine: CardDetailMachine, context: { columns: board("roadmap") } },
    columns: { machine: ColumnCardsMachine, context: { member: workspace } },
  },
});

/**
 * The tracker's real setup: the boards and cards services over HTTP, the board events over the
 * shared socket, persisted, each capture written at once.
 */
export const kanbanSetup = runtimeSetup({
  app: kanbanApp,
  services: Layer.mergeAll(
    BoardsLive("https://boards.example"),
    CardsLive("https://cards.example"),
    BoardSocketLive("wss://boards.example/ws"),
    layerIndexedDb(),
  ),
  scope: "kanban",
  persistence: { captureMs: 0 },
});
