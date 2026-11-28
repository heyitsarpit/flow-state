import { describe, expect, it } from "vite-plus/test";
import { mainCart, mainShopper } from "../../../fixtures/shop/app.ts";
import { Cart } from "../../../fixtures/shop/machines/cart.ts";
import { Shopper } from "../../../fixtures/shop/machines/shopper.ts";
import {
  SessionShopper,
  sessionCart,
  sessionShopper,
  sessionStory,
} from "../../../fixtures/shop/pending/guards.ts";
import { storeStory } from "../../../fixtures/shop/stories/usual.ts";
import type { StoryRun } from "../../../src/host/testing/index.ts";
import { heard, reports, reportsWithReasons } from "../../restore/opens.ts";

// A saved cart bound to a shopper that is not saved (Host R22, I40). Expected results: while the
// cart is in the World no capture writes: the store keeps its last complete capture (here, none),
// the add needing its acknowledgement declines NotSent and is never sent, and one
// NonDurableContextProvider names the path (the cart, `context`, `shopper`) and the provider
// (`Shop/Shopper/main`) across every refused capture. The shop as shipped, whose shopper is saved,
// writes the cart and reports nothing.

const CART = 'actor/Shop/Cart/{"owner":"main"}';
const CART_WORK = 'work/Shop/Cart/{"owner":"main"}';

const sends = (run: StoryRun<string>, operation: string) =>
  run.evidence.filter((e) => e._tag === "Sent" && e.operation === operation).length;

const unsaved = sessionStory("shop/session-shopper")
  .ensure(sessionCart)
  .send(sessionShopper, SessionShopper.E.SignIn({ name: "ada" }))
  .send(sessionCart, Cart.E.Add({ lineId: "l1", variantId: "v1" }))
  .send(sessionCart, Cart.E.SetQuantity({ lineId: "l9", quantity: 2 }))
  .send(sessionShopper, SessionShopper.E.SignOut())
  .checkpoint("after turns")
  .reload()
  .ensure(sessionCart)
  .checkpoint("reloaded");

describe("a saved cart bound to a shopper that is not saved (Host R22, I40)", () => {
  it("Host R22, I40: no capture writes the cart or anything else while it is bound to the unsaved shopper", async () => {
    const run = await unsaved.run();
    const stored = run.checkpoints["after turns"].records.stored;

    expect([stored.has(CART), stored.has(CART_WORK), stored.size]).toEqual([false, false, 0]);
  });

  it("Host R22: the add, whose Attempt could not be saved, declines NotSent and is never sent", async () => {
    const run = await unsaved.run();

    expect(heard(run, 1, "add")).toEqual(["AddNotSent"]);
    expect(sends(run, "add")).toBe(0);
  });

  it("Host R22, I40: one NonDurableContextProvider across every refused capture names the cart's shopper slot and the unsaved shopper", async () => {
    const run = await unsaved.run();

    const told = reportsWithReasons(run, 1).filter(
      (r) => String(r.code) === "NonDurableContextProvider",
    );

    expect(told).toHaveLength(1);
    expect(told[0]?.reason).toContain(`Shop/Cart/{"owner":"main"}`);
    expect(told[0]?.reason).toContain("shopper");
    expect(told[0]?.reason).toContain("Shop/Shopper/main");
  });

  it("Host R22: after the reload the cart starts fresh: it holds no line the refused captures saw", async () => {
    const run = await unsaved.run();

    expect(run.checkpoints.reloaded.read(sessionCart)?.memory.lines).toEqual({});
  });

  it("Host R22 (must not): the shop as shipped, whose shopper is saved, writes the cart, sends the add and reports nothing", async () => {
    const run = await storeStory("shop/saved-shopper")
      .ensure(mainCart)
      .send(mainShopper, Shopper.E.SignIn({ name: "ada" }))
      .send(mainCart, Cart.E.Add({ lineId: "l1", variantId: "v1" }))
      .checkpoint("after turns")
      .run();

    expect(run.checkpoints["after turns"].records.stored.has(CART)).toBe(true);
    expect(sends(run, "add")).toBe(1);
    expect(reports(run, 1).filter((r) => r.startsWith("NonDurableContextProvider"))).toEqual([]);
  });
});
