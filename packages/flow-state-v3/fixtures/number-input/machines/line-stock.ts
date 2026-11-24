import { Schema } from "effect";
import { Flow, trait } from "../../../src/index.ts";
import { stock } from "../operations/reads.ts";

/**
 * One line of an order form, placed once per line: its product's stock, read while the line is on
 * the form and read again when asked. Each reading is handed to the form, which keeps the line
 * within it; a reading that fails leaves the form's last one.
 */
export const LineStock = trait(
  {
    id: "Number/LineStock",
    hostEvents: { Recheck: {} },
    internalEvents: { Read: { left: Schema.Number }, Unread: {} },
    callbacks: { onStocked: Flow.callback({ product: Schema.String, left: Schema.Number }) },
    memory: { product: Flow.input(Schema.String) },
    operations: ({ E }) => ({
      stock: stock.outcomes({
        value: E.Read.from((v) => ({ left: v.left })),
        failure: { NoResponse: E.Unread, Defect: E.Unread, Interrupted: E.Unread },
      }),
    }),
  },
  ({ O, callbacks }) => ({
    activities: [O.stock.subscribe(({ memory }) => ({ product: memory.product }))],
    on: {
      Read: {
        notify: [
          callbacks.onStocked.from(({ memory, event }) => ({
            product: memory.product,
            left: event.left,
          })),
        ],
      },
      Unread: {},
      Recheck: { actions: [O.stock.refetch] },
    },
  }),
);
