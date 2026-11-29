import * as React from "react";
import { act } from "react";
import { describe, expect, it } from "vite-plus/test";
import { PlanBadge } from "../../../fixtures/session/billing-view.tsx";
import { miniCart } from "../../../fixtures/shop/app.ts";
import {
  CartButton,
  CartPeek,
  PricesAsOf,
  StoreHeader,
} from "../../../fixtures/shop/header-view.tsx";
import { inspect } from "../../../src/host/inspect.ts";
import { holdAdmission } from "../../../src/host/internals.ts";
import { Hydrate } from "../../../src/react/index.ts";
import { entriesOf } from "../../lazy/entries.ts";
import { renderInDom } from "../../react/dom.ts";
import { provided } from "../../react/harness.ts";
import { OrgName, WorkspaceShell } from "../../../fixtures/session/workspace-page.tsx";
import {
  billingPage,
  closedHeader,
  emptyHeader,
  headerClient,
  orgHeader,
  orgNamed,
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
    // Within the free grace: the client's cart is live, and its read has landed.
    await client.adjust("10 millis");

    const view = await hydrateInDom(html, tree(client.runtime));

    try {
      expect(view.recovered).toEqual([]);
      expect(view.kept()).toBe(true);
      await view.settle();
      expect(attr(view.container, "data-cart")).toBe("SHOWN");
      expect(attr(view.container, "data-lines")).toBe("2");
    } finally {
      await view.unmount();
      await client.close();
      await server.close();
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
    // Within the free grace: the client's cart is live, and its read has landed.
    await client.adjust("10 millis");

    const view = await hydrateInDom(html, tree(client.runtime));

    try {
      expect(view.recovered).toEqual([]);
      expect(view.kept()).toBe(true);
      await view.settle();
      expect(attr(view.container, "data-peek")).toBe("held");
    } finally {
      await view.unmount();
      await client.close();
      await server.close();
    }
  });

  it("Hydration R16: the header's prices show the capture time on both sides, though the client's clock is a minute on; then the client's time", async () => {
    const payload = await emptyHeader();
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
      await view.settle();
      expect(attr(view.container, "data-as-of")).toBe("60000");
    } finally {
      await view.unmount();
      await client.close();
      await server.close();
    }
  });
});

describe("useNow with no payload above it is none until hydrated (Hydration R16; React O4)", () => {
  it("Hydration R16 (Story of the wrong ending): with no boundary, prices show their placeholder on the server and while hydrating, never the epoch or either clock, then the client's time", async () => {
    const server = headerClient({});
    await server.adjust("5 minutes");

    const tree = (runtime: typeof server.runtime) =>
      provided(runtime, React.createElement(PricesAsOf));

    const html = serverHtml(tree(server.runtime));

    expect(html).toContain('data-as-of="none"');

    const client = headerClient({});
    await client.ready();
    await client.adjust("1 minute");

    const view = await hydrateInDom(html, tree(client.runtime));

    try {
      expect(view.recovered).toEqual([]);
      expect(view.kept()).toBe(true);
      await view.settle();
      expect(attr(view.container, "data-as-of")).toBe("60000");
    } finally {
      await view.unmount();
      await client.close();
      await server.close();
    }
  });
});

describe("nested boundaries read the nearest payload (Hydration R15, R16)", () => {
  it("Hydration R16: the layout's org name and the page's own match on both sides, nearest boundary first; the page's boundary applies first, so its copy wins after", async () => {
    const outer = await orgNamed("Acme Layout");
    const inner = await orgNamed("Acme Page");
    const server = shellClient();

    const tree = (runtime: typeof server.runtime) =>
      provided(
        runtime,
        React.createElement(
          Hydrate,
          { payload: outer },
          React.createElement(OrgName),
          React.createElement(
            "section",
            null,
            React.createElement(Hydrate, { payload: inner }, React.createElement(OrgName)),
          ),
        ),
      );

    const html = serverHtml(tree(server.runtime));
    const names = (text: string) => [...text.matchAll(/data-org="([^"]*)"/gu)].map((m) => m[1]);

    expect(names(html)).toEqual(["Acme Layout", "Acme Page"]);

    const client = shellClient();
    await client.ready();

    const view = await hydrateInDom(html, tree(client.runtime));

    try {
      expect(view.recovered).toEqual([]);
      expect(view.kept()).toBe(true);
      await view.settle();
      expect(names(view.container.innerHTML)).toEqual(["Acme Page", "Acme Page"]);
    } finally {
      await view.unmount();
      await client.close();
      await server.close();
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
      await server.close();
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
      // Within the free grace: the render Runtime's own cart is live.
      await server.adjust("10 millis");

      expect(render(closed)).toContain('data-cart="CLOSED"');
      expect(inspect(server.runtime).actors.map((a) => a.snapshot.state)).toEqual(["SHOWN"]);
    } finally {
      await server.close();
    }
  });
});

describe("a server with no page renders the shell's segments (Hydration R16; ServerRendering O7)", () => {
  it("Hydration R16: the workspace shell renders where there is no window, without throwing: the layout's org name and the page's plan and notice, each from its own payload", async () => {
    const layout = await orgHeader();
    const page = await billingPage();
    const server = shellClient();

    try {
      expect("window" in globalThis).toBe(false);

      const html = serverHtml(
        provided(server.runtime, React.createElement(WorkspaceShell, { layout, page })),
      );

      expect(html).toContain('<h1 data-org="Acme Server">Acme Server</h1>');
      expect(html).toContain('data-plan="free" data-notice="NoPersistence"');
      expect(server.loads.count).toBe(0);
    } finally {
      await server.close();
    }
  });
});

describe("a hook re-reads once its payload applies (Hydration R16)", () => {
  it("Hydration R16 (Story of the wrong ending): applied after the cart button subscribed, the header's payload gives way to the client's open cart, though the cart did not change", async () => {
    const payload = await closedHeader();
    const client = headerClient(LINES);
    await client.ready();
    client.runtime.ensureActor(miniCart);
    await client.adjust("10 millis");

    // React 19 runs the boundary's layout effect before the button subscribes, so the apply is
    // never late here; holding admission while the page commits makes it land after, as React 18
    // can order it.
    const admit = holdAdmission(client.runtime);

    const view = await renderInDom(
      provided(
        client.runtime,
        React.createElement(StoreHeader, { payload }, React.createElement(CartButton)),
      ),
    );

    try {
      expect(attr(view.container, "data-cart")).toBe("CLOSED");

      await act(async () => {
        admit();
      });

      expect(attr(view.container, "data-cart")).toBe("SHOWN");
    } finally {
      await view.unmount();
      await client.close();
    }
  });
});
