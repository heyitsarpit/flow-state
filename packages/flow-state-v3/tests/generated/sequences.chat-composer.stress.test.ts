import { describe } from "vite-plus/test";
import { deepShard } from "./sequences.ts";

// The pair sweep's lifecycle sequences of chat-composer at its stress depth (Records R13, I4, I20).
describe("the pair sweep's lifecycle sequences: chat-composer", () => {
  deepShard("chat-composer");
});
