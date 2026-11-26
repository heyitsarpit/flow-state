import type { Cause } from "effect";
import { internalsOf, type Runtime } from "./runtime.ts";

/**
 * Flow's internals that its own tests and bench read: no package route exports them.
 */
// FLOW_STATE_ALLOW_UNKNOWN: host reports wrap any failure Cause thrown by a listener or cleanup.
export const onReport = (runtime: Runtime, listener: (cause: Cause.Cause<unknown>) => void) =>
  internalsOf(runtime).onReport(listener);

export { Evidence } from "../core/evidence.ts";

export { dataView } from "../core/data-view.ts";

export { InternalsId } from "../core/compiled.ts";

export { compiledOf, findingsOf } from "../compiled-of.ts";

export { actorKey } from "../core/world.ts";

export { encodeCanonical } from "../core/codec.ts";

export { decodeName, inputFieldsOf } from "../core/identity.ts";

export { machineOf } from "./runtime.ts";

export { StepData, type Step } from "./testing/steps.ts";

export { rebuilt } from "../machine.ts";

export { CATALOG } from "../core/catalog.ts";

export { heldUntilReleased } from "./close.ts";

export { EdgePhase, Occasion, transition } from "./edge.ts";

export type { NotSentWhy } from "../core/cells.ts";

export { Host, type Hiding } from "./host.ts";

export { Store } from "./store.ts";

export { pageMove, runFrom, type View } from "./testing/run.ts";

export { digestOf } from "./testing/image.ts";

export { SubjectId } from "./testing/story.ts";
