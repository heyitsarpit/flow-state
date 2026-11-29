import type { Runtime } from "./runtime.ts";
import { internalsOf } from "./runtime.ts";
import { door } from "../entry.ts";
import { nameLiveRuntime, type Surface } from "./surface.ts";

// RETURN_TYPE: a Surface, its core kept private.
const liveSurface = <R>(runtime: Runtime<R>): Surface =>
  nameLiveRuntime(internalsOf(runtime).driver, {
    runtime,
    ensureActor: (ref) => runtime.ensureActor(ref),
  }).surface;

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
export const surfaceOf = door<typeof liveSurface>("surfaceOf", liveSurface);
