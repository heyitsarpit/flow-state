import { Effect, Layer } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { runtimeSetup } from "../../../src/index.ts";
import { BoardsApi } from "../../../fixtures/kanban/services.ts";
import { played } from "../../rules/played.ts";
import { sweptClean } from "../../fragments.ts";
import { toldIn } from "../channels.ts";

// Checklist items, copies of copies of copies, tell the board's view when they are checked.
// Expected results: Changes R15, R19, W10 (a fan-out reaches the live copies in list order, never a
// frozen one), its Emits paragraph (an emit holds its address by value), I14; Host's emit listener
// (a copy's handler hears its innermost key and every key along its address, outermost first).

const stories = () => import("../../../fixtures/kanban/pending/stories.ts");

const checked = (column: string, card: string, item: string, text: string) =>
  [
    "Kanban/Board",
    `lanes[${column}]/stack[${card}]/checklist[${item}]`,
    "Checked",
    { text },
  ] as const;

describe("checklist items tell the board's view (Changes R19; Testing O1)", () => {
  it.fails("Changes R15, R19: check all tells once per item in the card's order, each under its column, card and item", async () => {
    const run = await played((await stories()).toldStories.toldChecked);

    expect(toldIn(run)).toEqual([
      checked("todo", "c1", "i1", "Draft"),
      checked("todo", "c1", "i2", "Review"),
      checked("todo", "c1", "i3", "Publish"),
      checked("doing", "c3", "i1", "Bisect"),
    ]);
  });

  it.fails("Changes R1: an item that needs a sign-off refuses the whole check all, so no item tells and none is done; the other card still tells. Wrong ending: ticks the board never shows", async () => {
    const { roadmap } = await import("../../../fixtures/kanban/pending/app.ts");
    const run = await played((await stories()).toldStories.toldRefused);
    const items = run.checkpoints.refused.read(roadmap)?.memory.lanes?.[0]?.stack?.[0]?.checklist;

    expect(items?.map((i) => i.done)).toEqual([false, false, false, false]);
    expect(toldIn(run)).toEqual([checked("doing", "c3", "i1", "Bisect")]);
  });

  it.fails("Changes W10, R5: frozen columns hear no check all and tell nothing; their thaw and a reload tell nothing; the next check all tells once per item", async () => {
    const run = await played((await stories()).toldStories.toldFrozen);

    expect(toldIn(run)).toEqual([
      checked("todo", "c1", "i1", "Draft"),
      checked("todo", "c1", "i2", "Review"),
      checked("todo", "c1", "i3", "Publish"),
    ]);
  });

  it.fails("Changes I14: a reload at every step of the Stories that tell breaks no run rule", async () => {
    await sweptClean(Object.values((await stories()).toldStories));
  });
});

describe("a copy's listener hears its keys (Host R3 and its emit listener inputs)", () => {
  it.fails("Host R3: the item's listener hears its own key and every key along its address, outermost first; two items of one id are told apart", async () => {
    const { kanbanTold, roadmap, workspace } =
      await import("../../../fixtures/kanban/pending/app.ts");
    const { Board } = await import("../../../fixtures/kanban/pending/board.ts");
    const { Workspace } = await import("../../../fixtures/kanban/machines/workspace.ts");
    // A test double of the boards server: no turn here calls it.
    const services = Layer.succeed(
      BoardsApi,
      BoardsApi.of({ move: () => Effect.die("unused"), comment: () => Effect.die("unused") }),
    );
    const runtime = runtimeSetup({ app: kanbanTold, services }).construct();
    Effect.runSync(runtime.ready());
    runtime.ensureActor(workspace).send(Workspace.E.SignIn({ member: "ada" }));
    const board = runtime.ensureActor(roadmap);
    const heard: Array<unknown> = [];

    for (const event of [
      Board.E.AddColumn({ id: "todo", title: "To do" }),
      Board.E.AddColumn({ id: "doing", title: "Doing" }),
      Board.E.AddCard({ column: "todo", id: "c1", title: "Write the spec" }),
      Board.E.AddCard({ column: "doing", id: "c3", title: "Fix the build" }),
      Board.E.AddItem({ card: "c1", id: "i1", text: "Draft", signOff: false }),
      Board.E.AddItem({ card: "c3", id: "i1", text: "Bisect", signOff: false }),
    ])
      board.send(event);

    board.onEmit({
      lanes: {
        stack: {
          checklist: { Checked: ({ text }, { key, keys }) => void heard.push([text, key, keys]) },
        },
      },
    });
    board.send(Board.E.CheckAll({ card: "c1" }));
    board.send(Board.E.CheckAll({ card: "c3" }));

    expect(heard).toEqual([
      ["Draft", "i1", ["todo", "c1", "i1"]],
      ["Bisect", "i1", ["doing", "c3", "i1"]],
    ]);
  });
});
