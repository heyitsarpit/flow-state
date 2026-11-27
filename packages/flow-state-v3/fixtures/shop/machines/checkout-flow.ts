import { Schema } from "effect";
import { actorRef, definition, deny, Flow, machine, send } from "../../../src/index.ts";
import { Pay, PayMachine } from "../../services/shop/machines/pay.ts";
import { Cart, itemsIn, waiting } from "./cart.ts";
import { Shopper } from "./shopper.ts";
import { AddressForm } from "./address-form.ts";
import { CardForm } from "./card-form.ts";
import { ThreeDSecure } from "./three-d-secure.ts";

// The longest address line each delivery method's courier prints on a label.
const COURIER_LINE = { standard: 35, express: 30 };

/**
 * A cart's checkout steps: address, then shipping (a method, then a delivery slot), then pay. It
 * reads its cart's item count and whether the cart still waits on the cart service, its shopper's
 * name, and the state of the checkout's Pay, as context.
 */
export const CheckoutFlow = definition({
  id: "Shop/CheckoutFlow",
  persist: true,
  states: [
    "BROWSING",
    { ADDRESS: Flow.state({}, { traits: { form: AddressForm } }) },
    { SHIPPING: ["METHOD", "SLOT"] },
    "PAY",
    "DONE",
    { CHALLENGE: ThreeDSecure },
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
  traits: { card: CardForm },
});

const toPay = () => actorRef(PayMachine, "checkout-1");

const cartEmptied = ({ event }: { readonly event: typeof CheckoutFlow.E.CartChanged.Type }) =>
  event.count === 0 || deny("CartNotEmpty");

/**
 * The checkout flow: Begin, reading the cart through its context, is denied on an empty cart or one
 * still waiting on the cart service; a cart emptied at a checkout step returns it to browsing, while a
 * paid order stays done and a cart change elsewhere is heard and changes nothing; Back from
 * pay re-enters shipping at the step it left, by history; the checkout's Pay reaching PAID ends it.
 * Paying with a card tells the checkout's Pay the card, then to pay with it. The address step's form
 * starts from the line last typed there and hands it back when the step is left. A payment that
 * asks for the bank's check goes into it: its pass is kept, a decline or a timeout is a notice, and
 * a check left open some other way (Back, an emptied cart, the payment settling) is noted. Its card
 * form pays by card from the pay step.
 */
export const CheckoutFlowMachine = machine(CheckoutFlow, ({ S, E, C }) => ({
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
          guards: {
            allowed: ({ payload, memory }) =>
              payload.text.length <=
                (memory.method === "express" ? COURIER_LINE.express : COURIER_LINE.standard) ||
              deny("LongerThanTheCourierTakes"),
          },
        },
      },
      on: {
        AddressTyped: { raise: [E.form.Typed.from(({ event }) => ({ text: event.text }))] },
        CartChanged: [
          {
            target: S.BROWSING,
            guard: [cartEmptied],
          },
          {},
        ],
        AddressEntered: {
          target: S.SHIPPING,
          updateMemory: ({ event }) => ({ line1: event.line1 }),
        },
        Back: S.BROWSING,
      },
    },
    SHIPPING: {
      default: S.SHIPPING.METHOD,
      on: {
        CartChanged: [
          {
            target: S.BROWSING,
            guard: [cartEmptied],
          },
          {},
        ],
      },
      states: {
        METHOD: {
          on: {
            MethodChosen: {
              target: S.SHIPPING.SLOT,
              updateMemory: ({ event }) => ({ method: event.method }),
            },
            Back: S.ADDRESS,
          },
        },
        SLOT: {
          on: {
            SlotChosen: { target: S.PAY, updateMemory: ({ event }) => ({ slot: event.slot }) },
            Back: S.SHIPPING.METHOD,
          },
        },
      },
    },
    PAY: {
      on: {
        CartChanged: [
          {
            target: S.BROWSING,
            guard: [cartEmptied],
          },
          {},
        ],
        Back: S.SHIPPING.history,
        PayByCard: {
          raise: [
            E.card.Submit.from(({ event }) => ({
              intentId: event.intentId,
              paymentMethodId: event.paymentMethodId,
            })),
          ],
        },
        ChallengeRequired: {
          target: S.CHALLENGE,
          updateMemory: ({ event }) => ({ intentId: event.intentId, notice: "" }),
        },
        PayWith: {
          actions: [
            send(
              toPay,
              Pay.E.CardChosen.from(({ event }) => ({ paymentMethodId: event.paymentMethodId })),
            ),
            send(
              toPay,
              Pay.E.PayRequested.from(({ event }) => ({
                paymentMethodId: event.paymentMethodId,
              })),
            ),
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
        Declined: {
          target: S.PAY,
          updateMemory: ({ payload }) => ({ notice: `Your bank declined (${payload.code}).` }),
        },
        TimedOut: {
          target: S.PAY,
          updateMemory: () => ({ notice: "The bank's check timed out." }),
        },
      },
      on: {
        CartChanged: [{ target: S.BROWSING, guard: [cartEmptied] }, {}],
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
