import { Option } from "effect";
import * as React from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { PlanBadge } from "../../../fixtures/session/billing-view.tsx";
import { CartButton, StoreHeader } from "../../../fixtures/shop/pending/header-view.tsx";
import { inspect } from "../../../src/host/inspect.ts";
import { Hydrate } from "../../../src/react/index.ts";
import { entriesOf } from "../../lazy/entries.ts";
import { renderInDom } from "../../react/dom.ts";
import { Caught, codeOf, provided } from "../../react/harness.ts";
import { billingPage, closedHeader, headerClient, shellClient } from "./apps.ts";

// The boundary itself (Hydration R15; ServerRendering O4): it needs a provider, applies at its
// commit before any child attaches, applies nothing from a render React discards, and starts the
// loads of its own lazy entries.

const cartOf = (container: HTMLElement) =>
  container.querySelector("[data-cart]")?.getAttribute("data-cart");

// A sibling that fails its render while `fails`, so React discards the whole try.
function Sibling({ fails }: { readonly fails: boolean }) {
  if (fails) throw new Error("a sibling fails its render");

  return null;
}

describe("the boundary needs its provider (Hydration R15; ServerRendering O4)", () => {
  it("Hydration R15: a Hydrate outside any FlowProvider throws HydrateOutsideProvider in render", async () => {
    const payload = await closedHeader();

    expect(() =>
      renderToString(React.createElement(Hydrate, { payload }, React.createElement("p"))),
    ).toThrow(/HydrateOutsideProvider/);
  });
});

describe("the boundary applies at its commit, before its children attach (Hydration R15)", () => {
  it("Hydration R15 (Story of the wrong ending): a cart button in the same commit as the header shows the server's closed cart, not a fresh open one", async () => {
    const payload = await closedHeader();
    const client = headerClient({});
    await client.ready();

    const view = await renderInDom(
      provided(
        client.runtime,
        React.createElement(StoreHeader, { payload }, React.createElement(CartButton)),
      ),
    );

    try {
      expect(cartOf(view.container)).toBe("CLOSED");
      expect(inspect(client.runtime).actors.map((a) => a.snapshot.state)).toEqual(["CLOSED"]);
    } finally {
      await view.unmount();
      await client.close();
    }
  });

  it("Hydration R15, I8: a render React discards applies nothing; the same header rendered again applies", async () => {
    const payload = await closedHeader();
    const client = headerClient({});
    await client.ready();
    const caught: Array<string> = [];

    const header = (failing: boolean) =>
      provided(
        client.runtime,
        React.createElement(
          Caught,
          { key: failing ? "failing" : "fixed", onError: (e) => void caught.push(codeOf(e).code) },
          React.createElement(StoreHeader, { payload }, React.createElement(CartButton)),
          React.createElement(Sibling, { fails: failing }),
        ),
      );

    const view = await renderInDom(header(true));

    try {
      expect(caught).toEqual(["not a FlowError"]);
      expect(inspect(client.runtime).actors).toEqual([]);

      await view.rerender(header(false));

      expect(cartOf(view.container)).toBe("CLOSED");
    } finally {
      await view.unmount();
      await client.close();
    }
  });
});

describe("a boundary committed after ready starts its own lazy loads (Hydration R11, R15)", () => {
  it("Hydration R11: the billing page's boundary loads billing's code once, adopts nothing, and the badge shows the server's notice", async () => {
    const payload = await billingPage();
    const client = shellClient();
    await client.ready();

    const view = await renderInDom(
      provided(
        client.runtime,
        React.createElement(Hydrate, { payload }, React.createElement(PlanBadge)),
      ),
    );

    try {
      await client.adjust("1 second");

      expect(client.loads.count).toBe(1);
      expect(entriesOf(inspect(client.runtime))["Workspace/Billing"]).toBe("Inactive");
      expect(
        Option.fromNullishOr(
          view.container.querySelector("[data-plan]")?.getAttribute("data-notice"),
        ),
      ).toEqual(Option.some("NoPersistence"));
    } finally {
      await view.unmount();
      await client.close();
    }
  });
});
