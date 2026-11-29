import { Layer } from "effect";
import { app, runtimeSetup } from "../../../src/index.ts";
import { CartLive, CartViewLive } from "../adapters/carts.ts";
import { store } from "../app.ts";
import { MiniCartMachine } from "../machines/mini-cart.ts";
import { ShopLive } from "../../services/shop/adapters/shop.ts";

/**
 * The header's app as the server renders it: the mini cart over the carts service, saving
 * nothing, its payloads stamped with the shop's scope.
 */
export const headerServerSetup = runtimeSetup({
  app: app({ id: "shop", machines: { miniCart: MiniCartMachine } }),
  services: CartViewLive("https://carts.example"),
  scope: "shop",
});

/**
 * The storefront as the server renders it: checkout, cart and shopper, saving nothing.
 */
export const storeServerSetup = runtimeSetup({
  app: store,
  services: Layer.merge(ShopLive("https://shop.example"), CartLive("https://cart.example")),
  scope: "shop",
});
