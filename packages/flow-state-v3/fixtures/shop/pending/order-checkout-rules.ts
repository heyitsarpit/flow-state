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
 * Ruled `Shop/ThreeDSecure` subroutine attached directly via `.rules(...)`: entering `HELP` counts
 * positive views, and `Help` increments `helpOpened`.
 *
 * On promotion, chain `.rules(...)` directly onto `ThreeDSecure` in
 * `machines/three-d-secure.ts` (replacing any bare export).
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
 * Ruled `Shop/CardForm` trait attached directly via `.rules(...)`: before submitting (`"none"`),
 * `intentId` is empty, `Submit` enters `"paying"` with the submitted `intentId`, and `Confirmed`
 * reaches `"paid"` (remaining valid under empty edge inputs).
 *
 * On promotion, chain `.rules(...)` directly onto `CardForm` in `machines/card-form.ts`.
 */
export const RuledCardForm = CardForm.rules(({ E, turn }) => ({
  invariants: {
    NoneHasEmptyIntent: ({ memory }) => memory.outcome !== "none" || memory.intentId === "",
  },
  turns: {
    SubmitSetsPaying: turn({
      on: E.Submit,
      check: ({ after, event }) =>
        after.memory.outcome === "paying" && after.memory.intentId === event.intentId,
    }),
    ConfirmedSetsPaid: turn({
      on: E.Confirmed,
      check: ({ after }) => after.memory.outcome === "paid",
    }),
  },
}));

/**
 * Rules for `Shop/CheckoutFlow`: while `CHALLENGE` is active, any stale abandonment `notice` is
 * cleared; `AddressEntered` updates `line1` into `SHIPPING.METHOD`; `Begin` requires a non-empty,
 * non-busy cart in context; and `DONE` is terminal.
 *
 * On promotion, chain `.rules(checkoutFlowRules)` directly onto `CheckoutFlowMachine` in
 * `machines/checkout-flow.ts` and pass `runRules` to `checkedStory` in `stories/fragments.ts`.
 */
export const checkoutFlowRules = rules(CheckoutFlow, ({ S, E, turn }) => ({
  invariants: {
    ChallengeNoticeClear: {
      in: S.CHALLENGE,
      check: ({ memory }) => memory.notice === "",
    },
  },
  turns: {
    AddressEnteredUpdatesLine1: turn({
      on: E.AddressEntered,
      check: ({ after, event }) =>
        after.state === "SHIPPING.METHOD" && after.memory.line1 === event.line1,
    }),
    BeginRequiresNonEmptyCart: turn({
      on: E.Begin,
      check: ({ before }) => (before.context.count ?? 0) > 0 && before.context.busy !== true,
    }),
  },
  terminals: [S.DONE],
}));

/**
 * Story of `Shop/ThreeDSecure` standalone (`Story.fragment`), moved into `stories/fragments.ts`
 * once `ThreeDSecure` carries `.rules(...)` in place.
 */
export const threeDSecureAlone = Story.fragment(RuledThreeDSecure, {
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
