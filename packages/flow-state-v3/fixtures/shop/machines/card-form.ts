import { Schema } from "effect";
import { Flow, trait } from "../../../src/index.ts";
import { pay } from "../../services/shop/operations/writes.ts";

/**
 * The checkout's card form: the payment it sent and how it ended. A form abandoned while its
 * payment is out cancels it; closing the tab abandons nothing, so the payment's ending is heard
 * when the checkout opens again.
 */
export const CardForm = trait(
  {
    id: "Shop/CardForm",
    hostEvents: { Submit: { intentId: Schema.String, paymentMethodId: Schema.String } },
    internalEvents: {
      Confirmed: { status: Schema.String },
      Declined: { code: Schema.String },
      Busy: {},
      Refused: {},
      NotSent: { why: Schema.String },
      Unsure: Flow.uncertain({}),
    },
    memory: {
      intentId: Flow.initial(Schema.String, ""),
      outcome: Flow.initial(
        Schema.Literals(["none", "paying", "paid", "declined", "busy", "not sent", "unsure"]),
        "none",
      ),
    },
    operations: ({ E }) => ({
      pay: pay.outcomes({
        success: E.Confirmed.from((v) => ({ status: v.status })),
        failure: {
          CardDeclined: E.Declined.from((e) => ({ code: e.code })),
          Busy: E.Busy,
          IntentBusy: E.Refused,
        },
        notSent: E.NotSent.from((e) => ({ why: e._tag })),
        unknown: E.Unsure,
      }),
    }),
  },
  ({ O }) => ({
    on: {
      Submit: {
        updateMemory: ({ event }) => ({ intentId: event.intentId, outcome: "paying" }),
        actions: [
          O.pay.commit(({ event }) => ({
            intentId: event.intentId,
            paymentMethodId: event.paymentMethodId,
          })),
        ],
      },
      Confirmed: { updateMemory: () => ({ outcome: "paid" }) },
      Declined: { updateMemory: () => ({ outcome: "declined" }) },
      Busy: { updateMemory: () => ({ outcome: "busy" }) },
      Refused: { updateMemory: () => ({ outcome: "declined" }) },
      NotSent: { updateMemory: () => ({ outcome: "not sent" }) },
      Unsure: { updateMemory: () => ({ outcome: "unsure" }) },
    },
    whenAbandoned: [O.pay.cancel],
  }),
).rules(({ E, turn }) => ({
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
