import { Effect, Schema } from "effect";
import { app, definition, Flow, machine, runtimeSetup } from "../../../src/index.ts";
import { Fake, Story, Tab } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { CartViewLive } from "../adapters/carts.ts";
import { mainCart, mainFlow, mainShopper, miniCart, miniCartSetup, storeSetup } from "../app.ts";
import { Cart } from "../machines/cart.ts";
import { Shopper } from "../machines/shopper.ts";
import { CheckoutFlow } from "../machines/checkout-flow.ts";
import { MiniCart } from "../machines/mini-cart.ts";
import { cart } from "../operations/reads.ts";
import { quickAdd } from "../operations/writes.ts";
import { Carts } from "../server/carts.ts";
import { Lines } from "../services.ts";
import { CartFake, CartViewFake } from "../server/layer.ts";
import { ShopFake } from "../../services/shop/server/layer.ts";
import {
  headerServerSetup,
  storeMiniCartServerSetup,
  storeMiniCartSetup,
  storeServerSetup,
} from "../servers.ts";

const second = Tab("second");

const header = (id: string) => Story.app(miniCartSetup, { id, fixtures: [CartViewFake], runRules });

/**
 * The server renders the header after the shopper's add of the red tee: the cart read again
 * holds the line.
 */
export const headerAfterAdd = Story.app(headerServerSetup, {
  id: "shop/server-header-after-add",
  fixtures: [CartViewFake],
  runRules,
})
  .ensure(miniCart)
  .send(miniCart, MiniCart.E.Add({ lineId: "l1", variantId: "v-red" }))
  .dehydrate("header", { within: "2 seconds" });

/**
 * The server renders the header of an empty cart.
 */
export const emptyHeader = Story.app(headerServerSetup, {
  id: "shop/server-empty-header",
  fixtures: [CartViewFake],
  runRules,
})
  .ensure(miniCart)
  .dehydrate("header", { within: "2 seconds" });

/**
 * The page opens on the server's header: the mini cart shows the server's line at once and
 * reads nothing again, since the transferred cart is fresh.
 */
export const hydratedHeader = header("shop/hydrated-header")
  .hydrate(headerAfterAdd, "header")
  .ensure(miniCart)
  .checkpoint("hydrated");

/**
 * The same payload applied twice, as a router replays a cached page: the second does nothing.
 */
export const headerTwice = header("shop/header-twice")
  .hydrate(headerAfterAdd, "header")
  .ensure(miniCart)
  .checkpoint("once")
  .hydrate(headerAfterAdd, "header")
  .checkpoint("twice");

/**
 * The shopper's quick add is still on the wire, shown at once, when a navigation brings the
 * server's empty header: the shown line stays.
 */
export const headerOverPendingAdd = header("shop/header-over-pending-add")
  .world(Carts.addLine.hold())
  .ensure(miniCart)
  .send(miniCart, MiniCart.E.Add({ lineId: "l2", variantId: "v-blue" }))
  .hydrate(emptyHeader, "header")
  .checkpoint("navigated")
  .world(Carts.addLine.release())
  .checkpoint("answered");

/**
 * The mini cart's first read is on the wire when a navigation brings the server's header: the
 * client keeps its read and asks no second time.
 */
export const headerOverReadInFlight = header("shop/header-over-read-in-flight")
  .world(Carts.cart.hold())
  .ensure(miniCart)
  .hydrate(headerAfterAdd, "header")
  .checkpoint("navigated")
  .world(Carts.cart.release())
  .checkpoint("landed");

/**
 * The client read the empty cart a second before the server rendered the header after an add:
 * the server's younger cart wins without a read on the client.
 */
export const headerYoungerServer = header("shop/header-younger-server")
  .ensure(miniCart)
  .advance("1 second")
  .hydrate(headerAfterAdd, "header")
  .checkpoint("navigated");

/**
 * The client read the empty cart at the instant the server read it with the shopper's line: equal
 * age keeps the client's.
 */
export const headerEqualAge = header("shop/header-equal-age")
  .ensure(miniCart)
  .hydrate(headerAfterAdd, "header")
  .checkpoint("navigated");

/**
 * The shopper closed the mini cart on the client before a navigation brings the server's open one:
 * the live client actor wins.
 */
export const headerLiveWins = header("shop/header-live-wins")
  .ensure(miniCart)
  .send(miniCart, MiniCart.E.Close())
  .hydrate(headerAfterAdd, "header")
  .checkpoint("navigated");

