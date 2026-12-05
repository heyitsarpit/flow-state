import { Layer } from "effect";
import { Story } from "../../../../src/host/testing/index.ts";
import { runtimeSetup } from "../../../../src/index.ts";
import { twice } from "./app.ts";

/**
 * The project's one Story: the app starts and nothing happens, so the config lists a Story.
 */
export const idle = Story.app(runtimeSetup({ app: twice, services: Layer.empty }), {
  id: "twice/idle",
  fixtures: [],
  runRules: [],
}).checkpoint("started");
