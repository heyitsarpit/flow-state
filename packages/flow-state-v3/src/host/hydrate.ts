import { defect } from "../core/defect.ts";
import type { Runtime } from "./runtime.ts";
import type { Hydration } from "./server.ts";
import type { App } from "./setup.ts";

/**
 * Applies a payload to a Runtime, as a Hydrate boundary's commit does: before `ready` it is gated
 * and staged for the boot; after, it is one step. Transferred lazy entries are then loaded.
 */
// RETURN_TYPE: applying returns nothing; a gate refusal is reported or thrown.
export const applyHydration = <R, A extends App>(
  _runtime: Runtime<R, A>,
  _payload: Hydration<A>,
): void => defect("applyHydration is not built");