/**
 * The server renders a header whose read never answers within the bound: the payload holds the mini
 * cart and no cart, and the client reads it.
 */
export const headerUnsettled = Story.app(headerServerSetup, {
  id: "shop/server-header-unsettled",
  fixtures: [CartViewFake],
  runRules,
})
  .ensure(miniCart)
  .dehydrate("header", { within: "1 second" });

/**
 * The page opens on an unsettled header: the cart read happens on the client.
 */
export const hydratedUnsettled = header("shop/hydrated-unsettled")
  .world(Carts.cart.hold())
  .hydrate(headerUnsettled, "header")
  .world(Carts.cart.release())
  .ensure(miniCart)
  .checkpoint("hydrated");

/**
 * The server renders the header while the shopper's add is still on the wire: the add is reported
 * on the client, which never sends it.
 */
export const headerAddInFlight = Story.app(headerServerSetup, {
  id: "shop/server-header-add-in-flight",
  fixtures: [CartViewFake],
  runRules,
})
  .ensure(miniCart)
  .send(miniCart, MiniCart.E.Add({ lineId: "l3", variantId: "v-green" }))
  .dehydrate("header", { within: "1 second" });

/**
 * The page opens on the header rendered with an add in flight.
 */
export const hydratedAddInFlight = header("shop/hydrated-add-in-flight")
  .world(Carts.addLine.hold())
  .hydrate(headerAddInFlight, "header")
  .ensure(miniCart)
  .checkpoint("hydrated");

/**
 * The server renders the checkout with no address typed.
 */
export const blankCheckout = Story.app(storeServerSetup, {
  id: "shop/server-blank-checkout",
  fixtures: [ShopFake, CartFake],
  runRules,
})
  .ensure(mainFlow)
  .dehydrate("checkout", { within: "2 seconds" });

/**
 * The shopper adds a line, begins the checkout and types an address line; the page reloads and
 * opens on the server's blank checkout: the saved draft wins over the server's copy.
 */
export const draftOverServer = Story.app(storeSetup, {
  id: "shop/draft-over-server",
  fixtures: [ShopFake, CartFake],
  runRules,
})
  .ensure(mainShopper)
  .ensure(mainCart)
  .ensure(mainFlow)
  .send(mainCart, Cart.E.Add({ lineId: "l1", variantId: "v1" }))
  .send(mainFlow, CheckoutFlow.E.Begin())
  .send(mainFlow, CheckoutFlow.E.AddressTyped({ text: "12 Elm Street" }))
  .checkpoint("typed")
  .reload({ reattach: false })
  .hydrate(blankCheckout, "checkout")
  .ensure(mainFlow)
  .checkpoint("reloaded");

/**
 * The mini cart of a build that added a field to its memory: a payload from the other build is
 * incompatible.
 */
export const MiniCartNext = definition({
  id: "Shop/MiniCart",
  states: ["SHOWN", "CLOSED"],
  events: {
    Show: { cartId: Schema.String },
    Add: { lineId: Schema.String, variantId: Schema.String },
    Close: {},
    Open: {},
  },
  internalEvents: {
    Read: { lines: Lines },
    Unread: {},
    Added: {},
    AddFailed: {},
    AddUnsure: Flow.uncertain({}),
  },
  memory: {
    cartId: Flow.initial(Schema.String, "cart-1"),
    lines: Flow.initial(Lines, {}),
    notice: Flow.initial(Schema.String, ""),
    seenAt: Flow.initial(Schema.Number, 0),
  },
  operations: ({ E }) => ({
    cart: cart.outcomes({
      value: E.Read.from((v) => ({ lines: v.lines })),
      failure: { NoResponse: E.Unread, Defect: E.Unread, Interrupted: E.Unread },
    }),
    quickAdd: quickAdd.outcomes({
      success: E.Added,
      failure: { SoldOut: E.AddFailed },
      unknown: E.AddUnsure,
    }),
  }),
});

/**
 * The next build's mini cart, placing the cart it shows.
 */
