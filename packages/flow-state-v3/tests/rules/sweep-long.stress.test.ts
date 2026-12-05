import { describe } from "vite-plus/test";
import { LIMITS } from "../limits.ts";
import { sweepShard } from "./shards.ts";

describe("the reload sweeps of the long Stories, at every position", () => {
  sweepShard("long", 0, 1, LIMITS.stressReloadSweep);
});
