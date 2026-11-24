import { Layer } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { actorRef, app, runtimeSetup } from "../../../src/index.ts";
import { BoardsLive } from "../adapters/boards.ts";
import { board, workspace } from "../app.ts";
import { BoardMachine } from "../machines/board.ts";
import { WorkspaceMachine } from "../machines/workspace.ts";
import { CardDetailMachine } from "./card-detail.ts";

/**
 * The detail panel of the roadmap's first card, with its comment box.
 */
export const firstCard = actorRef(CardDetailMachine, { card: "c1" });

/**
 * The tracker whose card panels comment.
 */
export const kanbanCommented = app({
  id: "kanban",
  machines: {
    workspace: WorkspaceMachine,
    boards: { machine: BoardMachine, context: { member: workspace } },
    details: { machine: CardDetailMachine, context: { columns: board("roadmap") } },
  },
});

/**
 * Its real setup: the boards service over HTTP, persisted, each capture written at once.
 */
export const kanbanCommentedSetup = runtimeSetup({
  app: kanbanCommented,
  services: Layer.merge(BoardsLive("https://boards.example"), layerIndexedDb()),
  scope: "kanban",
  persistence: { captureMs: 0 },
});
