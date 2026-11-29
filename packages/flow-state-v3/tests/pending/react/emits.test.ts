import { Deferred, Effect } from "effect";
import * as React from "react";
import { act, Suspense } from "react";
import { describe, expect, it } from "vite-plus/test";
import { ChecklistBar } from "../../../fixtures/kanban/pending/board-view.tsx";
import { CardMenuButton } from "../../../fixtures/kanban/pending/card-menu-view.tsx";
import { Board } from "../../../fixtures/kanban/machines/board.ts";
import { ResultsPager } from "../../../fixtures/search/pending/pager-view.tsx";
import { PagerMachine } from "../../../fixtures/search/machines/pager.ts";
import { app, runtimeSetup } from "../../../src/index.ts";
import { renderInDom } from "../../react/dom.ts";
import { click, focused, press, the, withText } from "./events.ts";
import { provided } from "./harness.ts";
import { cardMenuRuntime, roadmapWithItems } from "./kanban.ts";

// Emits in React (React O3; Host R3, I4; Changes R19): a handler of the latest render runs after
// the commit of the first render whose snapshot is at or after the emit's turn, in turn order,
// never from a render React discards; a fragment's emits come under its instance name and a
// copy's handler hears its keys.

type Heard = { readonly calls: Array<string> };

const menuFor = (heard: Heard, tag: string) =>
  React.createElement(CardMenuButton, {
    card: "c1",
    board: "roadmap",
    workspace: "w1",
    priority: "medium",
    readOnly: false,
    onChose: (item) => void heard.calls.push(`${tag} chose ${item}`),
    onPriority: () => undefined,
    onFocus: (menuShown) =>
      void heard.calls.push(`focus with the menu ${menuShown ? "shown" : "gone"}`),
  });

describe("a handler runs after the commit that shows its turn (React O3; Host R3, I4)", () => {
  it("Host I4; React O3: Escape's Focus runs once the render showing the menu closed has committed: the items are gone and the button takes focus", async () => {
    const runtime = await cardMenuRuntime();
    const heard: Heard = { calls: [] };
    const view = await renderInDom(provided(runtime, menuFor(heard, "first")));

    try {
      const trigger = the(view.container, "#menu-c1");

      await click(trigger);
      expect(view.container.querySelector("[role=menu]")).not.toBeNull();
      await press(trigger, "Escape");

      expect(heard.calls).toEqual(["focus with the menu gone"]);
      expect(focused()).toBe(trigger);
    } finally {
      await view.unmount();
    }
  });

  it("Changes R19; React O3: Rename's Chose and Focus, emitted in one turn, run in turn order, each once, by the latest render's handlers", async () => {
    const runtime = await cardMenuRuntime();
    const heard: Heard = { calls: [] };
    const view = await renderInDom(provided(runtime, menuFor(heard, "first")));

    try {
      await view.rerender(provided(runtime, menuFor(heard, "latest")));
      await click(the(view.container, "#menu-c1"));
      await click(withText(view.container, "[role=menu] button", "Rename"));

      expect(heard.calls).toEqual(["latest chose rename", "focus with the menu gone"]);
    } finally {
      await view.unmount();
    }
  });

  it("Host R3; React O3: Read the page again tells the list its page though no snapshot changed, once, after a commit", async () => {
    const runtime = runtimeSetup({
      app: app({ id: "search", machines: { pager: PagerMachine } }),
    }).construct();

    await Effect.runPromise(runtime.ready());
    const pages: Array<number> = [];

    const view = await renderInDom(
      provided(
        runtime,
        React.createElement(ResultsPager, {
          total: 50,
          size: 10,
          onPage: (page) => void pages.push(page),
        }),
      ),
    );

    try {
      await click(withText(view.container, "button", "Read the page again"));

      expect(pages).toEqual([0]);
    } finally {
      await view.unmount();
    }
  });
});

describe("a copy's handler hears its keys (React O3; Changes R19)", () => {
  it("React O3: checking all on two cards tells the bar each item's text with the column, card and item keys, outermost first; after unmount nothing more is heard", async () => {
    const { runtime, board } = await roadmapWithItems();
    const heard: Array<readonly [string, ReadonlyArray<string>]> = [];

    const view = await renderInDom(
      provided(
        runtime,
        React.createElement(ChecklistBar, {
          cards: ["c1", "c3"],
          onChecked: (text, keys) => void heard.push([text, keys]),
        }),
      ),
    );

    try {
      for (const button of view.container.querySelectorAll("button")) await click(button);

      expect(heard).toEqual([
        ["Draft", ["todo", "c1", "i1"]],
        ["Bisect", ["doing", "c3", "i1"]],
      ]);
    } finally {
      await view.unmount();
    }

    await act(async () => {
      board.send(Board.E.AddItem({ card: "c1", id: "i2", text: "Review", signOff: false }));
      board.send(Board.E.CheckAll({ card: "c1" }));
    });

    expect(heard).toHaveLength(2);
  });
});

describe("a render React discards delivers nothing (React O3)", () => {
  it("React O3 (Story of the wrong ending): a check while the bar's first render is suspended is never heard; once it commits, the next check tells each item once", async () => {
    const { runtime, board } = await roadmapWithItems();
    const gate = Effect.runSync(Deferred.make<void>());
    const heard: Array<string> = [];

    const Gate = () => {
      if (!Effect.runSync(Deferred.isDone(gate))) throw Effect.runPromise(Deferred.await(gate));

      return null;
    };

    const view = await renderInDom(
      provided(
        runtime,
        React.createElement(
          Suspense,
          { fallback: React.createElement("p", { "data-waiting": "yes" }) },
          React.createElement(ChecklistBar, {
            cards: ["c1"],
            onChecked: (text) => void heard.push(text),
          }),
          React.createElement(Gate),
        ),
      ),
    );

    try {
      await act(async () => {
        board.send(Board.E.CheckAll({ card: "c1" }));
      });
      expect(heard).toEqual([]);

      await act(async () => {
        Effect.runSync(Deferred.succeed(gate, undefined));
        await Effect.runPromise(Deferred.await(gate));
      });
      await act(async () => {
        board.send(Board.E.AddItem({ card: "c1", id: "i2", text: "Review", signOff: false }));
        board.send(Board.E.CheckAll({ card: "c1" }));
      });

      expect(heard).toEqual(["Draft", "Review"]);
    } finally {
      await view.unmount();
    }
  });

  it("React O3; Strict Mode: the doubled render and effects hear each check once", async () => {
    const { runtime } = await roadmapWithItems();
    const heard: Array<string> = [];

    const view = await renderInDom(
      provided(
        runtime,
        React.createElement(ChecklistBar, {
          cards: ["c1"],
          onChecked: (text) => void heard.push(text),
        }),
        true,
      ),
    );

    try {
      await click(the(view.container, "button"));

      expect(heard).toEqual(["Draft"]);
    } finally {
      await view.unmount();
    }
  });
});
