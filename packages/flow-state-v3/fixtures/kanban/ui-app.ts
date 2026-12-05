import { Layer } from "effect";
import { CardsLive } from "./domain/cards-adapter.ts";
import { BoardSocketLive } from "./streams/board-socket.ts";
import { layerIndexedDb } from "../../src/host/persistence.ts";
import { actorRef, app, runtimeSetup } from "../../src/index.ts";
import { BoardsLive } from "./adapters/boards.ts";
import { WorkspaceLive } from "./adapters/workspace.ts";
import { board, workspace } from "./app.ts";
import { BoardMachine } from "./machines/board.ts";
import { CardDetailMachine } from "./machines/card-detail.ts";
import { CardMenuMachine } from "./machines/card-menu.ts";
import { PreferencesMachine } from "./machines/preferences.ts";
import { ToasterMachine } from "./machines/toaster.ts";
import { WorkspaceMachine } from "./machines/workspace.ts";

/**
 * This device's display preferences.
 */
export const preferences = actorRef(PreferencesMachine, "main");

/**
 * The page's toaster.
 */
export const toaster = actorRef(ToasterMachine, "main");

/**
 * The tracker grown with its toaster, which reads the member's preferences, and the card menu a
 * view makes for each card it shows, beside its workspace, boards and card details.
 */
export const kanbanUi = app({
  id: "kanban",
  machines: {
    workspace: WorkspaceMachine,
    boards: { machine: BoardMachine, context: { member: workspace } },
    details: { machine: CardDetailMachine, context: { columns: board("roadmap") } },
    preferences: PreferencesMachine,
    toaster: { machine: ToasterMachine, context: { showFor: preferences, visible: preferences } },
    menu: CardMenuMachine,
  },
});

/**
 * Its real setup: the boards and workspace services over HTTP, persisted, each capture written at
 * once.
 */
export const kanbanUiSetup = runtimeSetup({
  app: kanbanUi,
  services: Layer.mergeAll(
    BoardsLive("https://boards.example"),
    CardsLive("https://cards.example"),
    BoardSocketLive("wss://boards.example/ws"),
    WorkspaceLive("https://workspace.example"),
    layerIndexedDb(),
  ),
  scope: "kanban",
  persistence: { captureMs: 0 },
});
