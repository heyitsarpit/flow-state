import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { actorRef, app, runtimeSetup } from "../../../src/index.ts";
import { WorkspaceMachine } from "./workspace.ts";
import { BoardMachine } from "./board.ts";

/**
 * The workspace of this device's member.
 */
export const workspace = actorRef(WorkspaceMachine, "main");

/**
 * A board, named by its id.
 */
export const board = (id: string) => actorRef(BoardMachine, { board: id });

/**
 * The tracker: the workspace and its boards, each reading the member.
 */
export const kanbanApp = app({
  id: "kanban",
  machines: {
    workspace: WorkspaceMachine,
    boards: { machine: BoardMachine, context: { member: workspace } },
  },
});

/**
 * The tracker's real setup: persisted, each capture written at once.
 */
export const kanbanSetup = runtimeSetup({
  app: kanbanApp,
  services: layerIndexedDb(),
  scope: "kanban",
  persistence: { captureMs: 0 },
});
