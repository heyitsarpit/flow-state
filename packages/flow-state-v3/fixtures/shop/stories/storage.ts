import { Fake } from "../../../src/host/testing/index.ts";
import { checkout } from "../app.ts";
import { Pay } from "../../services/shop/machines/pay.ts";
import { shopStory } from "./usual.ts";

/**
 * The store is full when the shopper pays: the payment's attempt cannot be saved, so nothing is
 * charged and the checkout asks for the card again. Space is freed, the shopper pays again, and
 * the card is charged once.
 */
export const quotaAtCheckout = shopStory("shop/quota-at-checkout")
  .ensure(checkout)
  .send(checkout, Pay.E.Start({ cartId: "c1", intentId: "pi1" }))
  .world(Fake.storage.refuse({ reason: "quota" }))
  .send(checkout, Pay.E.PayRequested({ paymentMethodId: "visa" }))
  .checkpoint("full")
  .advance("5 seconds")
  .send(checkout, Pay.E.PayRequested({ paymentMethodId: "visa" }))
  .checkpoint("paid again");
