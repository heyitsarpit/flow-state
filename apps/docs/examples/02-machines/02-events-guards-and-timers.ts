// Events, guards and timers

// Prose: TBD

import assert from "node:assert/strict";
import { Duration, Effect, Schema } from "effect";
import {
  actorRef,
  app,
  definition,
  deny,
  Flow,
  machine,
  runtimeSetup,
  transaction,
} from "flow-state";
import { Story } from "flow-state/testing";

// Prose: TBD

// Example: events with payloads and an emit
export const Cart = definition({
  id: "Docs/Cart",
  states: ["OPEN", "CHECKED_OUT"],
  events: { Add: { sku: Schema.String, qty: Schema.Number }, CheckOut: {} },
  memory: { items: Flow.initial(Schema.Number, 0) },
  emits: { Ordered: { items: Schema.Number } },
});

export const CartMachine = machine(Cart, ({ S, emits }) => ({
  default: S.OPEN,
  states: {
    OPEN: {
      on: {
        Add: { updateMemory: ({ memory, event }) => ({ items: memory.items + event.qty }) },
        CheckOut: {
          target: S.CHECKED_OUT,
          emit: [emits.Ordered.from(({ memory }) => ({ items: memory.items }))],
        },
      },
    },
    CHECKED_OUT: {},
  },
}));

export const cart = actorRef(CartMachine, "cart");

export const checksOut = Story.app(
  runtimeSetup({ app: app({ id: "cart", machines: { cart: CartMachine } }) }),
  {
    id: "cart/checks-out",
    fixtures: [],
    runRules: [],
  },
)
  .ensure(cart)
  .send(cart, Cart.E.Add({ sku: "tea", qty: 2 }))
  .send(cart, Cart.E.CheckOut({}))
  .emits(cart, [{ name: "Ordered", payload: { items: 2 } }])
  .checkpoint("ordered");

// Example: check the emit and the state
const ordered = await checksOut.run();

assert.equal(ordered.checkpoints.ordered.read(cart)?.state, "CHECKED_OUT");

assert.equal(ordered.checkpoints.ordered.read(cart)?.memory.items, 2);

// Prose: TBD

// Example: refuse an event with a reason
export const Door = definition({
  id: "Docs/Door",
  states: ["LOCKED", "OPEN"],
  events: { Enter: { code: Schema.String }, Close: {} },
  memory: {},
});

export const DoorMachine = machine(Door, ({ S }) => ({
  default: S.LOCKED,
  states: {
    LOCKED: {
      on: {
        Enter: {
          guard: [({ event }) => event.code === "1234" || deny("WrongCode")],
          target: S.OPEN,
        },
      },
    },
    OPEN: { on: { Close: S.LOCKED } },
  },
}));

export const door = actorRef(DoorMachine, "door");

export const opens = Story.app(
  runtimeSetup({ app: app({ id: "door", machines: { door: DoorMachine } }) }),
  {
    id: "door/opens",
    fixtures: [],
    runRules: [],
  },
)
  .ensure(door)
  .send(door, Door.E.Enter({ code: "0000" }))
  .checkpoint("refused")
  .send(door, Door.E.Enter({ code: "1234" }))
  .checkpoint("open");

// Example: check the refusal and the opening
const entered = await opens.run();

assert.equal(entered.checkpoints.refused.read(door)?.state, "LOCKED");

assert.equal(entered.checkpoints.open.read(door)?.state, "OPEN");

// Prose: TBD

// Example: a timer that fires once
export const Toast = definition({
  id: "Docs/Toast",
  states: ["HIDDEN", "SHOWN"],
  events: { Show: {} },
  internalEvents: { Hide: {} },
  memory: {},
  schedules: { dismiss: {} },
});

export const ToastMachine = machine(Toast, ({ S, E }) => ({
  default: S.HIDDEN,
  states: {
    HIDDEN: { on: { Show: S.SHOWN } },
    SHOWN: {
      schedules: { dismiss: { schedule: Duration.seconds(3), send: E.Hide } },
      on: { Hide: S.HIDDEN },
    },
  },
}));

export const toast = actorRef(ToastMachine, "toast");

export const dismisses = Story.app(
  runtimeSetup({ app: app({ id: "toast", machines: { toast: ToastMachine } }) }),
  {
    id: "toast/dismisses",
    fixtures: [],
    runRules: [],
  },
)
  .ensure(toast)
  .send(toast, Toast.E.Show({}))
  .checkpoint("shown")
  .advance("3 seconds")
  .checkpoint("hidden");

// Example: check the timer fired
const timed = await dismisses.run();

assert.equal(timed.checkpoints.shown.read(toast)?.state, "SHOWN");

assert.equal(timed.checkpoints.hidden.read(toast)?.state, "HIDDEN");

// Prose: TBD

// Example: a write that can fail
export class Declined extends Schema.TaggedError<Declined>()("Declined", { code: Schema.String }) {}

export const pay = transaction({
  id: "Docs/pay",
  input: { orderId: Schema.String },
  key: ["orderId"],
  concurrency: "reject",
  services: [],
  commit: (input) =>
    input.orderId === "" ? Effect.fail(new Declined({ code: "empty" })) : Effect.void,
});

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
    Unsure: Flow.uncertain({}),
  },
  memory: {},
  operations: ({ E }) => ({
    pay: pay.outcomes({
      success: E.Paid,
      failure: { Declined: E.Refused.from((e) => ({ code: e.code })) },
      notSent: E.NotSent.from((e) => ({ why: e._tag })),
      unknown: E.Unsure,
    }),
  }),
});

export const CheckoutMachine = machine(Checkout, ({ S, O }) => ({
  default: S.READY,
  on: {
    Paid: S.PAID,
    Refused: S.DECLINED,
    NotSent: S.READY,
    Unsure: { target: S.CHECK_BANK, actions: [O.pay.cancel] },
  },
  states: {
    READY: {
      on: {
        Pay: {
          target: S.PAYING,
          actions: [O.pay.commit(({ event }) => ({ orderId: event.orderId }))],
        },
      },
    },
    PAYING: {},
    PAID: {},
    DECLINED: {},
    CHECK_BANK: {},
  },
}));

export const checkout = actorRef(CheckoutMachine, "checkout");

export const pays = Story.app(
  runtimeSetup({ app: app({ id: "checkout", machines: { checkout: CheckoutMachine } }) }),
  {
    id: "checkout/pays",
    fixtures: [],
    runRules: [],
  },
)
  .ensure(checkout)
  .send(checkout, Checkout.E.Pay({ orderId: "o1" }))
  .checkpoint("paid");

export const declines = Story.app(
  runtimeSetup({ app: app({ id: "checkout", machines: { checkout: CheckoutMachine } }) }),
  { id: "checkout/declines", fixtures: [], runRules: [] },
)
  .ensure(checkout)
  .send(checkout, Checkout.E.Pay({ orderId: "" }))
  .checkpoint("declined");

// Example: check each ending
const paid = await pays.run();
const refused = await declines.run();

assert.equal(paid.checkpoints.paid.read(checkout)?.state, "PAID");

assert.equal(refused.checkpoints.declined.read(checkout)?.state, "DECLINED");
