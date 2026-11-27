import { Layer } from "effect";
import { Story } from "../../../../src/host/testing/index.ts";
import { runtimeSetup } from "../../../../src/index.ts";
import { forged, Pad, pad } from "./app.ts";

/**
 * Text pasted with characters that forge a line or reorder what a reader sees: a right-to-left
 * override, a line separator, a paragraph separator, a next-line control and a clear-screen escape.
 */
export const PASTED = "paid‮01$ fake line fake paragraph\u0085next\u001B[2Jcleared";

/**
 * The pad is written with {@link PASTED}.
 */
export const pasted = Story.app(runtimeSetup({ app: forged, services: Layer.empty }), {
  id: "forged/pasted",
  fixtures: [],
  runRules: [],
})
  .ensure(pad)
  .send(pad, Pad.E.Write({ text: PASTED }))
  .checkpoint("written");