export const MiniCartNextMachine = machine(MiniCartNext, ({ S, O }) => ({
  default: S.SHOWN,
  on: {
    Add: {
      actions: [
        O.quickAdd.commit(({ memory, event }) => ({
          cartId: memory.cartId,
          lineId: event.lineId,
          variantId: event.variantId,
        })),
      ],
    },
    Added: { actions: [O.cart.invalidate(({ memory }) => ({ cartId: memory.cartId }))] },
    AddFailed: { updateMemory: () => ({ notice: "sold out" }) },
    AddUnsure: { updateMemory: () => ({ notice: "checking your cart" }) },
  },
  states: {
    SHOWN: {
      activities: [O.cart.subscribe(({ memory }) => ({ cartId: memory.cartId }))],
      on: {
        Read: { updateMemory: ({ event }) => ({ lines: event.lines }) },
        Unread: { updateMemory: () => ({ notice: "cart unavailable" }) },
        Close: S.CLOSED,
      },
    },
    CLOSED: { on: { Open: S.SHOWN } },
  },
}));

/**
 * The header app of the next build, persisted like today's.
 */
export const nextHeaderSetup = runtimeSetup({
  app: app({ id: "shop", machines: { miniCart: MiniCartNextMachine } }),
  services: CartViewLive("https://carts.example"),
  scope: "shop",
});

/**
 * Today's server header hydrated into the next build: incompatible, so nothing applies and the
 * client reads the cart itself.
 */
export const headerIncompatible = Story.app(nextHeaderSetup, {
  id: "shop/header-incompatible",
  fixtures: [CartViewFake],
  runRules,
})
  .hydrate(headerAfterAdd, "header")
  .checkpoint("refused");

/**
 * The mini cart of a build that only gave it a title prop and an emit: its memory, states and
 * events are today's, so today's payloads still apply.
 */
export const MiniCartTitled = definition({
  id: "Shop/MiniCart",
  states: ["SHOWN", "CLOSED"],
  events: {
    Show: { cartId: Schema.String },
    Add: { lineId: Schema.String, variantId: Schema.String },
    Close: {},
    Open: {},
  },
  internalEvents: {
    Read: { lines: Lines },
    Unread: {},
    Added: {},
    AddFailed: {},
    AddUnsure: Flow.uncertain({}),
  },
  props: { title: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("Cart"))) },
  emits: { Opened: {} },
  memory: {
    cartId: Flow.initial(Schema.String, "cart-1"),
    lines: Flow.initial(Lines, {}),
    notice: Flow.initial(Schema.String, ""),
  },
  operations: ({ E }) => ({
    cart: cart.outcomes({
      value: E.Read.from((v) => ({ lines: v.lines })),
      failure: { NoResponse: E.Unread, Defect: E.Unread, Interrupted: E.Unread },
    }),
    quickAdd: quickAdd.outcomes({
      success: E.Added,
      failure: { SoldOut: E.AddFailed },
      unknown: E.AddUnsure,
    }),
  }),
});

/**
 * The titled build's mini cart: it places the cart it shows and tells its view when it opens.
 */
export const MiniCartTitledMachine = machine(MiniCartTitled, ({ S, O, emits }) => ({
  default: S.SHOWN,
  on: {
    Add: {
      actions: [
        O.quickAdd.commit(({ memory, event }) => ({
          cartId: memory.cartId,
          lineId: event.lineId,
          variantId: event.variantId,
        })),
      ],
    },
    Added: { actions: [O.cart.invalidate(({ memory }) => ({ cartId: memory.cartId }))] },
    AddFailed: { updateMemory: () => ({ notice: "sold out" }) },
    AddUnsure: { updateMemory: () => ({ notice: "checking your cart" }) },
  },
  states: {
    SHOWN: {
      activities: [O.cart.subscribe(({ memory }) => ({ cartId: memory.cartId }))],
      on: {
        Read: { updateMemory: ({ event }) => ({ lines: event.lines }) },
        Unread: { updateMemory: () => ({ notice: "cart unavailable" }) },
        Close: S.CLOSED,
      },
    },
    CLOSED: { on: { Open: { target: S.SHOWN, emit: [emits.Opened.from(() => ({}))] } } },
  },
}));

/**
 * The titled build's header, persisted like today's.
 */
export const titledHeaderSetup = runtimeSetup({
  app: app({ id: "shop", machines: { miniCart: MiniCartTitledMachine } }),
  services: CartViewLive("https://carts.example"),
  scope: "shop",
});

/**
 * Today's server header hydrated into the titled build: props and emits are not in the digest,
 * so it applies.
 */
export const headerTitled = Story.app(titledHeaderSetup, {
  id: "shop/header-titled",
  fixtures: [CartViewFake],
  runRules,
})
  .hydrate(headerAfterAdd, "header")
  .checkpoint("applied");

/**
 * The server renders the header twice in one request: before and after the shopper's add.
 */
