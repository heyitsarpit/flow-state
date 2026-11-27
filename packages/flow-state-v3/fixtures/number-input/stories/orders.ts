import { Duration } from "effect";
import { Fake, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { MOST_LINES, OrderForm } from "../machines/order-form.ts";
import { basket, orderSetup } from "../order-app.ts";
import { Orders, OrdersFake } from "../server/orders.ts";

const E = OrderForm.E;

/**
 * The order form with its orders server: every order Story starts here.
 */
export const orderStory = (id: string) =>
  Story.app(orderSetup, { id, fixtures: [OrdersFake], runRules }).ensure(basket);

/**
 * Apples and pears added, each with what is left of it; three apples stepped up one at a time;
 * five pears asked for where three are left, so the line stops at three; the order saved with
 * both lines.
 */
export const orderUsual = orderStory("number-input/order-usual")
  .send(basket, E.Add({ product: "apples" }))
  .send(basket, E.Add({ product: "pears" }))
  .checkpoint("stocked")
  .send(basket, E.Quantity({ product: "apples", by: 1 }))
  .send(basket, E.Quantity({ product: "apples", by: 1 }))
  .send(basket, E.Quantity({ product: "apples", by: 1 }))
  .send(basket, E.Quantity({ product: "pears", by: 5 }))
  .checkpoint("filled")
  .send(basket, E.Save())
  .checkpoint("saved");

/**
 * Pears restocked down to one while three are on the order: the page back in view rechecks the
 * stock, and the line comes down to one. A save asked while an earlier one is on the wire goes out
 * after it, and the order ends as the newer save.
 */
export const orderRestocked = orderStory("number-input/order-restocked")
  .send(basket, E.Add({ product: "pears" }))
  .send(basket, E.Quantity({ product: "pears", by: 3 }))
  .world(Orders.save.hold())
  .send(basket, E.Save())
  .world(Orders.restock({ product: "pears", left: 1 }))
  .send(basket, E.Recheck())
  .send(basket, E.Add({ product: "apples" }))
  .checkpoint("restocked")
  .send(basket, E.Save())
  .world(Orders.save.release())
  .checkpoint("saved");

/**
 * Sixty-four products on one order, its most, none of them stocked, each stepped up and down at
 * once, a millisecond apart: every line ends at zero, its stock, a sixty-fifth is refused, and one
 * save holds them all.
 */
export const orderMany = Array.from({ length: MOST_LINES }, (_, n) => `p${String(n)}`)
  .reduce(
    (story, product) =>
      story
        .send(basket, E.Add({ product }))
        .send(basket, E.Quantity({ product, by: 2 }))
        .send(basket, E.Quantity({ product, by: -1 }))
        .advance(Duration.millis(1)),
    orderStory("number-input/load-order-many"),
  )
  .send(basket, E.Add({ product: "one too many" }))
  .send(basket, E.Save())
  .checkpoint("saved");

/**
 * Pears added while the stock service is slow: a change before their stock is read is refused, and
 * one after it lands within it.
 */
export const orderUnstocked = orderStory("number-input/order-unstocked")
  .world(Orders.stock.hold())
  .send(basket, E.Add({ product: "pears" }))
  .send(basket, E.Quantity({ product: "pears", by: 5 }))
  .world(Orders.stock.release())
  .send(basket, E.Quantity({ product: "pears", by: 5 }))
  .checkpoint("stocked");

/**
 * The page closed while a save is on the wire, and the store refuses the closing write: the close
 * ends at the refusal, and the save ends there as unknown, never left without an ending.
 */
export const orderClosedRefused = orderStory("number-input/order-closed-refused")
  .send(basket, E.Add({ product: "pears" }))
  .world(Orders.save.hold())
  .send(basket, E.Save())
  .world(Fake.storage.refuse())
  .disposeRuntime()
  .world(Orders.save.release())
  .checkpoint("closed");

/**
 * Every Story of the order form, by name.
 */
export const orderStories = {
  orderUsual,
  orderRestocked,
  orderMany,
  orderUnstocked,
  orderClosedRefused,
};
