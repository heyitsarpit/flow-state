import { Fake, Story, Tab } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { mainCart, mainFlow, mainShopper, storeSetup } from "../app.ts";
import { Cart } from "../machines/cart.ts";
import { CheckoutFlow } from "../machines/checkout-flow.ts";
import { CartFake } from "../server/layer.ts";
import { ShopFake } from "../../services/shop/server/layer.ts";

const second = Tab("second");

/**
 * The shop over its port fakes in two tabs, with no steps yet.
 */
export const tabbedStory = (id: string) =>
  Story.app(storeSetup, { id, fixtures: [ShopFake, CartFake], runRules });

/**
 * On PAY the shopper clicks Back twice while the store is slow, then closes the tab and opens the
 * shop in a new one. The first Back's batch is held; the hide at the close issues the second
 * behind it; both take the death's fate. The reopened flow is at PAY under `abort` and at the
 * method under `land`, never at the slot.
 */
const backTwiceThenClose = (inflight: "abort" | "land") =>
  tabbedStory(`shop/back-twice-close-${inflight}`)
    .ensure(mainShopper)
    .ensure(mainCart)
    .ensure(mainFlow)
    .send(mainCart, Cart.E.Add({ lineId: "l1", variantId: "v1" }))
    .send(mainFlow, CheckoutFlow.E.Begin())
    .send(mainFlow, CheckoutFlow.E.AddressEntered({ line1: "12 Canal St" }))
    .send(mainFlow, CheckoutFlow.E.MethodChosen({ method: "express" }))
    .send(mainFlow, CheckoutFlow.E.SlotChosen({ slot: "9-12" }))
    .checkpoint("pay")
    .world(Fake.storage.hold())
    .send(mainFlow, CheckoutFlow.E.Back())
    .send(mainFlow, CheckoutFlow.E.Back())
    .closeTab({ inflight })
    .openTab(second, (t) => t.ensure(mainFlow).checkpoint("reopened"));

/**
 * The shopper adds a line, opens the shop in a second tab to look around, goes back to the first
 * tab to add another line, then looks at the second tab again: it shows its own cart, which it
 * neither loaded nor saved, since another tab holds the shop.
 */
export const secondTabLooksAgain = tabbedStory("shop/second-tab-looks-again")
  .ensure(mainShopper)
  .ensure(mainCart)
  .send(mainCart, Cart.E.Add({ lineId: "l1", variantId: "v1" }))
  .openTab(second, (t) => t.ensure(mainCart).checkpoint("second opened"))
  .send(mainCart, Cart.E.Add({ lineId: "l2", variantId: "v2" }))
  .inTab(second, (t) => t.checkpoint("second again"))
  .checkpoint("first");

/**
 * Back twice then close, under `abort`: the reopened flow is at PAY.
 */
export const backTwiceCloseAbort = backTwiceThenClose("abort");

/**
 * Back twice then close, under `land`: the reopened flow is at the method.
 */
export const backTwiceCloseLand = backTwiceThenClose("land");

const third = Tab("third");

/**
 * The checkout open in three tabs: the first reaches the slot and closes; the other two, without
 * persistence, show nothing of it until the second reloads, owns the shop and finds the checkout
 * where the first left it; the third still saves nothing.
 */
export const threeTabsCheckout = tabbedStory("shop/three-tabs-checkout")
  .ensure(mainShopper)
  .ensure(mainCart)
  .ensure(mainFlow)
  .send(mainCart, Cart.E.Add({ lineId: "l1", variantId: "v1" }))
  .send(mainFlow, CheckoutFlow.E.Begin())
  .send(mainFlow, CheckoutFlow.E.AddressEntered({ line1: "12 Canal St" }))
  .openTab(second, (t) => t.ensure(mainFlow))
  .openTab(third, (t) => t.ensure(mainFlow))
  .closeTab()
  .reload(second)
  .inTab(second, (t) => t.ensure(mainFlow).checkpoint("second owns"))
  .inTab(third, (t) => t.send(mainFlow, CheckoutFlow.E.Back()).checkpoint("third still second"));

/**
 * The tab Stories, for the manifest.
 */
export const tabStories = {
  backTwiceCloseAbort,
  backTwiceCloseLand,
  secondTabLooksAgain,
  threeTabsCheckout,
};
