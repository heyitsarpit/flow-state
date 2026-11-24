import { describe, expect, it } from "vite-plus/test";
import { basket } from "../../fixtures/number-input/order-app.ts";
import { Orders } from "../../fixtures/number-input/server/orders.ts";
import { LINES, orderStories } from "../../fixtures/number-input/pending/order-stories.ts";
import type { Cut } from "../../src/host/testing/index.ts";
import { sweptClean } from "../fragments.ts";
import { played } from "../rules/played.ts";

// The order form a stepper per line feeds: a shared, persisted form that reads each product's
// stock as the line's ceiling and saves the order with `latest`. Expected results: Changes R1 (one
// event, one result), the stepper's controlled value (the form applies each change it is told,
// within the stock; `Recheck` reads every line's stock again, since a read refetches only when
// asked), Operations' `latest` (a newer save replaces one still queued, never one on the wire).

const lines = (cut: Cut) => cut.read(basket)?.memory.lines;

describe("an order form fed by its steppers", () => {
  it.fails("each line's stock is its ceiling: three apples stepped up land, five pears stop at three, and the save holds both", async () => {
    const run = await played(orderStories.orderUsual);

    expect(run.checkpoints.stocked.read(basket)?.memory.left).toEqual({ apples: 12, pears: 3 });
    expect(lines(run.checkpoints.filled)).toEqual([
      { product: "apples", quantity: 3 },
      { product: "pears", quantity: 3 },
    ]);
    expect(run.checkpoints.saved.read(Orders).saved).toEqual({ "o-1": { apples: 3, pears: 3 } });
  });

  it.fails("a recheck after a restock below the line brings the line down; a save asked while one is on the wire goes out after it, and the order ends as the newer", async () => {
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

  it.fails("S2: sixty-four lines with no stock each end at zero, and one save holds them all", async () => {
    const run = await played(orderStories.orderMany);

    expect(lines(run.checkpoints.saved)).toHaveLength(LINES);
    expect(lines(run.checkpoints.saved)?.every((l) => l.quantity === 0)).toBe(true);
  });

  it.fails("Changes I14: a reload at every step of the order Stories breaks no run rule", async () => {
    await sweptClean([orderStories.orderUsual, orderStories.orderRestocked]);
  });
});
