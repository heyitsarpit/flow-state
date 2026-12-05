import { describe } from "vite-plus/test";
import { depthTwoRows } from "./sequences.ts";
import { persistedPairs } from "./sweep-probes.ts";

describe("the pair sweep's depth 2 is its sequences' first depth, for every persisted fixture (Records R13)", () => {
  depthTwoRows(persistedPairs);
});
