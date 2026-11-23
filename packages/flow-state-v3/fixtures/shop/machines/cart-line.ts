import { Schema } from "effect";
import { Flow, trait } from "../../../src/index.ts";

/**
 * One line of a cart, placed once per line the cart service answered: its variant, and whether a
 * clear reached it. A clear hands the line to the cart to remove.
 */
export const CartLine = trait(
  {
    id: "Shop/CartLine",
    hostEvents: { Clear: {} },
    callbacks: { onCleared: Flow.callback({ lineId: Schema.String }) },
    memory: {
      lineId: Flow.input(Schema.String),
      variantId: Flow.input(Schema.String),
      cleared: Flow.initial(Schema.Boolean, false),
    },
  },
  ({ callbacks }) => ({
    on: {
      Clear: {
        updateMemory: () => ({ cleared: true }),
        notify: [callbacks.onCleared.from(({ memory }) => ({ lineId: memory.lineId }))],
      },
    },
  }),
);
