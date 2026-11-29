import type { Runtime } from "./runtime.ts";
import { internalsOf } from "./runtime.ts";
import type { App } from "./setup.ts";
import { nameLiveRuntime, type Surface } from "./surface.ts";

/**
 * A live Runtime's Surface: its actors are the Runtime's own and their sends run.
 *
 * **When to use**
 *
 * To mount a raw DOM screen with `connect`, or to hand a `FlowProvider` its Runtime as a Surface;
 * `observe` reads its declarations from `flow-state/testing`.
 *
 * **Details**
 *
 * One Surface per Runtime: two calls return the same one. It registers declarations only while an
 * observer is attached.
 */
// RETURN_TYPE: a Surface, its core kept private.
export const surfaceOf = <R, A extends App>(runtime: Runtime<R, A>): Surface =>
  nameLiveRuntime(internalsOf(runtime).driver, {
    runtime,
    ensureActor: (ref) => runtime.ensureActor(ref),
  }).surface;
