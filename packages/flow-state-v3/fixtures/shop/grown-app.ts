import { Layer } from "effect";
import { layerIndexedDb } from "../../src/host/persistence.ts";
import { actorRef, app, runtimeSetup } from "../../src/index.ts";
import { ShopLive } from "../services/shop/adapters/shop.ts";
import { PayMachine } from "../services/shop/machines/pay.ts";
import { CartLive } from "./adapters/carts.ts";
import { checkout, mainShopper } from "./app.ts";
import { CartMachine } from "./machines/cart.ts";
import { CartBadgeMachine } from "./machines/cart-badge.ts";
import { ShopperMachine } from "./machines/shopper.ts";
import { CheckoutFlowMachine } from "./machines/checkout-flow.ts";

/**
 * The main shopper's cart, with its lines.
 */
export const lined = actorRef(CartMachine, { owner: "main" });

/**
 * The main cart's checkout flow, with its address form and the bank's check.
 */
export const flow = actorRef(CheckoutFlowMachine, { cartId: "main" });

/**
 * The shop grown with the checkout's fragments: the checkout's Pay, the shopper, their cart, its
 * badge and the cart's checkout flow, under the shop's app id.
 */
export const storeChecked = app({
  id: "shop",
  machines: {
    pay: PayMachine,
    shopper: ShopperMachine,
    cart: { machine: CartMachine, context: { shopper: mainShopper } },
    badge: { machine: CartBadgeMachine, context: { cart: lined } },
    checkout: {
      machine: CheckoutFlowMachine,
      context: { count: lined, busy: lined, shopper: mainShopper, payment: checkout },
    },
  },
});

/**
 * The grown shop's real setup: the payments and cart services over HTTP, persisted, each capture
 * written at once.
 */
export const storeCheckedSetup = runtimeSetup({
  app: storeChecked,
  services: Layer.mergeAll(
    ShopLive("https://shop.example"),
    CartLive("https://cart.example"),
    layerIndexedDb(),
  ),
  scope: "shop",
  persistence: { captureMs: 0 },
});
