import { Layer } from "effect";
import { CardsLive } from "./domain/cards-adapter.ts";
import { BoardSocketLive } from "./streams/board-socket.ts";
import { layerIndexedDb } from "../../src/host/persistence.ts";
import { actorRef, app, runtimeSetup } from "../../src/index.ts";
import { BoardsLive } from "./adapters/boards.ts";
import { WorkspaceMachine } from "./machines/workspace.ts";
import { BoardMachine } from "./machines/board.ts";

/**
 * The workspace of this device's member.
 */
export const workspace = actorRef(WorkspaceMachine, "main");

/**
 * The roadmap board, whose checklist items tell its view when they are checked.
 */
export const roadmap = actorRef(BoardMachine, { board: "roadmap" });

/**
 * The tracker whose checklist items tell the board's view when they are checked.
 */
export const kanbanTold = app({
  id: "kanban",
  machines: {
    workspace: WorkspaceMachine,
    boards: { machine: BoardMachine, context: { member: workspace } },
  },
});

/**
 * Its real setup: the boards service over HTTP, persisted, each capture written at once.
 */
export const kanbanToldSetup = runtimeSetup({
  app: kanbanTold,
  services: Layer.mergeAll(
    BoardsLive("https://boards.example"),
    CardsLive("https://cards.example"),
    BoardSocketLive("wss://boards.example/ws"),
    layerIndexedDb(),
  ),
  scope: "kanban",
  persistence: { captureMs: 0 },
});
