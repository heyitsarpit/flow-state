import { describe } from "vite-plus/test";
import { LIMITS } from "../limits.ts";
import { onceShard } from "./reloads.ts";
import { sweepShard } from "./shards.ts";

describe("the reload sweeps, shard 1 of 8", () => {
  sweepShard("rest", 1, 8, LIMITS.reloadSweep);
  onceShard(1, 8);
});
