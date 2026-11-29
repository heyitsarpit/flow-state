import * as React from "react";
import { describe, expect, it } from "vite-plus/test";
import { PlanBadge } from "../../../fixtures/session/billing-view.tsx";
import { miniCart } from "../../../fixtures/shop/app.ts";
import {
  CartButton,
  CartPeek,
  PricesAsOf,
  StoreHeader,
} from "../../../fixtures/shop/pending/header-view.tsx";
import { inspect } from "../../../src/host/inspect.ts";
import { Hydrate } from "../../../src/react/index.ts";
import { entriesOf } from "../../lazy/entries.ts";
import { provided } from "../../react/harness.ts";
import { WorkspaceShell } from "../../../fixtures/session/pending/workspace-page.tsx";
import {
  billingPage,
  closedHeader,
  emptyHeader,
  headerClient,
  layoutAndPage,
  shellClient,
} from "./apps.ts";
import { hydrateInDom, serverHtml } from "./dom.ts";

// The first render reads props and ancestor payloads only (Hydration R16; ServerRendering O4):
// the server renders with a fresh Runtime that never readies, the browser hydrates over a Runtime
// that already holds different live data, and React recovers from no mismatch.

const LINES = { l1: { variantId: "v-red", quantity: 1 }, l2: { variantId: "v-blue", quantity: 2 } };

const attr = (container: HTMLElement, name: string) =>
  container.querySelector(`[${name}]`)?.getAttribute(name);

describe("the first client render matches the server's (Hydration R16; ServerRendering O4)", () => {
  it("Hydration R16 (Story of the wrong ending): the header hydrates as closed with no mismatch though the client's cart is open and full; the open cart shows after", async () => {
    const payload = await closedHeader();
    const server = headerClient({});

    const tree = (runtime: typeof server.runtime) =>
      provided(
        runtime,
        React.createElement(StoreHeader, { payload }, React.createElement(CartButton)),
      );

    const html = serverHtml(tree(server.runtime));

    expect(html).toContain('data-cart="CLOSED"');

    const client = headerClient(LINES);
    await client.ready();
    client.runtime.ensureActor(miniCart);
    await client.adjust("1 second");

    const view = await hydrateInDom(html, tree(client.runtime));

    try {
      expect(view.recovered).toEqual([]);
      expect(view.kept()).toBe(true);
      await view.settle();
      expect(attr(view.container, "data-cart")).toBe("SHOWN");
      expect(attr(view.container, "data-lines")).toBe("2");
    } finally {
      await view.unmount();
      client.close();
      server.close();
    }
  });

  it("Hydration R16: a lookup no ancestor payload carries is none on both sides, though the client holds the cart", async () => {
    const payload = await emptyHeader();
    const server = headerClient({});

    const tree = (runtime: typeof server.runtime) =>
      provided(
        runtime,
        React.createElement(StoreHeader, { payload }, React.createElement(CartPeek)),
      );

    const html = serverHtml(tree(server.runtime));

    expect(html).toContain('data-peek="none"');

    const client = headerClient(LINES);
    await client.ready();
    client.runtime.ensureActor(miniCart);
    await client.adjust("1 second");

    const view = await hydrateInDom(html, tree(client.runtime));

    try {
      expect(view.recovered).toEqual([]);
      expect(view.kept()).toBe(true);
    } finally {
      await view.unmount();
      client.close();
      server.close();
    }
  });

  it("Hydration R16: the header's prices show the capture time on both sides, though the client's clock is a minute on", async () => {
    const payload = await closedHeader();
    const server = headerClient({});

    const tree = (runtime: typeof server.runtime) =>
      provided(
        runtime,
        React.createElement(StoreHeader, { payload }, React.createElement(PricesAsOf)),
      );

    const html = serverHtml(tree(server.runtime));

    expect(html).toContain(`data-as-of="${String(payload.capturedAt)}"`);

    const client = headerClient({});
    await client.ready();
    await client.adjust("1 minute");

    const view = await hydrateInDom(html, tree(client.runtime));

    try {
      expect(view.recovered).toEqual([]);
      expect(view.kept()).toBe(true);
    } finally {
      await view.unmount();
      client.close();
      server.close();
    }
  });
});

describe("a lazy piece in the overlay is read with the ref's machine, never adopted (Hydration R16; LazyFeatures O4)", () => {
  it("Hydration R16: the server-rendered plan badge shows the server's notice from the payload; billing stays Inactive and loads nothing", async () => {
    const payload = await billingPage();
    const server = shellClient();

    const html = serverHtml(
      provided(
        server.runtime,
        React.createElement(Hydrate, { payload }, React.createElement(PlanBadge)),
      ),
    );

    try {
      expect(html).toContain('data-notice="NoPersistence"');
      expect(server.loads.count).toBe(0);
      expect(entriesOf(inspect(server.runtime))["Workspace/Billing"]).toBe("Inactive");
    } finally {
      server.close();
    }
  });
});

describe("a server render reads no Runtime data (Hydration R16; ServerRendering O6)", () => {
  it("Hydration R16: a render Runtime's own open cart never reaches the render of a payload whose cart is closed", async () => {
    const closed = await closedHeader();
    const server = headerClient({});

    const render = (payload: typeof closed) =>
      serverHtml(
        provided(
          server.runtime,
          React.createElement(StoreHeader, { payload }, React.createElement(CartButton)),
        ),
      );

    try {
      await server.ready();
      server.runtime.ensureActor(miniCart);
      await server.adjust("1 second");

      expect(render(closed)).toContain('data-cart="CLOSED"');
      expect(inspect(server.runtime).actors.map((a) => a.snapshot.state)).toEqual(["SHOWN"]);
    } finally {
      server.close();
    }
  });
});

describe("a server with no page renders the shell's streamed segments (Hydration R16; ServerRendering O7)", () => {
  it("Hydration R16: the workspace shell renders where there is no window, without throwing: the layout's org and the page's plan, each from its own payload", async () => {
    const { layout, page } = await layoutAndPage();
    const server = shellClient();

    try {
      expect("window" in globalThis).toBe(false);

      const html = serverHtml(
        provided(server.runtime, React.createElement(WorkspaceShell, { layout, page })),
      );

      expect(html).toContain("data-org=");
      expect(html).not.toContain('data-plan="none"');
      expect(server.loads.count).toBe(0);
    } finally {
      server.close();
    }
  });
});