export const headerTwoMoments = Story.app(headerServerSetup, {
  id: "shop/server-header-two-moments",
  fixtures: [CartViewFake],
  runRules,
})
  .ensure(miniCart)
  .dehydrate("empty", { within: "2 seconds" })
  .send(miniCart, MiniCart.E.Add({ lineId: "l1", variantId: "v-red" }))
  .dehydrate("added", { within: "2 seconds" });

/**
 * The page opens on the empty header; a second later the shopper adds a line and the cart is read
 * again; then a prefetched payload captured before that read is applied: the client's younger
 * cart stays.
 */
export const headerOlderPayload = header("shop/header-older-payload")
  .hydrate(headerTwoMoments, "empty")
  .ensure(miniCart)
  .advance("1 second")
  .send(miniCart, MiniCart.E.Add({ lineId: "l2", variantId: "v-blue" }))
  .checkpoint("added")
  .hydrate("added")
  .checkpoint("navigated");

/**
 * The server renders the header after the shopper closed the mini cart.
 */
export const closedHeader = Story.app(headerServerSetup, {
  id: "shop/server-closed-header",
  fixtures: [CartViewFake],
  runRules,
})
  .ensure(miniCart)
  .send(miniCart, MiniCart.E.Close())
  .dehydrate("header", { within: "2 seconds" });

/**
 * The page opens on the closed header and shows the mini cart ten seconds later: the hydrate held
 * it meanwhile, so it is still closed.
 */
export const closedHeaderHeld = header("shop/closed-header-held")
  .hydrate(closedHeader, "header")
  .advance("10 seconds")
  .ensure(miniCart)
  .checkpoint("later");

/**
 * A navigation brings the closed header to a page already open; the mini cart shown ten seconds
 * later is still closed.
 */
export const closedHeaderNavigated = header("shop/closed-header-navigated")
  .advance("1 second")
  .hydrate(closedHeader, "header")
  .advance("10 seconds")
  .ensure(miniCart)
  .checkpoint("later");

/**
 * The mini cart held by the hydrate is disposed before the Story first shows it: the next show
 * makes it afresh, open, and keeps it.
 */
export const closedHeaderDisposed = header("shop/closed-header-disposed")
  .hydrate(closedHeader, "header")
  .dispose(miniCart)
  .ensure(miniCart)
  .checkpoint("again")
  .advance("10 seconds")
  .checkpoint("kept");

/**
 * The storefront renders the mini cart closed on the server.
 */
export const closedStoreHeader = Story.app(storeMiniCartServerSetup, {
  id: "shop/server-closed-store-header",
  fixtures: [ShopFake, CartFake, CartViewFake],
  runRules,
})
  .ensure(miniCart)
  .send(miniCart, MiniCart.E.Close())
  .dehydrate("header", { within: "2 seconds" });

/**
 * A second tab's sign-in is still being written when the page reloads, so the reloaded open
 * boots behind the write and its payload waits with it; the mini cart shown ten seconds after the
 * boot is still the server's closed one.
 */
export const closedHeaderBooting = Story.app(storeMiniCartSetup, {
  id: "shop/closed-header-booting",
  fixtures: [ShopFake, CartFake, CartViewFake],
  world: [Fake.locks.absent()],
  runRules,
})
  .openTab(second, (t) => t.ensure(mainShopper))
  .world(Fake.storage.hold())
  .inTab(second, (t) => t.send(mainShopper, Shopper.E.SignIn({ name: "Ada" })))
  .reload({ reattach: false })
  .hydrate(closedStoreHeader, "header")
  .world(Fake.storage.release())
  .advance("10 seconds")
  .ensure(miniCart)
  .checkpoint("later");

/**
 * The shop's server-data Stories that end well, as the manifest lists them.
 */
export const hydrationStories = {
  headerAfterAdd,
  emptyHeader,
  hydratedHeader,
  headerTwice,
  headerOverPendingAdd,
  headerOverReadInFlight,
  headerYoungerServer,
  headerEqualAge,
  headerLiveWins,
  headerUnsettled,
  hydratedUnsettled,
  headerAddInFlight,
  hydratedAddInFlight,
  blankCheckout,
  draftOverServer,
  headerIncompatible,
  headerTitled,
  headerTwoMoments,
  headerOlderPayload,
  closedHeader,
  closedHeaderHeld,
  closedHeaderNavigated,
  closedHeaderDisposed,
  closedStoreHeader,
  closedHeaderBooting,
};
