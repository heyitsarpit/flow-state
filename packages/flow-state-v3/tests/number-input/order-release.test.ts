import { describe, expect, it } from "vite-plus/test";
import {
  editedBasket,
  orderEditedOver,
} from "../../fixtures/number-input/pending/order-release.ts";
import { orderStories } from "../../fixtures/number-input/pending/order-stories.ts";
import { reportsWithReasons } from "../restore/opens.ts";
import { played } from "../rules/played.ts";

// The order form across a second release that reorders a field, removes one and adds one.
// Expected results: Records R7's reference table, memory row (reordered fields read as saved, a
// field the build lacks is dropped and reported FieldDropped, one the record lacks starts at its
// initial) and I14.

const ORDER = 'actor/Number/OrderForm/{"order":"o-1"}';

describe("an order across a definition edit (Records R7)", () => {
  it.fails("Records R7: the lines read as saved, the removed stock is dropped and reported, and the note starts empty", async () => {
    const first = await played(orderStories.orderUsual);
    const run = await played(orderEditedOver(first.checkpoints.saved.records.stored));

    expect(run.checkpoints.restored.read(editedBasket)?.memory).toEqual({
      lines: [
        { product: "apples", quantity: 3 },
        { product: "pears", quantity: 3 },
      ],
      order: "o-1",
      note: "",
    });
    expect(
      reportsWithReasons(run, 2)
        .filter((r) => r.code === "FieldDropped" && r.record === ORDER)
        .map((r) => r.reason.includes("left")),
    ).toEqual([true]);
    expect(run.checkpoints.noted.read(editedBasket)?.memory.note).toBe("Leave at the door");
  });
});
