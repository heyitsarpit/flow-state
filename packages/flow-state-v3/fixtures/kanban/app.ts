import { Layer } from "effect";
import { layerIndexedDb } from "../../src/host/persistence.ts";
import { actorRef, app, runtimeSetup } from "../../src/index.ts";
import { WorkspaceMachine } from "./machines/workspace.ts";
import { BoardMachine } from "./machines/board.ts";
import { BoardsLive } from "./adapters/boards.ts";
import { CardDetailMachine } from "./machines/card-detail.ts";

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
 * The tracker: the workspace, its boards, each reading the member, and card details opened by the
 * view, each reading the roadmap's columns.
 */
export const kanbanApp = app({
  id: "kanban",
  machines: {
    workspace: WorkspaceMachine,
    boards: { machine: BoardMachine, context: { member: workspace } },
    details: { machine: CardDetailMachine, context: { columns: board("roadmap") } },
  },
});

/**
 * The tracker's real setup: the boards service over HTTP, persisted, each capture written at once.
 */
export const kanbanSetup = runtimeSetup({
  app: kanbanApp,
  services: Layer.merge(BoardsLive("https://boards.example"), layerIndexedDb()),
  scope: "kanban",
  persistence: { captureMs: 0 },
});
