import { Option, Schema } from "effect";
import * as React from "react";
import { describe, expect, it } from "vite-plus/test";
import { runRules } from "../../../fixtures/rules.ts";
import { mainCart, miniCart, storeSetup } from "../../../fixtures/shop/app.ts";
import { Cart } from "../../../fixtures/shop/machines/cart.ts";
import { MiniCart } from "../../../fixtures/shop/machines/mini-cart.ts";
import { StoreHeader } from "../../../fixtures/shop/header-view.tsx";
import { acme } from "../../../fixtures/session/app.ts";
import { Org } from "../../../fixtures/session/machines/org.ts";
import { OrgName } from "../../../fixtures/session/workspace-page.tsx";
import { Carts } from "../../../fixtures/shop/server/carts.ts";
import { CartFake } from "../../../fixtures/shop/server/layer.ts";
import { blankCheckout } from "../../../fixtures/shop/stories/hydration.ts";
import { ShopFake } from "../../../fixtures/services/shop/server/layer.ts";
import { inspect, type RuntimeCut } from "../../../src/host/inspect.ts";
import { Evidence, onEvidence } from "../../../src/host/internals.ts";
import { layerMemory } from "../../../src/host/persistence.ts";
import { Story } from "../../../src/host/testing/index.ts";
import { Hydrate } from "../../../src/react/index.ts";
import { renderInDom } from "../../react/dom.ts";
import { click, the } from "../../react/events.ts";
import { provided } from "../../react/harness.ts";
import { headerAddInFlight, orgHeader, savedShellClient, stalledHeaderClient } from "./apps.ts";

// An org name that appears only once the reader asks for it.
function LaterOrg() {
  const [shown, setShown] = React.useState(false);

  return shown
    ? React.createElement(OrgName)
    : React.createElement("button", {
        type: "button",
        "data-show-org": "",
        onClick: () => setShown(true),
      });
}

// What a payload did not insert is never held (Hydration R17): an actor whose live incarnation or
// saved record won keeps only the uses it had, under a Story's hydrate and under `<Hydrate>`, and
// the cut lists it as not inserted (R18). The mini cart saves nothing, so the saved winner under
// `<Hydrate>` is the workspace's org.

const usesOf = (cut: RuntimeCut, prefix: string) =>
  cut.actors.filter((a) => String(a.actor).startsWith(prefix)).map((a) => a.uses);

const Inserted = Schema.Struct({
  payloads: Schema.Array(Schema.Struct({ inserted: Schema.Array(Schema.String) })),
});

// What the cut says each applied payload inserted; its member lands with the build.
const insertedOf = (cut: RuntimeCut) =>
  Option.map(
    Schema.decodeUnknownOption(Inserted)(
      Object.entries(cut).find(([member]) => member === "hydration")?.[1],
    ),
    (p) => p.payloads.map((payload) => payload.inserted),
  );

// The page reloads with the shopper's add on the wire, so the cart is owed an ending and woken at
// boot from its saved record; the server's blank checkout leads the reopened page.
const savedCartWins = Story.app(storeSetup, {
  id: "shop/saved-cart-not-held",
  fixtures: [ShopFake, CartFake],
  runRules,
})
  .ensure(mainCart)
  .world(Carts.addLine.hold({ at: "response" }))
  .send(mainCart, Cart.E.Add({ lineId: "l1", variantId: "v1" }))
  .reload({ reattach: false })
  .hydrate(blankCheckout, "checkout")
  .checkpoint("booted");

describe("a saved winner is not held (Hydration R17)", () => {
  it("Hydration R17 (Story of the wrong ending): the cart woken from its saved record is not held, and the checkout the payload inserted is held by a hydrate use, not a Story use", async () => {
    const run = await savedCartWins.run();
    const cut = run.checkpoints.booted.inspection;

    expect(usesOf(cut, "Shop/Cart/").flat()).not.toContain("hydrate");
    expect(usesOf(cut, "Shop/Cart/").flat()).not.toContain("story");
    expect(usesOf(cut, "Shop/CheckoutFlow/")).toEqual([["hydrate"]]);
  });

  it("Hydration R17: under Hydrate, the org a second page loads from its saved record is not held, and opens as saved", async () => {
    const store = layerMemory();
    const first = savedShellClient(store);
    await first.ready();
    first.runtime.ensureActor(acme).send(Org.E.Rename({ name: "Acme Saved" }));
    await first.adjust("1 second");
    await first.close();

    const payload = await orgHeader();
    const second = savedShellClient(store);

    const view = await renderInDom(
      provided(
        second.runtime,
        React.createElement(Hydrate, { payload }, React.createElement(LaterOrg)),
      ),
    );

    try {
      await second.ready();
      await second.adjust("1 second");

      expect(usesOf(inspect(second.runtime), "Workspace/Org/").flat()).not.toContain("hydrate");
      expect(insertedOf(inspect(second.runtime))).toEqual(Option.some([[]]));

      await click(the(view.container, "[data-show-org]"));

      expect(view.container.querySelector("[data-org]")?.getAttribute("data-org")).toBe(
        "Acme Saved",
      );
    } finally {
      await view.unmount();
      await second.close();
    }
  });
});

describe("a live winner is not held: the page rendered with an add in flight (Hydration R17; ServerRendering O3)", () => {
  it("Hydration R17 (Story of the wrong ending): the client's open cart, kept by its own add on the wire, gains no use; the server's add is reported in flight, never sent; nothing is inserted", async () => {
    const payload = await headerAddInFlight();
    const client = stalledHeaderClient();
    await client.ready();
    const seen: Array<Evidence> = [];
    onEvidence(client.runtime, (e) => seen.push(e));
    client.runtime.ensureActor(miniCart).send(MiniCart.E.Add({ lineId: "l1", variantId: "v-red" }));
    await client.adjust("1 second");

    const view = await renderInDom(
      provided(client.runtime, React.createElement(StoreHeader, { payload }, null)),
    );

    try {
      await client.adjust("1 second");
      const cut = inspect(client.runtime);

      expect(usesOf(cut, "Shop/MiniCart/")).toEqual([[]]);
      expect(cut.actors.map((a) => a.snapshot.state)).toEqual(["SHOWN"]);
      expect(cut.lanes).toHaveLength(1);
      expect(insertedOf(cut)).toEqual(Option.some([[]]));
      expect(
        seen.filter((e) => Evidence.$is("Reported")(e) && e.code === "DehydrateCommitInFlight"),
      ).toHaveLength(1);
    } finally {
      await view.unmount();
      client.answer();
      await client.close();
    }
  });
});
