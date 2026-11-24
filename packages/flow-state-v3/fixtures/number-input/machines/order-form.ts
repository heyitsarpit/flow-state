import { Schema } from "effect";
import { definition, Flow, machine } from "../../../src/index.ts";
import { stock } from "../operations/reads.ts";
import { saveOrder } from "../operations/writes.ts";

/**
 * A product line on the form: the product and how many of it are wanted.
 */
export const Line = Schema.Struct({ product: Schema.String, quantity: Schema.Number });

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
  internalEvents: {
    Stocked: { product: Schema.String, left: Schema.Number },
    Unstocked: {},
    Saved: {},
    Unsure: Flow.uncertain({}),
  },
  memory: {
    order: Flow.input(Schema.String),
    lines: Flow.initial(Schema.Array(Line), []),
    left: Flow.initial(Schema.Record(Schema.String, Schema.Number), {}),
  },
  operations: ({ E }) => ({
    stock: stock.outcomes({
      value: E.Stocked.from((v, { input }) => ({ product: input.product, left: v.left })),
      failure: { NoResponse: E.Unstocked, Defect: E.Unstocked, Interrupted: E.Unstocked },
    }),
    saveOrder: saveOrder.outcomes({ success: E.Saved, failure: {}, unknown: E.Unsure }),
  }),
});

/**
 * The order form: editing its lines.
 */
export const OrderFormMachine = machine(OrderForm, ({ S }) => ({ default: S.EDITING }));
