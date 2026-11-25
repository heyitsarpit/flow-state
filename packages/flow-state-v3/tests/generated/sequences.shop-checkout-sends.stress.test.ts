import { describe } from "vite-plus/test";
import { deepShard } from "./sequences.ts";

// The pair sweep's lifecycle sequences of shop-checkout-sends at its stress depth (Records R13, I4, I20).
describe("the pair sweep's lifecycle sequences: shop-checkout-sends", () => {
  deepShard("shop-checkout-sends");
});
