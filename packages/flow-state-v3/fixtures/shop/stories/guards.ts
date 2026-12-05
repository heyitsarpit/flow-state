import { Layer, Schema } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Fake, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../../../src/index.ts";
import { CartLive } from "../adapters/carts.ts";
import { PayMachine } from "../../services/shop/machines/pay.ts";
import { ShopLive } from "../../services/shop/adapters/shop.ts";
import { ShopFake } from "../../services/shop/server/layer.ts";
import { CartMachine } from "../machines/cart.ts";
import { CartFake } from "../server/layer.ts";

/**
 * The shopper of a build that thought the name need not be saved: as the shop's, declared with
 * `persist: false`, so a saved cart bound to it would read a name the next load no longer has.
 */
export const SessionShopper = definition({
  id: "Shop/Shopper",
  persist: false,
  states: ["GUEST", "SIGNED_IN"],
  events: { SignIn: { name: Schema.String }, SignOut: {} },
  memory: { name: Flow.initial(Schema.String, "") },
});

/**
 * The session shopper: signing in names them; signing out makes them a guest again.
 */
export const SessionShopperMachine = machine(SessionShopper, ({ S }) => ({
  default: S.GUEST,
  states: {
    GUEST: {
      on: { SignIn: { target: S.SIGNED_IN, updateMemory: ({ event }) => ({ name: event.name }) } },
    },
    SIGNED_IN: { on: { SignOut: { target: S.GUEST, updateMemory: () => ({ name: "" }) } } },
  },
}));

/**
 * The session shopper of this device.
 */
export const sessionShopper = actorRef(SessionShopperMachine, "main");

/**
 * The saved cart, bound to the shopper that is not saved.
 */
export const sessionCart = actorRef(CartMachine, { owner: "main" });

/**
 * The shop whose shopper is not saved, around the shop's saved cart and its saved checkout, which
 * reads no shopper.
 */
export const sessionStore = app({
  id: "shop",
  machines: {
    pay: PayMachine,
    shopper: SessionShopperMachine,
    cart: { machine: CartMachine, context: { shopper: sessionShopper } },
  },
});

/**
 * The session shop's real setup: the cart service over HTTP, persisted, each capture written at
 * once.
 */
export const sessionStoreSetup = runtimeSetup({
  app: sessionStore,
  services: Layer.mergeAll(
    ShopLive("https://shop.example"),
    CartLive("https://cart.example"),
    layerIndexedDb(),
  ),
  scope: "shop",
  persistence: { captureMs: 0 },
});

/**
 * The session shop over its port fakes, with no steps yet.
 */
export const sessionStory = (id: string) =>
  Story.app(sessionStoreSetup, { id, fixtures: [ShopFake, CartFake], runRules });

/**
 * The cart of a release that names carts by owner and currency: a cart saved under its owner alone
 * is another identity, whose name no longer reads.
 */
export const CurrencyCart = definition({
  id: "Shop/Cart",
  persist: true,
  states: ["OPEN"],
  events: { Add: { lineId: Schema.String, variantId: Schema.String } },
  memory: {
    owner: Flow.input(Schema.String),
    currency: Flow.input(Schema.String),
    lines: Flow.initial(
      Schema.Record(
        Schema.String,
        Schema.Struct({ variantId: Schema.String, quantity: Schema.Number }),
      ),
      {},
    ),
  },
});

/**
 * The currency cart: an add puts the line in at once.
 */
export const CurrencyCartMachine = machine(CurrencyCart, ({ S }) => ({
  default: S.OPEN,
  on: {
    Add: {
      updateMemory: ({ event, memory }) => ({
        lines: { ...memory.lines, [event.lineId]: { variantId: event.variantId, quantity: 1 } },
      }),
    },
  },
}));

/**
 * The main shopper's cart in euros, in the currency release.
 */
export const euroCart = actorRef(CurrencyCartMachine, { owner: "main", currency: "EUR" });

/**
 * The currency release's real setup: nothing called, persisted, each capture written at once.
 */
export const currencySetup = runtimeSetup({
  app: app({ id: "shop", machines: { cart: CurrencyCartMachine } }),
  services: layerIndexedDb(),
  scope: "shop",
  persistence: { captureMs: 0 },
});

/**
 * The currency release over the store a release left, as a Story with no steps yet.
 */
export const currencyOver = (id: string, stored: ReadonlyMap<string, string>) =>
  Story.app(currencySetup, { id, fixtures: [], runRules })
    .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
    .reload({ reattach: false });
