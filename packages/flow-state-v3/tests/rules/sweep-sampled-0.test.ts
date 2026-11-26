import { describe } from "vite-plus/test";
import { LIMITS } from "../limits.ts";
import { sweepShard } from "./shards.ts";

describe("the reload sweeps at sampled positions, shard 0 of 2", () => {
  sweepShard("sampled", 0, 2, LIMITS.reloadSweep);
});
