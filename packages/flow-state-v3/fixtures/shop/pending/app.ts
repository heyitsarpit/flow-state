import { Layer } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { actorRef, app, runtimeSetup } from "../../../src/index.ts";
import { ShopLive } from "../../services/shop/adapters/shop.ts";
import { PayMachine } from "../../services/shop/machines/pay.ts";
import { CartLive } from "../adapters/carts.ts";
import { checkout, mainShopper } from "../app.ts";
import { lined } from "../grown-app.ts";
import { CartMachine } from "../machines/cart.ts";
import { CartBadgeMachine } from "../machines/cart-badge.ts";
import { ShopperMachine } from "../machines/shopper.ts";
import { CheckoutFlowMachine } from "./checkout-flow.ts";

/**
 * The main cart's checkout flow, whose address form asks it which lines its courier takes.
 */
export const couriered = actorRef(CheckoutFlowMachine, { cartId: "main" });

/**
 * The grown shop whose checkout says which address lines its courier takes.
 */
export const storeCouriered = app({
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
 * Its real setup: the payments and cart services over HTTP, persisted, each capture written at
 * once.
 */
export const storeCourieredSetup = runtimeSetup({
  app: storeCouriered,
  services: Layer.mergeAll(
    ShopLive("https://shop.example"),
    CartLive("https://cart.example"),
    layerIndexedDb(),
  ),
  scope: "shop",
  persistence: { captureMs: 0 },
});
