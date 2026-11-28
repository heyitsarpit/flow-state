import { describe, expect, it } from "vite-plus/test";
import { Evidence } from "../../src/host/internals.ts";
import { basket } from "../../fixtures/number-input/order-app.ts";
import { Orders } from "../../fixtures/number-input/server/orders.ts";
import { MOST_LINES, OrderForm } from "../../fixtures/number-input/machines/order-form.ts";
import { orderStories } from "../../fixtures/number-input/stories/orders.ts";
import { type Cut, evidenceOf } from "../../src/host/testing/index.ts";
import { sweptClean } from "../fragments.ts";
import { played } from "../rules/played.ts";

// The order form a stepper per line feeds: a shared, persisted form that reads each product's
// stock as the line's ceiling and saves the order with `latest`. Expected results: Changes R1 (one
// event, one result), the stepper's controlled value (the form applies each change it is told,
// within the stock; `Recheck` reads every line's stock again, since a read refetches only when
// asked), Operations' `latest` (a newer save replaces one still queued, never one on the wire).

const lines = (cut: Cut) => cut.read(basket)?.memory.lines;

describe("an order form fed by its steppers", () => {
  it("each line's stock is its ceiling: three apples stepped up land, five pears stop at three, and the save holds both", async () => {
    const run = await played(orderStories.orderUsual);

    expect(run.checkpoints.stocked.read(basket)?.memory.left).toEqual({ apples: 12, pears: 3 });
    expect(lines(run.checkpoints.filled)).toEqual([
      { product: "apples", quantity: 3 },
      { product: "pears", quantity: 3 },
    ]);
    expect(run.checkpoints.saved.read(Orders).saved).toEqual({ "o-1": { apples: 3, pears: 3 } });
  });

  it("a recheck after a restock below the line brings the line down; a save asked while one is on the wire goes out after it, and the order ends as the newer", async () => {
    const run = await played(orderStories.orderRestocked);

    expect(lines(run.checkpoints.restocked)).toEqual([
      { product: "pears", quantity: 1 },
      { product: "apples", quantity: 0 },
    ]);
    expect(run.checkpoints.saved.read(Orders.save).map((c) => [c.input.lines, c.status])).toEqual([
      [{ pears: 3 }, "answered"],
      [{ pears: 1, apples: 0 }, "answered"],
    ]);
    expect(run.checkpoints.saved.read(Orders).saved).toEqual({ "o-1": { pears: 1, apples: 0 } });
  });

  it("S2: sixty-four lines, the most, with no stock each end at zero, a sixty-fifth is refused, and one save holds them all", async () => {
    const run = await played(orderStories.orderMany);

    expect(lines(run.checkpoints.saved)).toHaveLength(MOST_LINES);
    expect(lines(run.checkpoints.saved)?.every((l) => l.quantity === 0)).toBe(true);
    expect(evidenceOf(run, OrderForm.E.Add).filter(Evidence.$is("Denied"))).toHaveLength(1);
  });

  it("a change before its line's stock is read is refused, and one after lands within the stock", async () => {
    const run = await played(orderStories.orderUnstocked);

    expect(lines(run.checkpoints.stocked)).toEqual([{ product: "pears", quantity: 3 }]);
    expect(
      evidenceOf(run, OrderForm.E.Quantity).flatMap((e) =>
        Evidence.$is("Denied")(e) ? e.reasons : [],
      ),
    ).toEqual(["Unstocked"]);
  });

  it("Actors I41, I43: a save on the wire when the store refuses the disposal's write ends unknown Disposed as the disposal ends, and nothing is left on the wire", async () => {
    const run = await played(orderStories.orderClosedRefused);

    expect(
      run.evidence.flatMap((e) =>
        Evidence.$is("Ended")(e) && e.operation === "saveOrder" ? [`${e.channel} ${e.reason}`] : [],
      ),
    ).toEqual(["unknown Disposed"]);
    expect(run.checkpoints.closed.read(Orders.save).map((c) => c.status)).toEqual(["handled"]);
  });

  it("Changes I14: a reload at sampled steps of the order Stories breaks no run rule", async () => {
    await sweptClean([
      orderStories.orderUsual,
      orderStories.orderRestocked,
      orderStories.orderUnstocked,
    ]);
  });
});
