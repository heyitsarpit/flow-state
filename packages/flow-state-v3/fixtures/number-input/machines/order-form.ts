import { Schema } from "effect";
import { definition, deny, Flow, machine } from "../../../src/index.ts";
import { saveOrder } from "../operations/writes.ts";
import { LineStock } from "./line-stock.ts";

/**
 * A product line on the form: the product and how many of it are wanted.
 */
export const Line = Schema.Struct({ product: Schema.String, quantity: Schema.Number });

/**
 * How many lines an order holds.
 */
export const MOST_LINES = 64;

/**
 * An order form, named by its order: a stepper per product line, each line's stock read while the
 * form is open as the line's ceiling, a quantity never below zero, and the order saved when asked.
 * The view relays each stepper's change as `Quantity`, and sends `Recheck` when the page comes
 * back into view, which reads every line's stock again.
 */
export const OrderForm = definition({
  id: "Number/OrderForm",
  persist: true,
  states: ["EDITING"],
  events: {
    Add: { product: Schema.String },
    Quantity: { product: Schema.String, by: Schema.Number },
    Save: {},
    Recheck: {},
  },
  internalEvents: { Saved: {}, Unsure: Flow.uncertain({}) },
  memory: {
    order: Flow.input(Schema.String),
    lines: Flow.initial(Schema.Array(Line), []),
    left: Flow.initial(Schema.Record(Schema.String, Schema.Number), {}),
  },
  operations: ({ E }) => ({
    saveOrder: saveOrder.outcomes({ success: E.Saved, failure: {}, unknown: E.Unsure }),
  }),
  traits: { stock: LineStock.each({ of: "lines", by: "product", max: MOST_LINES }) },
});

type Memory = typeof OrderForm.Memory.Type;

const listed = (memory: Memory, product: string) => memory.lines.some((l) => l.product === product);

// The most a line may hold: what is left of its product, unbounded until its stock is read.
const ceilingOf = (memory: Memory, product: string) =>
  memory.left[product] ?? Number.POSITIVE_INFINITY;

// The one writer of the lines: a line added at 0, a change kept within 0 and the line's stock, and
// a new reading of the stock bringing its line down to it.
const linesAfter = (memory: Memory, product: string, quantity: (now: number) => number) =>
  memory.lines.map((l) =>
    l.product === product
      ? {
          product,
          quantity: Math.min(Math.max(quantity(l.quantity), 0), ceilingOf(memory, product)),
        }
      : l,
  );

/**
 * The order form: a product added once, as a line at zero; each change relayed from its stepper
 * applied within zero and the line's stock; a new reading of a product's stock brings its line down
 * to it; Recheck reads every line's stock again; Save sends the order's lines.
 */
export const OrderFormMachine = machine(OrderForm, ({ S, E, O }) => ({
  default: S.EDITING,
  traits: {
    stock: {
      input: ({ item }) => ({ product: item.product }),
      callbacks: {
        onStocked: {
          updateMemory: ({ memory, payload }) => {
            const read = { ...memory, left: { ...memory.left, [payload.product]: payload.left } };

            return { left: read.left, lines: linesAfter(read, payload.product, (q) => q) };
          },
        },
      },
    },
  },
  on: {
    Add: {
      guard: [
        ({ memory, event }) => !listed(memory, event.product) || deny("Listed"),
        ({ memory }) => memory.lines.length < MOST_LINES || deny("Full"),
      ],
      updateMemory: ({ memory, event }) => ({
        lines: [...memory.lines, { product: event.product, quantity: 0 }],
      }),
    },
    Quantity: {
      guard: [({ memory, event }) => listed(memory, event.product) || deny("NoLine")],
      updateMemory: ({ memory, event }) => ({
        lines: linesAfter(memory, event.product, (q) => q + event.by),
      }),
    },
    Recheck: { raise: [E.stock.Recheck] },
    Save: {
      actions: [
        O.saveOrder.commit(({ memory }) => ({
          order: memory.order,
          lines: Object.fromEntries(memory.lines.map((l) => [l.product, l.quantity])),
        })),
      ],
    },
    Saved: {},
    Unsure: {},
  },
}));
