import { Schema } from "effect";
import {
  actorRef,
  app,
  definition,
  deny,
  Flow,
  machine,
  runtimeSetup,
} from "../../../src/index.ts";
import { Story } from "../../../src/host/testing/index.ts";
import { Layer } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { ShopFake } from "../../services/shop/server/layer.ts";
import { PayMachine } from "../../services/shop/machines/pay.ts";
import { CartLive } from "../adapters/carts.ts";
import { ShopLive } from "../../services/shop/adapters/shop.ts";
import { CartFake } from "../server/layer.ts";
import { mainShopper } from "../app.ts";
import { Cart, CartMachine, itemsIn, waiting } from "../machines/cart.ts";
import { Shopper, ShopperMachine } from "../machines/shopper.ts";
import { AddressForm } from "../machines/address-form.ts";
import { CardForm } from "../machines/card-form.ts";
import { ThreeDSecure } from "../machines/three-d-secure.ts";
import { CheckoutFlow } from "../machines/checkout-flow.ts";
import { Pay } from "../../services/shop/machines/pay.ts";

/**
 * Ruled 3D Secure subroutine (Rules O7): entering `HELP` counts strictly positive help views, and
 * every `Help` turn increments `helpOpened`.
 */
export const RuledThreeDSecure = ThreeDSecure.rules(({ S, E, turn }) => ({
  invariants: {
    HelpOpenedPositive: {
      in: S.HELP,
      check: ({ memory }) => memory.helpOpened > 0,
    },
  },
  turns: {
    HelpIncrementsCount: turn({
      on: E.Help,
      check: ({ before, after }) => after.memory.helpOpened === before.memory.helpOpened + 1,
    }),
  },
}));

/**
 * Ruled card form trait (Rules O7): `paying` always holds a non-empty `intentId`, and `Submit`
 * transitions `outcome` to `paying` with the submitted `intentId`.
 */
export const RuledCardForm = CardForm.rules(({ E, turn }) => ({
  invariants: {
    PayingHasIntent: ({ memory }) => memory.outcome !== "paying" || memory.intentId !== "",
  },
  turns: {
    SubmitSetsPaying: turn({
      on: E.Submit,
      check: ({ after, event }) =>
        after.memory.outcome === "paying" && after.memory.intentId === event.intentId,
    }),
  },
}));

/**
 * Checkout flow definition placing the ruled fragments (`Shop/ThreeDSecure` and `Shop/CardForm`)
 * under the `Shop/CheckoutFlow` id.
 */
export const RuledCheckoutFlow = definition({
  id: "Shop/CheckoutFlow",
  persist: true,
  states: [
    "BROWSING",
    { ADDRESS: Flow.state({}, { traits: { form: AddressForm } }) },
    { SHIPPING: ["METHOD", "SLOT"] },
    "PAY",
    "DONE",
    { CHALLENGE: RuledThreeDSecure },
  ],
  events: {
    Begin: {},
    AddressEntered: { line1: Schema.String },
    MethodChosen: { method: Schema.String },
    SlotChosen: { slot: Schema.String },
    Back: {},
    PayWith: { paymentMethodId: Schema.String },
    AddressTyped: { text: Schema.String },
    ChallengeRequired: { intentId: Schema.String },
    BankShown: {},
    BankHelp: {},
    BankHelpClosed: {},
    BankAnswered: { authId: Schema.String },
    BankFailed: { code: Schema.String },
    PayByCard: { intentId: Schema.String, paymentMethodId: Schema.String },
  },
  internalEvents: {
    CartChanged: { count: Schema.Number },
    ShopperChanged: { name: Schema.String },
    PaymentChanged: { state: Schema.String },
  },
  memory: {
    cartId: Flow.input(Schema.String),
    shopperName: Flow.initial(Schema.String, ""),
    line1: Flow.initial(Schema.String, ""),
    method: Flow.initial(Schema.String, ""),
    slot: Flow.initial(Schema.String, ""),
    draft: Flow.initial(Schema.String, ""),
    intentId: Flow.initial(Schema.String, ""),
    authId: Flow.initial(Schema.String, ""),
    notice: Flow.initial(Schema.String, ""),
  },
  context: {
    count: Flow.context(Schema.Number, {
      reads: { lines: Cart.M.lines },
      select: ({ lines }) => itemsIn(lines),
    }),
    busy: Flow.context(Schema.Boolean, {
      reads: { adding: Cart.M.adding, wanted: Cart.M.wanted },
      select: waiting,
    }),
    shopper: Flow.context(Shopper.M.name),
    payment: Flow.context(Pay.state),
  },
  traits: { card: RuledCardForm },
});

