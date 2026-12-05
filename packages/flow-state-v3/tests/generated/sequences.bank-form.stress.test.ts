import { describe } from "vite-plus/test";
import { deepShard } from "./sequences.ts";

// The pair sweep's lifecycle sequences of bank-form at its stress depth (Records R13, I4, I20).
describe("the pair sweep's lifecycle sequences: bank-form", () => {
  deepShard("bank-form");
});
