import { Option } from "effect";
import { door } from "../entry.ts";
import { cutOf, type RuntimeCut } from "./inspect-cut.ts";
import { Model } from "./inspect-model.ts";
import { modelOf } from "./inspect-read.ts";
import { renderModel } from "./inspect-render.ts";
import { type App, type DefsOf, isRuntime, type Runtime } from "./runtime.ts";
import { traceTools, type TraceTools } from "./trace-projections.ts";

export {
  attachInspector,
  type Digested,
  type DigestedEvidence,
  type InspectorAttachment,
  type InspectorBuffer,
  type InspectorOptions,
  type InspectorRecord,
} from "./inspect-attach.ts";

export type { Evidence } from "../core/evidence.ts";

export type { EvidenceOf, LaneFact, ReportCode } from "../core/evidence.ts";

export type { ActorKey, AttemptId, Use } from "../core/world.ts";

export type { Channel } from "../core/vocabulary.ts";

export type { CutSchedule, CutWork, OperationOf, PhaseTag, RuntimeCut } from "./inspect-cut.ts";

type Inspect = {
  <R, A extends App>(runtime: Runtime<R, A>): RuntimeCut<DefsOf<A>>;
  (app: App): Promise<Model>;
};

/**
 * Reads a Runtime's state as a {@link RuntimeCut}, or an app's structure as a {@link Model}.
 *
 * **When to use**
 *
 * In development tools and tests, to read what no public snapshot shows: lane states, owed rows,
 * timers, uses and the lifecycle; or how an app is built, without running it.
 *
 * **Details**
 *
 * On a Runtime it is synchronous and passive: it reads the last committed state, starts no work,
 * touches no storage and emits no evidence; two reads at one point are equal. It works on a
 * constructed, ready, disposing or disposed Runtime. On an app it loads every lazy entry and runs
 * no machine code.
 *
 * **Gotchas**
 *
 * - A batch out is the persistence edge's, not the Runtime's state, so the cut does not show it.
 * - On an app whose machines include an inline function guard, `inspect(app)` rejects with
 *   `TypeFactsUnavailable` because runtime inspection has no compile-time type facts; use
 *   `flow graph` or `flow explain` to inspect models and denial codes with type facts.
 */
export const inspect = door<Inspect>("inspect", (subject: Runtime | App) =>
  isRuntime(subject) ? cutOf(subject) : modelOf(subject, { facts: Option.none(), lenient: false }),
);

export { Model };

export type {
  TraceComparison,
  TraceCoverage,
  TraceFilters,
  TraceSections,
  TraceSummary,
  TraceTools,
} from "./trace-projections.ts";

/**
 * Exports, imports and projects Story Traces.
 *
 * **When to use**
 *
 * To keep a Story run's evidence as a file, read it back, and compare or measure runs.
 *
 * **Details**
 *
 * `export` returns the canonical bytes of the redacted Trace; `import` validates bytes and returns
 * the Trace, or throws the one FlowError that refused them. Both are synchronous and need no App.
 * Projections read Traces and run no application code: `sections` the closed list of sections,
 * `summary` counts and each actor's timeline, `compare` the first fact that differs (or
 * `ArtifactIdentityMismatch` across apps), `coverage` what a Model declares and no Trace exercised.
 *
 * **Gotchas**
 *
 * - An imported Trace is for export and the projections; printing one is not supported.
 */
export const trace: TraceTools = traceTools;

/**
 * Prints a Model as text, its canonical JSON or Mermaid.
 *
 * **When to use**
 *
 * To show an app's structure to a person, a tool or a diagram renderer.
 *
 * **Details**
 *
 * Synchronous and deterministic: equal Models give equal text.
 */
export const render: (model: Model, format: ModelFormat) => string = renderModel;

/**
 * The formats {@link render} prints a Model in.
 */
export type ModelFormat = "text" | "json" | "mermaid";
