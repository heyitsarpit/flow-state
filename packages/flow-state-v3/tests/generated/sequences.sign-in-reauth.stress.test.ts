import { describe } from "vite-plus/test";
import { deepShard } from "./sequences.ts";

// The pair sweep's lifecycle sequences of sign-in-reauth at its stress depth (Records R13, I4, I20).
describe("the pair sweep's lifecycle sequences: sign-in-reauth", () => {
  deepShard("sign-in-reauth");
});
