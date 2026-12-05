import type { AnyDefinition } from "../definition.ts";
import type { JsonRecord } from "./trace-event-types.ts";
import type { TraceView } from "./trace-view.ts";

/**
 * Live actor snapshot summarized at checkpoints and hydration boundaries.
 */
export type ActorSnapshotLabel = {
  readonly actor: string;
  readonly state: string;
};

/**
 * Hydration merge summary recorded at a `hydrate` step.
 */
export type HydrateSummary = {
  readonly actor: string;
  readonly state: string;
  readonly kept: ReadonlyArray<readonly [string, JsonRecord[string]]>;
};

export type EndedCorrelation = {
  readonly server: string;
  readonly endpoint: string;
  readonly dropped: boolean;
  readonly deliveredEvent: string;
};

/**
 * Non-serialized run-wide metadata attached internally to a {@link TraceView} so text renderers
 * retain reload, timer, checkpoint, and cross-step resolution context even when steps are filtered.
 */
export type TraceMeta = {
  readonly incarnationOrigins: ReadonlyMap<number, "fresh" | "restored">;
  readonly unknownSettledSteps: ReadonlyMap<number, number>;
  readonly timerDueAtFire: ReadonlyMap<number, number>;
  readonly deniedStates: ReadonlyMap<number, string>;
  readonly endedElapsedMs: ReadonlyMap<number, number>;
  readonly endedCorrelation: ReadonlyMap<number, EndedCorrelation>;
  readonly checkpointActors: ReadonlyMap<number, ReadonlyArray<ActorSnapshotLabel>>;
  readonly hydrateSummaries: ReadonlyMap<number, ReadonlyArray<HydrateSummary>>;
  readonly reloadNextTab: ReadonlyMap<number, string>;
};

const EMPTY_META: TraceMeta = {
  incarnationOrigins: new Map(),
  unknownSettledSteps: new Map(),
  timerDueAtFire: new Map(),
  deniedStates: new Map(),
  endedElapsedMs: new Map(),
  endedCorrelation: new Map(),
  checkpointActors: new Map(),
  hydrateSummaries: new Map(),
  reloadNextTab: new Map(),
};

type ViewRef = { readonly summary: { readonly story: string } };

const metaByView = new WeakMap<ViewRef, TraceMeta>();

/**
 * Attaches internal text-rendering metadata to a projected {@link TraceView}.
 */
export const attachTraceMeta = <
  N extends string,
  D extends AnyDefinition,
  F extends boolean,
  A extends boolean,
>(
  view: TraceView<N, D, F, A>,
  meta: TraceMeta,
) => {
  metaByView.set(view, meta);

  return view;
};

/**
 * Reads internal text-rendering metadata attached to a {@link TraceView}, or empty defaults when
 * none was recorded (for example synthetic views).
 */
export const traceMetaOf = <
  N extends string,
  D extends AnyDefinition,
  F extends boolean,
  A extends boolean,
>(
  view: TraceView<N, D, F, A>,
) => metaByView.get(view) ?? EMPTY_META;

export { buildTraceMeta } from "./trace-meta-collect.ts";