/**
 * Ruled checkout flow machine: `Begin` only proceeds while context `count > 0`, and paying requires
 * an entered line1.
 */
export const RuledCheckoutFlowMachine = machine(RuledCheckoutFlow, ({ S, E, C }) => ({
  default: S.BROWSING,
  onContext: [
    C.count.change({ event: E.CartChanged.from((count) => ({ count })) }),
    C.shopper.change({ event: E.ShopperChanged.from((name) => ({ name })) }),
    C.payment.change({ event: E.PaymentChanged.from((state) => ({ state })) }),
  ],
  on: {
    CartChanged: {},
    ShopperChanged: { updateMemory: ({ event }) => ({ shopperName: event.name }) },
    PaymentChanged: [
      { target: S.DONE, guard: [({ event }) => event.state === "PAID" || deny("NotPaid")] },
      {},
    ],
  },
  states: {
    BROWSING: {
      on: {
        Begin: {
          target: S.ADDRESS,
          guard: [
            ({ context }) => (context.count ?? 0) > 0 || deny("EmptyCart"),
            ({ context }) => context.busy !== true || deny("CartBusy"),
          ],
        },
      },
    },
    ADDRESS: {
      traits: {
        form: {
          input: ({ memory }) => ({ line1: memory.draft }),
          callbacks: { onDraft: { updateMemory: ({ payload }) => ({ draft: payload.line1 }) } },
          guards: { allowed: () => true as const },
        },
      },
      on: {
        AddressEntered: {
          target: S.SHIPPING,
          updateMemory: ({ event }) => ({ line1: event.line1 }),
        },
        Back: S.BROWSING,
      },
    },
    SHIPPING: {
      default: S.SHIPPING.METHOD,
      states: {
        METHOD: {
          on: {
            MethodChosen: {
              target: S.SHIPPING.SLOT,
              updateMemory: ({ event }) => ({ method: event.method }),
            },
          },
        },
        SLOT: {
          on: {
            SlotChosen: { target: S.PAY, updateMemory: ({ event }) => ({ slot: event.slot }) },
          },
        },
      },
    },
    PAY: {
      on: {
        ChallengeRequired: {
          target: S.CHALLENGE,
          updateMemory: ({ event }) => ({ intentId: event.intentId, notice: "" }),
        },
        PayByCard: {
          raise: [
            E.card.Submit.from(({ event }) => ({
              intentId: event.intentId,
              paymentMethodId: event.paymentMethodId,
            })),
          ],
        },
      },
    },
    DONE: {},
    CHALLENGE: {
      input: ({ memory }) => ({ intentId: memory.intentId }),
      callbacks: {
        onLeftOpen: {
          updateMemory: ({ payload }) => ({
            notice: `The bank's check for ${payload.intentId} was left open.`,
          }),
        },
      },
      exits: {
        Passed: { target: S.PAY, updateMemory: ({ payload }) => ({ authId: payload.authId }) },
        Declined: { target: S.PAY },
        TimedOut: { target: S.PAY },
      },
      on: {
        Back: S.PAY,
        BankShown: { raise: [E.CHALLENGE.Shown] },
        BankHelp: { raise: [E.CHALLENGE.Help] },
        BankHelpClosed: { raise: [E.CHALLENGE.CloseHelp] },
        BankAnswered: {
          raise: [E.CHALLENGE.Answered.from(({ event }) => ({ authId: event.authId }))],
        },
        BankFailed: { raise: [E.CHALLENGE.Failed.from(({ event }) => ({ code: event.code }))] },
      },
    },
  },
})).rules(({ S, E, turn }) => ({
  invariants: {
    PayRequiresAddress: {
      in: S.PAY,
      check: ({ memory }) => memory.line1 !== "",
    },
  },
  turns: {
    BeginRequiresNonEmptyCart: turn({
      on: E.Begin,
      check: ({ before }) => (before.context.count ?? 0) > 0,
    }),
  },
  terminals: [S.DONE],
}));

export const checkoutRef = actorRef(RuledCheckoutFlowMachine, { cartId: "main" });

export const mainCart = actorRef(CartMachine, { owner: "main" });

export const ruledShopApp = app({
  id: "shop-ruled",
  machines: {
    pay: PayMachine,
    shopper: ShopperMachine,
    cart: { machine: CartMachine, context: { shopper: mainShopper } },
    checkout: {
      machine: RuledCheckoutFlowMachine,
      context: {
        count: mainCart,
        busy: mainCart,
        shopper: mainShopper,
        payment: actorRef(PayMachine, "checkout-1"),
      },
    },
  },
});

