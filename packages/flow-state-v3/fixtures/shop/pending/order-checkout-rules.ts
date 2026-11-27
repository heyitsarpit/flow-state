import { rules } from "../../../src/index.ts";
import { Story } from "../../../src/host/testing/index.ts";
import { CardForm } from "../machines/card-form.ts";
import { CheckoutFlow } from "../machines/checkout-flow.ts";
import { ThreeDSecure } from "../machines/three-d-secure.ts";
import { flow, lined as mainCart, storeCheckedSetup } from "../grown-app.ts";
import { mainShopper } from "../app.ts";
import { CartFake } from "../server/layer.ts";
import { ShopFake } from "../../services/shop/server/layer.ts";
import { Cart } from "../machines/cart.ts";
import { runRules } from "../../rules.ts";

/**
 * Rules for `Shop/ThreeDSecure`: entering `HELP` counts positive views, and `Help` increments
 * `helpOpened`.
 *
 * On promotion, chain `.rules(threeDSecureRules)` directly onto `ThreeDSecure` in
 * `machines/three-d-secure.ts` (replacing any bare export).
 */
export const threeDSecureRules = rules(ThreeDSecure, ({ S, E, turn }) => ({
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
 * Rules for `Shop/CardForm`: `paying` always holds a non-empty `intentId`, and `Submit` enters
 * `paying` with the submitted `intentId`.
 *
 * On promotion, chain `.rules(cardFormRules)` directly onto `CardForm` in `machines/card-form.ts`.
 */
export const cardFormRules = rules(CardForm, ({ E, turn }) => ({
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
 * Rules for `Shop/CheckoutFlow`: reaching `PAY` requires an entered address, `Begin` requires a
 * non-empty cart in context, and `DONE` is terminal.
 *
 * On promotion, chain `.rules(checkoutFlowRules)` directly onto `CheckoutFlowMachine` in
 * `machines/checkout-flow.ts` and pass `runRules` to `checkedStory` in `stories/fragments.ts`.
 */
export const checkoutFlowRules = rules(CheckoutFlow, ({ S, E, turn }) => ({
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

/**
 * Story of `Shop/ThreeDSecure` standalone (`Story.fragment`), moved into `stories/fragments.ts`
 * once `ThreeDSecure` carries `.rules(threeDSecureRules)` in place.
 */
export const threeDSecureAlone = Story.fragment(ThreeDSecure.rules(threeDSecureRules), {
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
 * Checkout Story over the real `storeCheckedSetup` app exercising the 3D Secure check in place;
 * judges all placed fragment rules once promoted into `machines/*.ts`.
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
