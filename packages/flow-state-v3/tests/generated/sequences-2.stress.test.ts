import { describe } from "vite-plus/test";
import { deepShard } from "./sequences.ts";

// The pair sweep's sequences at the stress tier's depth (Records R13, I4, I20), shard 2 of 8.
describe("the pair sweep's lifecycle sequences, shard 2 of 8", () => {
  deepShard(2);
});
