import { describe, expect, it } from "vite-plus/test";
import { played } from "../../rules/played.ts";
import { sweptClean } from "../../fragments.ts";
import { emitBreaches } from "../../rules/emits.ts";

// A previewed cover reprices every add-on, each telling the view once to flash its row.
// Expected results: Changes R15, R19 (a fan-out reaches copies in list order, and their emits are
// in walk order), I14.

const stories = () => import("../../../fixtures/wizard/pending/stories.ts");

describe("add-ons tell the view their price (Changes R15, R19)", () => {
  it.fails("Changes R15, R19: each preview prices the add-ons in the cover's order, and after a reverse in the new order. Wrong ending: the order they were added", async () => {
    const run = await played((await stories()).pricedStories.pricedReordered);
    expect(emitBreaches(run)).toEqual([]);
  });

  it.fails("Changes R15, R5: a preview with no add-ons tells nothing, a reload tells nothing, and the next preview tells once", async () => {
    const run = await played((await stories()).pricedStories.pricedNone);

    expect(emitBreaches(run)).toEqual([]);
  });

  it.fails("Changes I14: a reload at every step of the priced Stories breaks no run rule", async () => {
    await sweptClean(Object.values((await stories()).pricedStories));
  });
});
