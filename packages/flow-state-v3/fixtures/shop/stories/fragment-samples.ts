import { samplesOf } from "../../../src/host/testing/index.ts";
import { mainShopper } from "../app.ts";
import { Shopper } from "../machines/shopper.ts";
import { Carts } from "../server/carts.ts";
import { flow, lined } from "../grown-app.ts";
import { Cart } from "../machines/cart.ts";
import { CheckoutFlow } from "../machines/checkout-flow.ts";
import { checkedStory } from "./fragments.ts";

/**
 * What a shopper and the bank do around a lined cart's checkout, for generated runs: lines added,
 * set to 0 and cleared, the address typed empty and entered, the shipping chosen, the bank's check
 * asked for, shown, opened for help, answered yes and no, and left by Back.
 */
export const checkoutFragmentSamples = samplesOf({
  id: "shop-fragments",
  story: checkedStory("shop-fragments/samples"),
  names: { setup: "storeCheckedSetup", fixtures: ["ShopFake", "CartFake"] },
  actors: { mainShopper, lined, flow },
  servers: { Carts },
  failures: [Carts.soldOut({ variantId: "v-l2" })],
  landedFailures: [],
  values: {},
  controls: [],
  steps: (story) =>
    story
      .send(mainShopper, Shopper.E.SignIn({ name: "Ada" }))
      .send(lined, Cart.E.Add({ lineId: "l1", variantId: "v-l1" }))
      .send(lined, Cart.E.Add({ lineId: "l2", variantId: "v-l2" }))
      .send(lined, Cart.E.SetQuantity({ lineId: "l1", quantity: 0 }))
      .send(lined, Cart.E.ClearCart())
      .send(flow, CheckoutFlow.E.Begin())
      .send(flow, CheckoutFlow.E.AddressTyped({ text: "" }))
      .send(flow, CheckoutFlow.E.AddressEntered({ line1: "12 Canal St" }))
      .send(flow, CheckoutFlow.E.MethodChosen({ method: "express" }))
      .send(flow, CheckoutFlow.E.SlotChosen({ slot: "9-12" }))
      .send(flow, CheckoutFlow.E.ChallengeRequired({ intentId: "" }))
      .send(flow, CheckoutFlow.E.BankShown())
      .send(flow, CheckoutFlow.E.BankHelp())
      .send(flow, CheckoutFlow.E.BankHelpClosed())
      .send(flow, CheckoutFlow.E.BankAnswered({ authId: "auth_1" }))
      .send(flow, CheckoutFlow.E.BankFailed({ code: "" }))
      .send(flow, CheckoutFlow.E.Back()),
});
