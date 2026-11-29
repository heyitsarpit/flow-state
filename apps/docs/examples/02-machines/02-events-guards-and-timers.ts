// Events, guards and timers

// Prose: TBD

import { Duration, Effect, Schema } from "effect"
import { definition, deny, Flow, machine, transaction } from "flow-state"

// Prose: TBD

// Example: events with payloads and an emit
export const Cart = definition({
  id: "Docs/Cart",
  states: ["OPEN", "CHECKED_OUT"],
  events: { Add: { sku: Schema.String, qty: Schema.Number }, CheckOut: {} },
  memory: { items: Flow.initial(Schema.Number, 0) },
  emits: { Ordered: { items: Schema.Number } }
})

export const CartMachine = machine(Cart, ({ S, emits }) => ({
  default: S.OPEN,
  states: {
    OPEN: {
      on: {
        Add: { updateMemory: ({ memory, event }) => ({ items: memory.items + event.qty }) },
        CheckOut: {
          target: S.CHECKED_OUT,
          emit: [emits.Ordered.from(({ memory }) => ({ items: memory.items }))]
        }
      }
    },
    CHECKED_OUT: {}
  }
}))

export const add = Cart.E.Add({ sku: "tea", qty: 2 })

// Prose: TBD

// Example: refuse an event with a reason
export const Door = definition({
  id: "Docs/Door",
  states: ["LOCKED", "OPEN"],
  events: { Enter: { code: Schema.String }, Close: {} },
  memory: {}
})

export const DoorMachine = machine(Door, ({ S }) => ({
  default: S.LOCKED,
  states: {
    LOCKED: {
      on: {
        Enter: {
          guard: [({ event }) => event.code === "1234" || deny("WrongCode")],
          target: S.OPEN
        }
      }
    },
    OPEN: { on: { Close: S.LOCKED } }
  }
}))

// Prose: TBD

// Example: a timer that fires once
export const Toast = definition({
  id: "Docs/Toast",
  states: ["HIDDEN", "SHOWN"],
  events: { Show: {} },
  internalEvents: { Hide: {} },
  memory: {},
  schedules: { dismiss: {} }
})

export const ToastMachine = machine(Toast, ({ S, E }) => ({
  default: S.HIDDEN,
  states: {
    HIDDEN: { on: { Show: S.SHOWN } },
    SHOWN: {
      schedules: { dismiss: { schedule: Duration.seconds(3), send: E.Hide } },
      on: { Hide: S.HIDDEN }
    }
  }
}))

// Prose: TBD

// Example: a write that can fail
export class Declined extends Schema.TaggedError<Declined>()("Declined", { code: Schema.String }) {}

export const pay = transaction({
  id: "Docs/pay",
  input: { orderId: Schema.String },
  key: ["orderId"],
  concurrency: "reject",
  services: [],
  commit: (input) => input.orderId === "" ? Effect.fail(new Declined({ code: "empty" })) : Effect.void
})

// Prose: TBD

// Example: map each ending of the write to an event
export const Checkout = definition({
  id: "Docs/Checkout",
  states: ["READY", "PAYING", "PAID", "DECLINED", "CHECK_BANK"],
  events: { Pay: { orderId: Schema.String } },
  internalEvents: {
    Paid: {},
    Refused: { code: Schema.String },
    NotSent: { why: Schema.String },
    Unsure: Flow.uncertain({})
  },
  memory: {},
  operations: ({ E }) => ({
    pay: pay.outcomes({
      success: E.Paid,
      failure: { Declined: E.Refused.from((e) => ({ code: e.code })) },
      notSent: E.NotSent.from((e) => ({ why: e._tag })),
      unknown: E.Unsure
    })
  })
})

export const CheckoutMachine = machine(Checkout, ({ S, O }) => ({
  default: S.READY,
  on: {
    Paid: S.PAID,
    Refused: S.DECLINED,
    NotSent: S.READY,
    Unsure: { target: S.CHECK_BANK, actions: [O.pay.cancel] }
  },
  states: {
    READY: {
      on: {
        Pay: { target: S.PAYING, actions: [O.pay.commit(({ event }) => ({ orderId: event.orderId }))] }
      }
    },
    PAYING: {},
    PAID: {},
    DECLINED: {},
    CHECK_BANK: {}
  }
}))
