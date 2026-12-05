import { describe } from "vite-plus/test";
import { LIMITS } from "../limits.ts";
import { sweepShard } from "./shards.ts";

describe("the reload sweep, stress unattached shard 0 of 4", () => {
  sweepShard("stress", 0, 4, LIMITS.stressReloadSweep, ["unattached"]);
});
