import type { Cause } from "effect";
import type { Evidence } from "../core/evidence.ts";
import type { Values } from "../core/compiled.ts";
import type { StreamTarget } from "../core/stream-world.ts";
import { actorKey } from "../core/world.ts";
import type { App } from "./setup.ts";
import { peekSetupEntry } from "./owners/react-pool.ts";
import { actorIdOf, type ActorRef } from "./refs.ts";
import { buildRuntime, internalsOf, type Runtime, type RuntimeSetup } from "./runtime.ts";

/**
 * Flow's internals that its own tests and bench read: no package route exports them.
 */
// FLOW_STATE_ALLOW_UNKNOWN: host reports wrap any failure Cause thrown by a listener or cleanup.
export const onReport = (runtime: Runtime, listener: (cause: Cause.Cause<unknown>) => void) =>
  internalsOf(runtime).onReport(listener);

export { Evidence, StepShown } from "../core/evidence.ts";

/**
 * Hears each evidence record of a Runtime raw, in order, as it is accepted: the hook Flow's own
 * tests and bench read. The public `attachInspector` delivers redacted records on a later task.
 */
export const onEvidence = (runtime: Runtime, listener: (evidence: Evidence) => void) => ({
  dispose: internalsOf(runtime).attach((evidence) => listener(evidence)),
});

/**
 * Holds a Runtime's admission, as a Story's `together` holds a page: every input queues and none
 * runs until the returned admit, which runs them in arrival order.
 */
export const holdAdmission = (runtime: Runtime) => {
  const { driver } = internalsOf(runtime);
  driver.hold();

  return driver.admit;
};

export { dataView } from "../core/data-view.ts";

export { InternalsId, Operation } from "../core/compiled.ts";

export { compiledOf, findingsOf } from "../compiled-of.ts";

export { actorKey } from "../core/world.ts";

export { encodeCanonical } from "../core/codec.ts";

export { decodeName, inputFieldsOf } from "../core/identity.ts";

export { machineOf } from "./runtime.ts";

export { isStoryFault } from "./story-faults.ts";

export { StepData, StreamWord, WorldWord, type Step } from "./trace-steps.ts";

export { PartCause } from "../core/walk-types.ts";

export { CellOutcome } from "./testing/sweep.ts";

export { rebuilt } from "../machine.ts";

export { CATALOG } from "../core/catalog.ts";

export { applyHydration } from "./hydrate.ts";

export { payloadIdOf } from "./hydration-envelope.ts";

export { fieldsOf, holdsSensitive, sensitiveStream } from "./sensitive.ts";

export { inspectWith, typeFactsOf } from "./inspect-facts.ts";

export type { TypeFacts } from "./inspect-facts.ts";

export { heldUntilReleased } from "./close.ts";

export { EdgePhase, Occasion, transition } from "./edge.ts";

export type { NotSentWhy } from "../core/cells.ts";

export { buildRuntime };

export { ConnectionRestored, Host, PageResume, type Hiding } from "./host.ts";

export { Store } from "./store.ts";

export { StreamTarget } from "../core/stream-world.ts";

export { isWriteRow } from "../core/rows.ts";

export { pageMove, runFrom, type View } from "./testing/run.ts";

export { tabClock } from "./testing/clock.ts";

export { TraceRecord } from "./trace-record.ts";

export { digestOf } from "./testing/image.ts";

export { SubjectId } from "./testing/story.ts";

/**
 * Opens an Entity Store listener stream inside an open Runtime using a {@link StreamTarget.StoreListen}.
 */
export const openStoreListen = (
  runtime: Runtime,
  options: {
    readonly target: Extract<StreamTarget, { readonly _tag: "StoreListen" }>;
    // FLOW_STATE_ALLOW_UNKNOWN: accepts any StreamContract definition validated inside driver.
    readonly stream: unknown;
    readonly input: Values;
    // FLOW_STATE_ALLOW_UNKNOWN: batch items are the contract output the core decoded, erased here.
    readonly onBatch: (items: ReadonlyArray<unknown>) => void;
    readonly onGap: (reason: string) => void;
  },
) =>
  internalsOf(runtime).driver.openStoreListen({
    target: options.target,
    stream: options.stream,
    input: options.input,
    callbacks: {
      onBatch: options.onBatch,
      onGap: options.onGap,
    },
  });

export { compareEntityVersion } from "../core/entity-version.ts";

export { evalWhereOf as evalWhere } from "./entity-internals.ts";

export { browserPlatform } from "./platform/browser.ts";

/**
 * Whether the live Runtime the providers of `setup` share holds an incarnation of `ref`'s
 * identity: how a test over a page that builds its own provider sees an actor end.
 */
export const setupHolds = <R, A extends App>(setup: RuntimeSetup<R, A>, ref: ActorRef) =>
  peekSetupEntry(setup)
    .internals.driver.world()
    .incarnations.has(actorKey(actorIdOf(ref)));

/**
 * Whether a Runtime's driver is idle: no input waits and no mail is owed, so its last
 * publication shows every turn made so far.
 */
export const driverIdle = (runtime: Runtime) => {
  const { driver } = internalsOf(runtime);

  return !driver.pending() && driver.world().mail.size === 0;
};
