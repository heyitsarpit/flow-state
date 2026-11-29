import * as React from "react";
import { describe, expect, it } from "vite-plus/test";
import { GuestBanner } from "../../../fixtures/session/pending/workspace-page.tsx";
import { LaterCart, StoreHeader } from "../../../fixtures/shop/pending/header-view.tsx";
import { inspect } from "../../../src/host/inspect.ts";
import { Hydrate } from "../../../src/react/index.ts";
import { renderInDom } from "../../react/dom.ts";
import { click, the } from "../../react/events.ts";
import { provided } from "../../react/harness.ts";
import { closedHeader, guestHeader, headerClient, shellClient } from "./apps.ts";

// The boundary holds each actor its payload inserted until its first consumer attaches or the
// boundary unmounts (Hydration R17; ServerRendering O5; Runtime O3): the free grace never ends a
// hydrated actor before anything shows it.

const cartOf = (container: HTMLElement) =>
  container.querySelector("[data-cart]")?.getAttribute("data-cart");

const laterHeader = (payload: Awaited<ReturnType<typeof closedHeader>>) =>
  React.createElement(StoreHeader, { payload }, React.createElement(LaterCart));

describe("the boundary holds what it inserted (Hydration R17; ServerRendering O5)", () => {
  it("Hydration R17 (Story of the wrong ending): the cart shown ten seconds after the header committed is still the server's closed cart", async () => {
    const payload = await closedHeader();
    const client = headerClient({});
    await client.ready();
    const view = await renderInDom(provided(client.runtime, laterHeader(payload)));

    try {
      await client.adjust("10 seconds");
      await click(the(view.container, "[data-show-cart]"));

      expect(cartOf(view.container)).toBe("CLOSED");
    } finally {
      await view.unmount();
      await client.close();
    }
  });

  it("Hydration R17: so is one committed before ready, held once the boot is over", async () => {
    const payload = await closedHeader();
    const client = headerClient({});
    const view = await renderInDom(provided(client.runtime, laterHeader(payload)));

    try {
      await client.ready();
      await client.adjust("10 seconds");
      await click(the(view.container, "[data-show-cart]"));

      expect(cartOf(view.container)).toBe("CLOSED");
    } finally {
      await view.unmount();
      await client.close();
    }
  });

  it("Hydration R17: in Strict Mode the remounted boundary holds again", async () => {
    const payload = await closedHeader();
    const client = headerClient({});
    await client.ready();
    const view = await renderInDom(provided(client.runtime, laterHeader(payload), true));

    try {
      await client.adjust("10 seconds");
      await click(the(view.container, "[data-show-cart]"));

      expect(cartOf(view.container)).toBe("CLOSED");
    } finally {
      await view.unmount();
      await client.close();
    }
  });

  it("Hydration R17, I10: a held cart shows its hydrate use; once the boundary unmounts with no consumer the cart ends in its grace", async () => {
    const payload = await closedHeader();
    const client = headerClient({});
    await client.ready();
    const view = await renderInDom(provided(client.runtime, laterHeader(payload)));

    try {
      await client.adjust("10 seconds");

      expect(inspect(client.runtime).actors.map((a) => a.uses)).toEqual([["hydrate"]]);

      await view.rerender(provided(client.runtime, React.createElement("p")));
      await client.adjust("10 seconds");

      expect(inspect(client.runtime).actors).toEqual([]);
    } finally {
      await view.unmount();
      await client.close();
    }
  });
});

describe("the first consumer takes the hold over (Hydration R17)", () => {
  it("Hydration R17 (Story of the wrong ending): the guest's banner keeps its session, wired as its ref says, after the boundary unmounts and the grace passes", async () => {
    const payload = await guestHeader();
    const client = shellClient();
    await client.ready();

    const page = (bounded: boolean) =>
      provided(
        client.runtime,
        React.createElement(
          "div",
          null,
          bounded ? React.createElement(Hydrate, { key: "boundary", payload }) : null,
          React.createElement(GuestBanner, { key: "banner" }),
        ),
      );

    const view = await renderInDom(page(true));

    try {
      await view.rerender(page(false));
      await client.adjust("10 seconds");

      expect(view.container.querySelector("[data-guest-org]")?.getAttribute("data-guest-org")).toBe(
        "Globex Server",
      );
      expect(
        inspect(client.runtime)
          .actors.filter((a) => String(a.actor).startsWith("Session/"))
          .map((a) => a.uses),
      ).toEqual([["component"]]);
    } finally {
      await view.unmount();
      await client.close();
    }
  });
});
