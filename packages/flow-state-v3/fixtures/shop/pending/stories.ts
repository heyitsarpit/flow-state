import { Story } from "../../../src/host/testing/index.ts";
import { ShopFake } from "../../services/shop/server/layer.ts";
import { mainCart, mainShopper } from "../app.ts";
import { Cart } from "../machines/cart.ts";
import { CartFake } from "../server/layer.ts";
import { flow, storeCheckedSetup } from "./app.ts";
import { CheckoutFlow } from "./checkout-flow.ts";

/**
 * The grown shop over its port fakes: every checkout fragments Story starts here.
 */
export const checkedStory = (id: string) =>
  Story.app(storeCheckedSetup, { id, fixtures: [ShopFake, CartFake] });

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
};
