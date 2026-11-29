import * as React from "react";
import { act } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { ChecklistBar } from "../../../fixtures/kanban/pending/board-view.tsx";
import { Board } from "../../../fixtures/kanban/machines/board.ts";
import { renderInDom } from "../../react/dom.ts";
import { click, the } from "./events.ts";
import { provided } from "./harness.ts";
import { roadmapWithItems } from "./kanban.ts";

// Server rendering delivers no emit (React O3): the same bar that hears a check in the browser
// hears nothing from a server render of it, even when the Runtime emits after the render.

describe("server rendering delivers no emit (React O3)", () => {
  it("React O3 (Story of the wrong ending): a check after the bar is rendered to a string is never heard, while the mounted bar hears its check once", async () => {
    const { runtime, board } = await roadmapWithItems();
    const heard: Array<string> = [];

    const bar = provided(
      runtime,
      React.createElement(ChecklistBar, {
        cards: ["c1"],
        onChecked: (text) => void heard.push(`server ${text}`),
      }),
    );

    expect(renderToString(bar)).toContain("Check all on");

    await act(async () => {
      board.send(Board.E.CheckAll({ card: "c1" }));
    });
    expect(heard).toEqual([]);

    const view = await renderInDom(
      provided(
        runtime,
        React.createElement(ChecklistBar, {
          cards: ["c1"],
          onChecked: (text) => void heard.push(`client ${text}`),
        }),
      ),
    );

    try {
      await click(the(view.container, "button"));

      expect(heard).toEqual(["client Draft"]);
    } finally {
      await view.unmount();
    }
  });
});
