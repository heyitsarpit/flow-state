import { Layer } from "effect";
import { layerIndexedDb } from "../../src/host/persistence.ts";
import { actorRef, app, runtimeSetup } from "../../src/index.ts";
import { OrdersLive } from "./adapters/orders.ts";
import { OrderFormMachine } from "./machines/order-form.ts";
import { StepperMachine } from "./machines/stepper.ts";

/**
 * The number input app grown into an order form: the form, shared and saved, and its steppers.
 */
export const orderApp = app({
  id: "number-input",
  machines: { stepper: StepperMachine, orders: OrderFormMachine },
});

/**
 * Its real setup: the orders service over HTTP, persisted, each capture written at once.
 */
export const orderSetup = runtimeSetup({
  app: orderApp,
  services: Layer.merge(OrdersLive("https://orders.example"), layerIndexedDb()),
  scope: "number-input",
  persistence: { captureMs: 0 },
});

/**
 * The order the stories fill.
 */
export const basket = actorRef(OrderFormMachine, { order: "o-1" });
