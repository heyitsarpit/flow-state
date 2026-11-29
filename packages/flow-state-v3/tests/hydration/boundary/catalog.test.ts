import { Effect, Layer } from "effect";
import * as React from "react";
import { describe, expect, it } from "vite-plus/test";
import { ChecklistBar } from "../../../fixtures/kanban/board-view.tsx";
import { Board } from "../../../fixtures/kanban/machines/board.ts";
import { Workspace } from "../../../fixtures/kanban/machines/workspace.ts";
import { CardsApi } from "../../../fixtures/kanban/domain/cards-services.ts";
import { BoardsApi } from "../../../fixtures/kanban/services.ts";
import { BoardSocket } from "../../../fixtures/kanban/streams/board-socket.ts";
import { kanbanTold, roadmap, workspace } from "../../../fixtures/kanban/told-app.ts";
import { page, searchResultsApp } from "../../../fixtures/search/results-app.ts";
import { SearchPage } from "../../../fixtures/search/machines/search-page.ts";
import { SearchPageView } from "../../../fixtures/search/search-page-view.tsx";
import { SearchApi } from "../../../fixtures/search/services.ts";
import { inspect } from "../../../src/host/inspect.ts";
import { dehydrate } from "../../../src/host/server.ts";
import { runtimeSetup } from "../../../src/index.ts";
import { Hydrate } from "../../../src/react/index.ts";
import { provided } from "../../react/harness.ts";
import { clientOf, hydrateInDom, serverHtml } from "./dom.ts";

// The Hydrate boundary in two more apps (Hydration R15-R17): search's results page and kanban's
// board, each rendered on a server, hydrated in the browser over a client that holds nothing, and
// kept as the server rendered it once the page settles.

// A search port answering every query with `rows`.
const searchPort = (rows: ReadonlyArray<string>) =>
  Layer.succeed(
    SearchApi,
    SearchApi.of({
      suggest: () => Effect.succeed({ suggestions: [] }),
      results: () => Effect.succeed({ rows, total: rows.length }),
      saved: () => Effect.succeed({ searches: [] }),
      save: () => Effect.succeed({ searches: [] }),
    }),
  );

// The boards' ports: no turn here calls them.
const boardPorts = Layer.mergeAll(
  Layer.succeed(
    BoardsApi,
    BoardsApi.of({ move: () => Effect.die("unused"), comment: () => Effect.die("unused") }),
  ),
  Layer.mock(CardsApi)({}),
  Layer.mock(BoardSocket)({}),
);

const attr = (container: HTMLElement, name: string) =>
  container.querySelector(`[${name}]`)?.getAttribute(name);

describe("search's results page hydrates (Hydration R15, R16, R17)", () => {
  it("Hydration R17 (Story of the wrong ending): the page the server rendered for a query hydrates with no mismatch and stays that query's results, never the client's empty page", async () => {
    const payload = await dehydrate(
      runtimeSetup({
        app: searchResultsApp,
        services: searchPort(["shoe rack", "shoes"]),
        scope: "search",
      }),
      (runtime) => {
        runtime.ensureActor(page).send(SearchPage.E.Search({ q: "sho" }));
      },
      { within: "2 seconds" },
    );

    const server = clientOf(searchResultsApp, searchPort([]), "search");

    const tree = (runtime: typeof server.runtime) =>
      provided(
        runtime,
        React.createElement(Hydrate, { payload }, React.createElement(SearchPageView)),
      );

    const html = serverHtml(tree(server.runtime));

    expect(html).toContain('data-q="sho" data-rows="2"');

    const client = clientOf(searchResultsApp, searchPort(["socks"]), "search");
    await client.ready();
    const view = await hydrateInDom(html, tree(client.runtime));

    try {
      expect(view.recovered).toEqual([]);
      expect(view.kept()).toBe(true);
      // Past the free grace: the page is the server's query, its rows read again by the client.
      await client.adjust("10 seconds");
      await view.settle();
      expect(attr(view.container, "data-q")).toBe("sho");
      expect(attr(view.container, "data-rows")).toBe("1");
      expect(
        inspect(client.runtime)
          .actors.filter((a) => String(a.actor).startsWith("Search/SearchPage/"))
          .map((a) => a.uses),
      ).toEqual([["component"]]);
    } finally {
      await view.unmount();
      await client.close();
      await server.close();
    }
  });
});

describe("kanban's board hydrates (Hydration R15, R16, R17)", () => {
  it("Hydration R16, R17: the roadmap's columns the server rendered hydrate with no mismatch, and the board stays as the server left it", async () => {
    const payload = await dehydrate(
      runtimeSetup({ app: kanbanTold, services: boardPorts, scope: "kanban" }),
      (runtime) => {
        runtime.ensureActor(workspace).send(Workspace.E.SignIn({ member: "ada" }));
        const board = runtime.ensureActor(roadmap);
        board.send(Board.E.AddColumn({ id: "todo", title: "To do" }));
        board.send(Board.E.AddColumn({ id: "doing", title: "Doing" }));
      },
      { within: "2 seconds" },
    );

    const server = clientOf(kanbanTold, boardPorts, "kanban");

    const tree = (runtime: typeof server.runtime) =>
      provided(
        runtime,
        React.createElement(
          Hydrate,
          { payload },
          React.createElement(ChecklistBar, { cards: [], onChecked: () => undefined }),
        ),
      );

    const html = serverHtml(tree(server.runtime));

    expect(html).toContain('data-columns="todo,doing"');

    const client = clientOf(kanbanTold, boardPorts, "kanban");
    await client.ready();
    const view = await hydrateInDom(html, tree(client.runtime));

    try {
      expect(view.recovered).toEqual([]);
      expect(view.kept()).toBe(true);
      await client.adjust("10 seconds");
      await view.settle();
      expect(attr(view.container, "data-columns")).toBe("todo,doing");
    } finally {
      await view.unmount();
      await client.close();
      await server.close();
    }
  });
});
