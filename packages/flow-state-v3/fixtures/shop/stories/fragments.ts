import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { ShopFake } from "../../services/shop/server/layer.ts";
import { Shop } from "../../services/shop/server/shop.ts";
import { mainShopper } from "../app.ts";
import { Shopper } from "../machines/shopper.ts";
import { CartFake } from "../server/layer.ts";
import { Carts } from "../server/carts.ts";
import { flow, lined as mainCart, storeCheckedSetup } from "../grown-app.ts";
import { Cart } from "../machines/cart.ts";
import { CheckoutFlow } from "../machines/checkout-flow.ts";
import { ThreeDSecure } from "../machines/three-d-secure.ts";

/**
 * The grown shop over its port fakes: every checkout fragments Story starts here.
 */
export const checkedStory = (id: string) =>
  Story.app(storeCheckedSetup, { id, fixtures: [ShopFake, CartFake], runRules });

/**
 * A cart with one line, at the checkout's address step.
 */
export const atAddress = (id: string) =>
  checkedStory(id)
    .ensure(mainShopper)
    .ensure(mainCart)
    .ensure(flow)
    .send(mainCart, Cart.E.Add({ lineId: "l1", variantId: "v1" }))
    .send(flow, CheckoutFlow.E.Begin());

/**
 * At the pay step, with the payment asking for the bank's check.
 */
export const atChallenge = (id: string) =>
  atAddress(id)
    .send(flow, CheckoutFlow.E.AddressEntered({ line1: "12 Canal St" }))
    .send(flow, CheckoutFlow.E.MethodChosen({ method: "express" }))
    .send(flow, CheckoutFlow.E.SlotChosen({ slot: "9-12" }))
    .send(flow, CheckoutFlow.E.ChallengeRequired({ intentId: "pi_1" }))
    .send(flow, CheckoutFlow.E.BankShown());

/**
 * The shopper types an address, goes back to browsing, and returns: the form starts from what was
 * typed; entering the address leaves the step and keeps the line.
 */
export const addressDraft = atAddress("shop/address-draft")
  .send(flow, CheckoutFlow.E.AddressTyped({ text: "12 Can" }))
  .send(flow, CheckoutFlow.E.AddressTyped({ text: "12 Canal St" }))
  .checkpoint("typing")
  .send(flow, CheckoutFlow.E.Back())
  .checkpoint("left")
  .send(flow, CheckoutFlow.E.Begin())
  .checkpoint("resumed")
  .send(flow, CheckoutFlow.E.AddressTyped({ text: "12 Canal Street, Flat 2" }))
  .send(flow, CheckoutFlow.E.AddressEntered({ line1: "12 Canal Street" }))
  .checkpoint("entered");

/**
 * The bank answers yes: the check passes by its exit, back to the pay step with the pass kept and
 * nothing noted.
 */
export const challengePassed = atChallenge("shop/challenge-passed")
  .checkpoint("open")
  .send(flow, CheckoutFlow.E.BankAnswered({ authId: "auth_1" }))
  .checkpoint("passed");

/**
 * The bank answers no: the check declines by its exit, back to the pay step with the bank's code
 * noted, and nothing noted as left open.
 */
export const challengeDeclined = atChallenge("shop/challenge-declined")
  .send(flow, CheckoutFlow.E.BankFailed({ code: "insufficient_funds" }))
  .checkpoint("declined");

/**
 * The shopper goes Back while the bank's page is open: the check is left by the host's own
 * transition, not by an exit, so the checkout notes it was left open, once.
 */
export const challengeBack = atChallenge("shop/challenge-back")
  .send(flow, CheckoutFlow.E.Back())
  .checkpoint("left");

/**
 * Five minutes with no answer: the check times out by its exit; nothing is noted as left open.
 */
export const challengeTimedOut = atChallenge("shop/challenge-timed-out")
  .advance("5 minutes")
  .checkpoint("timed out");

/**
 * The help page is open when the page reloads: the check comes back where it was, with nothing
 * noted, and closing help returns to the bank's page as it was.
 */
export const challengeReloaded = atChallenge("shop/challenge-reloaded")
  .send(flow, CheckoutFlow.E.BankHelp())
  .checkpoint("help")
  .reload()
  .checkpoint("reloaded")
  .send(flow, CheckoutFlow.E.BankHelpClosed())
  .checkpoint("closed help");

/**
 * The cart is emptied elsewhere while the check is open: the checkout returns to browsing, and
 * the check left open is noted.
 */
export const challengeCartEmptied = atChallenge("shop/challenge-cart-emptied")
  .send(mainCart, Cart.E.SetQuantity({ lineId: "l1", quantity: 0 }))
  .checkpoint("emptied");

/**
 * A cart with the given number of answered lines, its shopper signed in.
 */
export const linedCart = (id: string, n: number) =>
  Array.from({ length: n }, (_, k) => `l${String(k).padStart(3, "0")}`).reduce(
    (story, lineId) => story.send(mainCart, Cart.E.Add({ lineId, variantId: `v-${lineId}` })),
    checkedStory(id)
      .ensure(mainShopper)
      .send(mainShopper, Shopper.E.SignIn({ name: "Ada" }))
      .ensure(mainCart),
  );

