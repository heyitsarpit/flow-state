import { Option } from "effect";
import { actorRef } from "../../src/index.ts";
import { benchTurn, manifest } from "../manifest.ts";
import { OrderFormMachine } from "./machines/order-form.ts";
import { orderApp, orderSetup } from "./order-app.ts";
import { seededStress } from "./stories/load.ts";
import { orderMany, orderStories, orderUsual } from "./stories/orders.ts";
import { orderSamples } from "./stories/samples.ts";

/**
 * The number-input fixture, as every runner reads it: the order form its steppers feed. The
 * steppers are local actors, whose machine Stories their own tests run.
 */
export const numberInput = manifest({
  name: "number-input",
  setup: orderSetup,
  app: orderApp,
  stories: { ...orderStories, seededStress },
  samples: [orderSamples],
  stressSamples: [orderSamples],
  long: Option.none(),
  savedStress: { story: seededStress, seed: 36 },
  mix: Option.none(),
  pairs: [
    {
      samples: orderSamples,
      reach: {
        writes: true,
        persisted: true,
        cancelsAcknowledging: false,
        retainsUnknown: true,
        storesBeside: false,
        resends: false,
      },
    },
  ],
  bench: {
    probe: (n) => actorRef(OrderFormMachine, { order: `order-${String(n)}` }),
    persist: Option.some(() => orderUsual),
    stories: [benchTurn(() => orderMany)],
  },
});
