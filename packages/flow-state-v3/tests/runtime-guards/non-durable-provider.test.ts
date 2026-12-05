import { describe, expect, it } from "vite-plus/test";
import { Evidence } from "../../src/host/internals.ts";
import { checkout, mainCart, mainShopper } from "../../fixtures/shop/app.ts";
import { Pay } from "../../fixtures/services/shop/machines/pay.ts";
import { Cart, CartMachine } from "../../fixtures/shop/machines/cart.ts";
import { Shopper } from "../../fixtures/shop/machines/shopper.ts";
import {
  SessionShopper,
  sessionCart,
  sessionShopper,
  sessionStory,
} from "../../fixtures/shop/stories/guards.ts";
import { storeStory } from "../../fixtures/shop/stories/usual.ts";
import { Fake, type StoryRun } from "../../src/host/testing/index.ts";
import { actorRef } from "../../src/index.ts";
import { endedIn, heard, reports, reportsWithReasons } from "../restore/opens.ts";

// A saved cart bound to a shopper that is not saved (Host R22, I40). Expected results: while the
// cart is in the World no capture writes: the store keeps its last complete capture (here, none),
// the add needing its acknowledgement declines NotSent and is never sent, and one
// NonDurableContextProvider names the path (the cart, `context`, `shopper`) and the provider
// (`Shop/Shopper/main`) across every refused capture. The shop as shipped, whose shopper is saved,
// writes the cart and reports nothing.

const CART = 'actor/Shop/Cart/{"owner":"main"}';
const CART_WORK = 'work/Shop/Cart/{"owner":"main"}';
const CHECKOUT = "actor/Checkout/Pay/checkout-1";
const VISA = Pay.E.PayRequested({ paymentMethodId: "visa" });

// The checkout, saved and reading no shopper, pays while the cart blocks every capture, and again
// once the cart is disposed. A paid checkout ignores another pay, so the second pay is heard only
// because the first was declined unsent.
const checkoutBlocked = sessionStory("shop/session-shopper-checkout")
  .ensure(sessionCart)
  .ensure(checkout)
  .send(sessionShopper, SessionShopper.E.SignIn({ name: "ada" }))
  .advance("1 second")
  .send(checkout, Pay.E.Start({ cartId: "c1", intentId: "pi1" }))
  .advance("2 seconds")
  .send(checkout, VISA)
  .checkpoint("blocked")
  .dispose(sessionCart)
  .send(checkout, VISA)
  .checkpoint("freed");

const sends = (run: StoryRun<string>, operation: string) =>
  run.evidence.filter((e) => Evidence.$is("Sent")(e) && e.operation === operation).length;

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

  it("Host R22, I40: the whole capture is refused: the checkout, which reads no shopper, is not written, and its payment declines NotSent StorageFailure unsent", async () => {
    const run = await checkoutBlocked.run();

    expect(run.checkpoints.blocked.records.stored.has(CHECKOUT)).toBe(false);
    expect(run.checkpoints.blocked.records.stored.size).toBe(0);
    expect(heard(run, 1, "pay")[0]).toBe("PayNotSent");
    expect(endedIn(run, 1).filter((e) => e.startsWith("notSent StorageFailure "))).toHaveLength(1);
    expect(run.checkpoints.blocked.read(checkout)?.memory.notice).toBe(
      "Your payment wasn't sent. You haven't been charged.",
    );
  });

  it("Host R22, I40: once the cart is disposed the next capture writes the checkout, and its payment is sent once", async () => {
    const run = await checkoutBlocked.run();

    expect(run.checkpoints.freed.records.stored.has(CHECKOUT)).toBe(true);
    expect(run.checkpoints.freed.records.stored.has(CART)).toBe(false);
    expect(sends(run, "pay")).toBe(1);
    expect(heard(run, 1, "pay")).toEqual(["PayNotSent", "Confirmed"]);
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

  it("Host R22, I40: while another cart still blocks, disposing a restored cart writes its removal and nothing else", async () => {
    const shipped = await storeStory("shop/saved-cart")
      .ensure(mainCart)
      .send(mainShopper, Shopper.E.SignIn({ name: "ada" }))
      .send(mainCart, Cart.E.Add({ lineId: "l1", variantId: "v1" }))
      .checkpoint("saved")
      .run();

    const stored = shipped.checkpoints.saved.records.stored;
    const otherCart = actorRef(CartMachine, { owner: "other" });

    const run = await sessionStory("shop/session-shopper-removal")
      .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
      .reload({ reattach: false })
      .ensure(sessionCart)
      .ensure(otherCart)
      .send(otherCart, Cart.E.Add({ lineId: "l2", variantId: "v2" }))
      .dispose(sessionCart)
      .checkpoint("removed")
      .run();

    const after = run.checkpoints.removed.records.stored;

    expect(stored.has(CART)).toBe(true);
    expect(after.has(CART)).toBe(false);
    expect([...after.keys()].filter((key) => key.includes("other"))).toEqual([]);
  });
});