/**
 * Clearing a cart of three lines: each line hands itself to the cart, which sets each quantity
 * to 0 in one turn; as the service answers, each line goes.
 */
export const clearCart = linedCart("shop/clear-cart", 3)
  .checkpoint("lined")
  .send(mainCart, Cart.E.ClearCart())
  .checkpoint("cleared");

/**
 * Two hundred lines, the most a cart places, plus one past it; the cart is cleared while the
 * service holds its first answer, so every line is asked at once and the answers come later.
 */
export const clearManyLines = linedCart("shop/load-clear-many-lines", 201)
  .checkpoint("full")
  .world(Carts.setQuantity.hold())
  .send(mainCart, Cart.E.ClearCart())
  .checkpoint("asked")
  .world(Carts.setQuantity.release())
  .checkpoint("answered");

/**
 * Shopper, cart and its lines across a reload with a line edit on the wire.
 */
export const linesReloaded = linedCart("shop/lines-reloaded", 2)
  .world(Carts.setQuantity.hold())
  .send(mainCart, Cart.E.SetQuantity({ lineId: "l001", quantity: 3 }))
  .checkpoint("editing")
  .reload()
  .checkpoint("reloaded");

/**
 * The tab closes while the card form's payment is on the wire and the bank takes it: closing the
 * tab abandons nothing, so the form's listed cancel does not fire, and on the next open the form
 * hears its payment's ending.
 */
export const paymentTabClosed = atAddress("shop/payment-tab-closed")
  .send(flow, CheckoutFlow.E.AddressEntered({ line1: "12 Canal St" }))
  .send(flow, CheckoutFlow.E.MethodChosen({ method: "express" }))
  .send(flow, CheckoutFlow.E.SlotChosen({ slot: "9-12" }))
  .world(Shop.confirm.hold())
  .send(flow, CheckoutFlow.E.PayByCard({ intentId: "pi-main", paymentMethodId: "visa" }))
  .checkpoint("paying")
  .reload({ inflight: "land" })
  .checkpoint("reopened");

/**
 * The Runtime is disposed while the card form's payment is on the wire: a disposal is the process
 * ending, so the cancel the card form lists is not applied and the payment is left to land.
 */
export const paymentRuntimeDisposed = atAddress("shop/payment-runtime-disposed")
  .send(flow, CheckoutFlow.E.AddressEntered({ line1: "12 Canal St" }))
  .send(flow, CheckoutFlow.E.MethodChosen({ method: "express" }))
  .send(flow, CheckoutFlow.E.SlotChosen({ slot: "9-12" }))
  .world(Shop.confirm.hold())
  .send(flow, CheckoutFlow.E.PayByCard({ intentId: "pi-main", paymentMethodId: "visa" }))
  .checkpoint("paying")
  .disposeRuntime()
  .checkpoint("disposed");

/**
 * Standalone 3D Secure subroutine Story exercising `ThreeDSecure` rules directly.
 */
export const threeDSecureAlone = Story.fragment(ThreeDSecure, {
  id: "shop/three-d-secure-rules",
  runRules,
})
  .enter({ intentId: "pi_1" })
  .send(ThreeDSecure.E.Help())
  .checkpoint("help")
  .send(ThreeDSecure.E.CloseHelp())
  .send(ThreeDSecure.E.Answered({ authId: "auth_1" }))
  .checkpoint("done");

/**
 * Checkout Story over the real `storeCheckedSetup` app exercising the 3D Secure check in place.
 */
export const checkoutWithRules = Story.app(storeCheckedSetup, {
  id: "shop/checkout-with-rules",
  fixtures: [ShopFake, CartFake],
  runRules,
})
  .ensure(mainShopper)
  .ensure(mainCart)
  .ensure(flow)
  .send(mainCart, Cart.E.Add({ lineId: "l1", variantId: "v1" }))
  .send(flow, CheckoutFlow.E.Begin())
  .send(flow, CheckoutFlow.E.AddressEntered({ line1: "12 Canal St" }))
  .send(flow, CheckoutFlow.E.MethodChosen({ method: "express" }))
  .send(flow, CheckoutFlow.E.SlotChosen({ slot: "9-12" }))
  .send(flow, CheckoutFlow.E.ChallengeRequired({ intentId: "pi_1" }))
  .send(flow, CheckoutFlow.E.BankHelp())
  .checkpoint("help-open")
  .send(flow, CheckoutFlow.E.BankAnswered({ authId: "auth_1" }))
  .checkpoint("passed");

/**
 * Every checkout fragments Story, by name.
 */
export const checkedStories = {
  addressDraft,
  challengePassed,
  challengeDeclined,
  challengeBack,
  challengeTimedOut,
  challengeReloaded,
  challengeCartEmptied,
  clearCart,
  clearManyLines,
  linesReloaded,
  paymentTabClosed,
  paymentRuntimeDisposed,
  checkoutWithRules,
};
