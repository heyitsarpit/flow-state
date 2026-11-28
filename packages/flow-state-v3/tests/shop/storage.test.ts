import { describe, expect, it } from "vite-plus/test";
import { Shop } from "../../fixtures/services/shop/server/shop.ts";
import { quotaAtCheckout } from "../../fixtures/shop/stories/storage.ts";
import { laneFacts, state } from "../checkout.ts";
import { played } from "../rules/played.ts";

// Step 13 in the shop (Persistence O6; Host R19): a full store refuses the payment's attempt.

describe("quota at checkout (Persistence O6; WriteAhead R13)", () => {
  it("Persistence O6 (Story of the wrong ending): a payment whose attempt the full store refused charges nothing; paid again, the card is charged once", async () => {
    const run = await played(quotaAtCheckout);
    const { full } = run.checkpoints;

    // Wrong ending: a charge sent though its attempt was never saved.
    expect(full.read(Shop.confirm)).toHaveLength(0);
    expect(state(full)).toBe("CARD");
    expect(laneFacts(run.evidence, "StorageFailure")).toBe(1);
    expect(run.checkpoints["paid again"].read(Shop.confirm)).toHaveLength(1);
  });
});
