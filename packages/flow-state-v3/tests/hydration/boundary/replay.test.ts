import * as React from "react";
import { describe, expect, it } from "vite-plus/test";
import { acme } from "../../../fixtures/session/app.ts";
import { Org } from "../../../fixtures/session/machines/org.ts";
import { OrgName } from "../../../fixtures/session/workspace-page.tsx";
import { CartButton, StoreHeader } from "../../../fixtures/shop/header-view.tsx";
import { inspect } from "../../../src/host/inspect.ts";
import { layerMemory } from "../../../src/host/persistence.ts";
import { Hydrate } from "../../../src/react/index.ts";
import { renderInDom } from "../../react/dom.ts";
import { provided } from "../../react/harness.ts";
import { closedHeader, headerClient, orgHeader, savedShellClient } from "./apps.ts";

// A payload replayed after the actors it inserted ended, as a back navigation replays a cached
// page (Hydration R9): each such actor is inserted again through the merge table, so the server's
// copy shows, and a younger saved record still wins.

describe("a replay inserts what ended again (Hydration R9)", () => {
  it("Hydration R9 (Story of the wrong ending): the header remounted with its payload after the cart ended shows the server's closed cart, not the machine's default", async () => {
    const payload = await closedHeader();
    const client = headerClient({});
    await client.ready();

    const header = (button: boolean) =>
      React.createElement(
        StoreHeader,
        { payload },
        button ? React.createElement(CartButton) : null,
      );

    const pages = {
      header: header(false),
      away: React.createElement("p"),
      back: header(true),
    };

    const page = (at: keyof typeof pages) => provided(client.runtime, pages[at]);

    const view = await renderInDom(page("header"));

    try {
      await view.rerender(page("away"));
      await client.adjust("10 seconds");

      expect(inspect(client.runtime).actors).toEqual([]);

      await view.rerender(page("back"));

      expect(view.container.querySelector("[data-cart]")?.getAttribute("data-cart")).toBe("CLOSED");
      expect(inspect(client.runtime).actors.map((a) => a.uses)).toEqual([["component"]]);
    } finally {
      await view.unmount();
      await client.close();
    }
  });

  it("Hydration R9: a younger saved record still wins on replay: the org renamed on the client keeps its name when the page comes back", async () => {
    const payload = await orgHeader();
    const client = savedShellClient(layerMemory());
    await client.ready();

    const page = (shown: boolean) =>
      provided(
        client.runtime,
        shown
          ? React.createElement(Hydrate, { payload }, React.createElement(OrgName))
          : React.createElement("p"),
      );

    const view = await renderInDom(page(true));
    const name = () => view.container.querySelector("[data-org]")?.getAttribute("data-org");

    try {
      expect(name()).toBe("Acme Server");

      client.runtime.ensureActor(acme).send(Org.E.Rename({ name: "Acme Later" }));
      await client.adjust("10 millis");
      await view.rerender(page(false));
      await client.adjust("10 seconds");

      expect(inspect(client.runtime).actors).toEqual([]);

      await view.rerender(page(true));

      expect(name()).toBe("Acme Later");
    } finally {
      await view.unmount();
      await client.close();
    }
  });
});
