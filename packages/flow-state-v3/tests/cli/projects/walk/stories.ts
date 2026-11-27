import { Layer } from "effect";
import { Story } from "../../../../src/host/testing/index.ts";
import { runtimeSetup } from "../../../../src/index.ts";
import { walk } from "./app.ts";

/**
 * The project's one Story: the app starts and nothing happens, so the config lists a Story.
 */
export const idle = Story.app(runtimeSetup({ app: walk, services: Layer.empty }), {
  id: "walk/idle",
  fixtures: [],
  runRules: [],
}).checkpoint("started");
