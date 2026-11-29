import { Effect, Layer } from "effect";
import { CardsApi } from "../../../fixtures/kanban/domain/cards-services.ts";
import { Board } from "../../../fixtures/kanban/machines/board.ts";
import { Workspace } from "../../../fixtures/kanban/machines/workspace.ts";
import { CardMenuMachine } from "../../../fixtures/kanban/machines/card-menu.ts";
import { BoardsApi, WorkspaceApi } from "../../../fixtures/kanban/services.ts";
import { BoardSocket } from "../../../fixtures/kanban/streams/board-socket.ts";
import { kanbanTold, roadmap, workspace } from "../../../fixtures/kanban/told-app.ts";
import { app, runtimeSetup } from "../../../src/index.ts";

// A test double of the boards server: no turn here calls it.
const services = Layer.mergeAll(
  Layer.succeed(
    BoardsApi,
    BoardsApi.of({ move: () => Effect.die("unused"), comment: () => Effect.die("unused") }),
  ),
  Layer.mock(CardsApi)({}),
  Layer.mock(BoardSocket)({}),
);

/**
 * A readied tracker with Ada signed in and the roadmap holding two columns, a card in each and
 * one checklist item per card, both items named `i1`.
 */
export const roadmapWithItems = async () => {
  const runtime = runtimeSetup({ app: kanbanTold, services }).construct();
  // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- the test readies its Runtime at its own boundary
  await Effect.runPromise(runtime.ready());
  runtime.ensureActor(workspace).send(Workspace.E.SignIn({ member: "ada" }));
  const board = runtime.ensureActor(roadmap);

  for (const event of [
    Board.E.AddColumn({ id: "todo", title: "To do" }),
    Board.E.AddColumn({ id: "doing", title: "Doing" }),
    Board.E.AddCard({ column: "todo", id: "c1", title: "Write the spec" }),
    Board.E.AddCard({ column: "doing", id: "c3", title: "Fix the build" }),
    Board.E.AddItem({ card: "c1", id: "i1", text: "Draft", signOff: false }),
    Board.E.AddItem({ card: "c3", id: "i1", text: "Bisect", signOff: false }),
  ])
    board.send(event);

  return { runtime, board };
};

/**
 * A readied tracker holding only the card menu, over a workspace service whose calls succeed.
 */
export const cardMenuRuntime = async () => {
  const runtime = runtimeSetup({
    app: app({ id: "kanban", machines: { menu: CardMenuMachine } }),
    services: Layer.succeed(
      WorkspaceApi,
      WorkspaceApi.of({
        boards: () => Effect.succeed([]),
        archive: () => Effect.void,
        restore: () => Effect.void,
      }),
    ),
  }).construct();

  // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- the test readies its Runtime at its own boundary
  await Effect.runPromise(runtime.ready());

  return runtime;
};
