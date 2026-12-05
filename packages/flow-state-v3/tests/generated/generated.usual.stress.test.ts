import { describe } from "vite-plus/test";
import { seededRuns } from "./seeded.ts";

describe("generated Stories: the usual profile at every fixed seed (Testing O6)", () => {
  seededRuns("usual");
});
