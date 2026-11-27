import { Layer } from "effect";
import { Story } from "../../../../src/host/testing/index.ts";
import { runtimeSetup } from "../../../../src/index.ts";
import { errors } from "../errors/app.ts";

const setup = runtimeSetup({ app: errors, services: Layer.empty });

/**
 * A Story the app starts in.
 */
export const first = Story.app(setup, {
  id: "errors/twice",
  fixtures: [],
  runRules: [],
}).checkpoint("started");

/**
 * Another Story under the same id.
 */
export const second = Story.app(setup, {
  id: "errors/twice",
  fixtures: [],
  runRules: [],
}).checkpoint("again");
