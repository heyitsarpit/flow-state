import { Effect, Layer, Option } from "effect";
import { CardsApi } from "../../fixtures/kanban/domain/cards-services.ts";
import { BoardSocket } from "../../fixtures/kanban/streams/board-socket.ts";
import { describe, expect, it } from "vite-plus/test";
import { CardMenu, CardMenuMachine } from "../../fixtures/kanban/machines/card-menu.ts";
import { Toaster } from "../../fixtures/kanban/machines/toaster.ts";
import { BoardsApi, WorkspaceApi } from "../../fixtures/kanban/services.ts";
import { kanbanUi, preferences, toaster } from "../../fixtures/kanban/ui-app.ts";
import { runtimeSetup } from "../../src/index.ts";

// The card menu's archive shown as a toast: the two meet only in the view, which hears the menu's
// `Archived` and tells the page's toaster. Expected results: Changes R19 (the menu tells its view
// once, at the publication that shows the archive done), the toaster's list rules (an archived
// card's toast is a success about that card, offering Undo), and R16 and R17 (an archive the menu
// left behind when it closed tells nothing, so no toast claims it).

// A test double of the services: every archive succeeds once its answer is let go; the boards
// service is never called here.
const served = () => {
  const archived: Array<string> = [];
  const restored: Array<string> = [];
  const waiting: Array<() => void> = [];

  const services = Layer.mergeAll(
    Layer.succeed(
      BoardsApi,
      BoardsApi.of({ move: () => Effect.die("unused"), comment: () => Effect.die("unused") }),
    ),
    Layer.mock(CardsApi)({}),
    Layer.mock(BoardSocket)({}),
    Layer.succeed(
      WorkspaceApi,
      WorkspaceApi.of({
        boards: () => Effect.succeed([]),
        archive: ({ card }) =>
          Effect.callback<void>((resume) => {
            waiting.push(() => {
              archived.push(card);
              resume(Effect.void);
            });

            return Effect.void;
          }),
        restore: ({ card }) => Effect.sync(() => void restored.push(card)),
      }),
    ),
  );

  const release = () => {
    for (const answer of waiting.splice(0)) answer();
  };

  return { services, archived, restored, release };
};

const settled = () => Effect.runPromise(Effect.sleep("20 millis"));

const started = () => {
  const { services, archived, restored, release } = served();
  const runtime = runtimeSetup({ app: kanbanUi, services }).construct();
  Effect.runSync(runtime.ready());
  runtime.ensureActor(preferences);
  const page = runtime.ensureActor(toaster);

  const menu = runtime.createActor(CardMenuMachine, {
    input: { card: "c1", board: "roadmap", workspace: "acme" },
    props: { triggers: ["row-c1"] },
  });

  // The view: an archived card is shown on the page's toaster.
  menu.onEmit({
    Archived: ({ card }) =>
      page.send(Toaster.E.Archived({ id: `archived-${card}`, card, title: "Write the spec" })),
  });

  const toasts = () =>
    Option.match(page.getSnapshot(), { onNone: () => [], onSome: (s) => s.memory.toasts });

  return { page, menu, archived, restored, release, toasts };
};

describe("the menu's archive shown as a toast (Changes R19; the view joins two actors)", () => {
  it("Changes R19: the archive done, the view shows a success toast about the card, offering Undo", async () => {
    const { page, menu, archived, restored, release, toasts } = started();

    menu.send(CardMenu.E.Open({ trigger: "row-c1" }));
    menu.send(CardMenu.E.Choose({ item: "archive" }));
    await settled();

    expect(toasts()).toEqual([]);

    release();
    await settled();

    expect(archived).toEqual(["c1"]);
    expect(toasts()).toEqual([
      {
        id: "archived-c1",
        title: "Archived Write the spec",
        description: "",
        kind: "success",
        lasts: "default",
        card: "c1",
      },
    ]);

    page.send(Toaster.E.Undo({ id: "archived-c1" }));
    await settled();

    expect(restored).toEqual(["c1"]);
  });

  it("Changes R16, R17: an archive the menu left behind when it closed goes out but tells nothing, so no toast claims it. Wrong ending: a toast for a menu the user closed", async () => {
    const { menu, archived, release, toasts } = started();

    menu.send(CardMenu.E.Open({ trigger: "row-c1" }));
    menu.send(CardMenu.E.Choose({ item: "archive" }));
    menu.send(CardMenu.E.Close({ reason: "outside" }));
    await settled();
    release();
    await settled();

    expect(archived).toEqual(["c1"]);
    expect(toasts()).toEqual([]);
  });
});