export const ruledShopSetup = runtimeSetup({
  app: ruledShopApp,
  services: Layer.mergeAll(
    ShopLive("https://shop.example"),
    CartLive("https://cart.example"),
    layerIndexedDb(),
  ),
  scope: "shop",
  persistence: { captureMs: 0 },
});

/**
 * Story of the ruled 3D Secure subroutine tested alone (`Story.fragment`, Rules V8): enters, opens
 * help, closes help, and answers (which exits via `Passed`).
 */
export const threeDSecureAlone = Story.fragment(RuledThreeDSecure, {
  id: "shop/three-d-secure-rules",
  runRules: [],
})
  .enter({ intentId: "pi_1" })
  .send(RuledThreeDSecure.E.Help())
  .checkpoint("help")
  .send(RuledThreeDSecure.E.CloseHelp())
  .send(RuledThreeDSecure.E.Answered({ authId: "auth_1" }))
  .checkpoint("done");

/**
 * Host checkout Story exercising fragment rules in place (`Shop/CheckoutFlow` + placed fragments).
 */
export const checkoutWithRules = Story.app(ruledShopSetup, {
  id: "shop/checkout-with-rules",
  fixtures: [ShopFake, CartFake],
  runRules: [],
})
  .ensure(mainShopper)
  .ensure(mainCart)
  .ensure(checkoutRef)
  .send(mainCart, Cart.E.Add({ lineId: "l1", variantId: "v1" }))
  .send(checkoutRef, RuledCheckoutFlow.E.Begin())
  .send(checkoutRef, RuledCheckoutFlow.E.AddressEntered({ line1: "12 Canal St" }))
  .send(checkoutRef, RuledCheckoutFlow.E.MethodChosen({ method: "express" }))
  .send(checkoutRef, RuledCheckoutFlow.E.SlotChosen({ slot: "9-12" }))
  .send(checkoutRef, RuledCheckoutFlow.E.ChallengeRequired({ intentId: "pi_1" }))
  .send(checkoutRef, RuledCheckoutFlow.E.BankHelp())
  .checkpoint("help-open")
  .send(checkoutRef, RuledCheckoutFlow.E.BankAnswered({ authId: "auth_1" }))
  .checkpoint("passed");

/**
 * A stricter variant of `CardForm`'s rules claiming `Submit` finishes immediately as `"paid"`,
 * whereas `CardForm` moves to `"paying"` first; used inside a host app Story (since `CardForm`
 * requires `ShopApi`) to test narrowed `expectBroken` matching `{ rule, step, actor, where }`.
 */
export const BrokenCardForm = CardForm.rules(({ E, turn }) => ({
  invariants: {
    PayingHasIntent: ({ memory }) => memory.outcome !== "paying" || memory.intentId !== "",
  },
  turns: {
    SubmitSetsPaying: turn({
      on: E.Submit,
      check: ({ after }) => after.memory.outcome === "paid",
    }),
  },
}));

export const BrokenCardFlow = definition({
  id: "Shop/BrokenCardFlow",
  states: ["IDLE"],
  events: { PayNow: { intentId: Schema.String, paymentMethodId: Schema.String } },
  traits: { card: BrokenCardForm },
});

export const BrokenCardFlowMachine = machine(BrokenCardFlow, ({ S, E }) => ({
  default: S.IDLE,
  on: {
    PayNow: {
      raise: [
        E.card.Submit.from(({ event }) => ({
          intentId: event.intentId,
          paymentMethodId: event.paymentMethodId,
        })),
      ],
    },
  },
}));

export const brokenCardActor = actorRef(BrokenCardFlowMachine, "bc-1");

export const brokenCardSetup = runtimeSetup({
  app: app({ id: "shop-broken-card", machines: { cardFlow: BrokenCardFlowMachine } }),
  services: Layer.mergeAll(ShopLive("https://shop.example"), layerIndexedDb()),
  scope: "shop-broken-card",
  persistence: { captureMs: 0 },
});

export const brokenCardFormStory = Story.app(brokenCardSetup, {
  id: "shop/broken-card-form",
  fixtures: [ShopFake],
  runRules: [],
})
  .rules({
    expectBroken: [
      {
        rule: BrokenCardForm.rules.SubmitSetsPaying,
        step: 1,
        actor: brokenCardActor,
        where: (b) => b.rule === BrokenCardForm.rules.SubmitSetsPaying["~rule"],
      },
    ],
  })
  .ensure(brokenCardActor)
  .send(brokenCardActor, BrokenCardFlow.E.PayNow({ intentId: "pi_2", paymentMethodId: "pm_1" }));
