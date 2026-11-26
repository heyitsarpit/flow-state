import { describe } from "vite-plus/test";
import { LIMITS } from "../limits.ts";
import { sweepShard } from "./shards.ts";

describe("the reload sweeps at sampled positions, shard 1 of 2", () => {
  sweepShard("sampled", 1, 2, LIMITS.reloadSweep);
});
