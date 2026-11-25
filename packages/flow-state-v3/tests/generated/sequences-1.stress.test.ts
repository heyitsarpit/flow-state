import { describe } from "vite-plus/test";
import { deepShard } from "./sequences.ts";

// The pair sweep's sequences at the stress tier's depth (Records R13, I4, I20), shard 1 of 8.
describe("the pair sweep's lifecycle sequences, shard 1 of 8", () => {
  deepShard(1);
});
