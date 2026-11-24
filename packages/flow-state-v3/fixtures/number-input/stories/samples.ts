import { samplesOf } from "../../../src/host/testing/index.ts";
import { OrderForm } from "../machines/order-form.ts";
import { basket } from "../order-app.ts";
import { Orders } from "../server/orders.ts";
import { orderStory } from "./orders.ts";

/**
 * What a shopper and the shop do to an order, for generated runs: products added (one twice, one
 * with no name), quantities relayed from their steppers up past the stock and down past zero, one
 * for a product not on the order, a recheck, a save, and the shop restocking pears down to one.
 */
export const orderSamples = samplesOf({
  id: "number-input",
  story: orderStory("number-input/samples"),
  names: { setup: "orderSetup", fixtures: ["OrdersFake"] },
  actors: { basket },
  servers: { Orders },
  failures: [],
  landedFailures: [],
  values: {},
  controls: [Orders.restock({ product: "pears", left: 1 })],
  steps: (story) =>
    story
      .send(basket, OrderForm.E.Add({ product: "apples" }))
      .send(basket, OrderForm.E.Add({ product: "pears" }))
      .send(basket, OrderForm.E.Add({ product: "apples" }))
      .send(basket, OrderForm.E.Add({ product: "" }))
      .send(basket, OrderForm.E.Quantity({ product: "apples", by: 1 }))
      .send(basket, OrderForm.E.Quantity({ product: "pears", by: 5 }))
      .send(basket, OrderForm.E.Quantity({ product: "apples", by: -3 }))
      .send(basket, OrderForm.E.Quantity({ product: "plums", by: 1 }))
      .send(basket, OrderForm.E.Recheck())
      .send(basket, OrderForm.E.Save()),
});
