import { type Data, Option, Predicate, type Result } from "effect";
import { RuntimeDefaults } from "../core/defaults.ts";
import { type Life, lifecycleOf } from "../core/life.ts";
import { defect } from "../core/defect.ts";
import { door } from "../entry.ts";
import { flowError, type FlowError, raise } from "../error.ts";
import { cutOf, type RuntimeCut } from "./inspect-cut.ts";
import { Model } from "./inspect-model.ts";
import { modelOf } from "./inspect-read.ts";
import { renderModel } from "./inspect-render.ts";
import {
  type InspectorAttachment,
  type InspectorBuffer,
  type InspectorRecord,
  makeSinks,
  type Sinks,
} from "./inspect-sinks.ts";
import { makeRedactor } from "./redact.ts";
import { type App, type DefsOf, internalsOf, isRuntime, type Runtime } from "./runtime.ts";
import type { Trace } from "./trace-record.ts";

export type {
  Digested,
  DigestedEvidence,
  InspectorAttachment,
  InspectorBuffer,
  InspectorRecord,
} from "./inspect-sinks.ts";

/**
 * What `attachInspector` accepts beside a callback: a bounded buffer's capacity, or the default.
 */
export type InspectorOptions = {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word `{ capacity? }`
  readonly capacity?: number;
};

type AttachInspector = {
  (runtime: Runtime, callback: (record: InspectorRecord) => void): InspectorAttachment;
  (runtime: Runtime, options: InspectorOptions): InspectorBuffer;
};

// Each Runtime's sinks, made when the first one attaches.
const sinksByRuntime = new WeakMap<Runtime, Sinks>();

// Every callback ever attached (S3): one attaches to one Runtime once.
const attachedCallbacks = new WeakSet<(record: InspectorRecord) => void>();

const DISPOSING = {
  Inert: false,
  Booting: false,
  Open: false,
  Failed: false,
  Disposing: true,
  Disposed: true,
  Stopped: false,
} as const satisfies Record<Life["_tag"], boolean>;

const sinksOf = (runtime: Runtime) =>
  Option.getOrElse(Option.fromUndefinedOr(sinksByRuntime.get(runtime)), () => {
    const internals = internalsOf(runtime);

    const made = makeSinks({
      redactor: makeRedactor(internals.digestKey),
      schemas: () => internals.driver.machines,
      cut: () => cutOf(runtime),
      log: internals.evidence,
      hook: internals.attach,
      disposed: () => DISPOSING[lifecycleOf(internals.driver.world().life)],
    });

    sinksByRuntime.set(runtime, made);

    return made;
  });

const refused = (code: "InvalidInspectorCapacity" | "InspectorAlreadyAttached", name: string) =>
  raise(flowError([{ code, path: ["attachInspector"], details: { name } }]));

const bufferOf = (runtime: Runtime, capacity: number) => {
  if (!Number.isInteger(capacity) || capacity < 0)
    return refused("InvalidInspectorCapacity", String(capacity));

  const window: Array<InspectorRecord> = [];

  const attached = sinksOf(runtime).attach("buffer", (record) => {
    window.push(record);

    if (window.length > capacity) window.splice(0, window.length - capacity);
  });

  return {
    drain: attached.drain,
    dispose: attached.dispose,
    snapshot: () => ({ records: [...window] }),
    clear: () => void window.splice(0),
  } satisfies InspectorBuffer;
};

const callbackOf = (runtime: Runtime, callback: (record: InspectorRecord) => void) => {
  if (attachedCallbacks.has(callback))
    return refused("InspectorAlreadyAttached", callback.name === "" ? "callback" : callback.name);

  const attached = sinksOf(runtime).attach(
    callback.name === "" ? "callback" : callback.name,
    callback,
  );

  attachedCallbacks.add(callback);

  return attached;
};

/**
 * Attaches a callback or a bounded buffer to a Runtime's evidence.
 *
 * **When to use**
 *
 * In development tools and tests, to watch every Runtime decision in order.
 *
 * **Details**
 *
 * Each record carries the Runtime-wide sequence and is delivered on a later task, after the
 * publication it describes, redacted: a sensitive value is `hmac:` plus 64 hex characters. A sink
 * attached before `ready()` resolves sees every record from sequence 1; a later one first gets a
 * `Missed` record and a `Snapshot` of the cut. A callback that throws detaches itself, and its
 * `drain` and `dispose` reject with `InspectorSinkFailed`. Passing `{ capacity? }` returns an
 * {@link InspectorBuffer} of the newest `capacity` records, `RuntimeDefaults.inspectorCapacity` by
 * default.
 *
 * **Gotchas**
 *
 * - A callback attaches to one Runtime once; attaching it again throws `InspectorAlreadyAttached`.
 * - A capacity that is negative, fractional or not finite throws `InvalidInspectorCapacity`.
 */
export const attachInspector = door<AttachInspector>(
  "attachInspector",
  (runtime: Runtime, sink: ((record: InspectorRecord) => void) | InspectorOptions) =>
    Predicate.isFunction(sink)
      ? callbackOf(runtime, sink)
      : bufferOf(runtime, sink.capacity ?? RuntimeDefaults.inspectorCapacity),
);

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
 * - This first slice covers actors, lanes, owed endings, timers, uses, lazy entries and the
 *   lifecycle only; reading an app is not built.
 */
export const inspect = door<Inspect>("inspect", (subject: Runtime | App) =>
  isRuntime(subject) ? cutOf(subject) : modelOf(subject, { facts: Option.none(), lenient: false }),
);

export { Model };

/**
 * The answer of comparing two Traces: equal, or the first fact that differs.
 */
export type TraceComparison = Data.TaggedEnum<{ Equal: {}; Different: { fact: string } }>;

/**
 * What no given Trace exercised among a Model's declarations, each by its place.
 */
export type TraceCoverage = {
  readonly transitions: ReadonlyArray<string>;
  readonly denyCodes: ReadonlyArray<string>;
  readonly outcomes: ReadonlyArray<string>;
  readonly schedules: ReadonlyArray<string>;
  readonly sends: ReadonlyArray<string>;
};

/**
 * A Trace's counts, per-actor timeline of sequences and outcome.
 */
export type TraceSummary = {
  readonly outcome: "completed" | "failed";
  readonly counts: Readonly<Record<string, number>>;
  readonly actors: ReadonlyArray<{
    readonly actor: string;
    readonly sequences: ReadonlyArray<number>;
  }>;
};

/**
 * The closed list of a Trace's sections, each the sequences of the events it holds.
 */
export type TraceSections = {
  readonly [
    S in
      | "transitions"
      | "sends"
      | "emits"
      | "schedules"
      | "lifecycle"
      | "resources"
      | "lanes"
      | "endings"
      | "repairs"
      | "restore"
      | "hydration"
      | "adoption"
      | "diagnostics"
  ]: ReadonlyArray<number>;
};

/**
 * What a section projection keeps: each filter is data, and an omitted one keeps everything.
 */
export type TraceFilters = {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- an omitted filter keeps every actor
  readonly actor?: string;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- an omitted filter keeps every attempt
  readonly attempt?: string;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- an omitted filter keeps every read
  readonly read?: string;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- an omitted filter keeps every entity
  readonly entity?: { readonly key: string; readonly sequence: number };
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- an omitted filter keeps every event
  readonly issuesOnly?: boolean;
};

/**
 * The Trace tools: export and import, and the projections.
 */
export type TraceTools = {
  readonly export: (run: Trace) => Uint8Array;
  readonly import: (bytes: Uint8Array) => Trace;
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's filters are optional data; none keeps every event
  readonly sections: (run: Trace, filters?: TraceFilters) => TraceSections;
  readonly summary: (run: Trace) => TraceSummary;
  readonly compare: (a: Trace, b: Trace) => Result.Result<TraceComparison, FlowError>;
  readonly coverage: (model: Model, runs: ReadonlyArray<Trace>) => TraceCoverage;
};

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
 * Projections read Traces and run no application code.
 */
export const trace: TraceTools = {
  export: (run) => defect(`trace.export(${run.storyId}) is not built`),
  import: (bytes) => defect(`trace.import of ${String(bytes.length)} bytes is not built`),
  sections: (run) => defect(`trace.sections(${run.storyId}) is not built`),
  summary: (run) => defect(`trace.summary(${run.storyId}) is not built`),
  compare: (a, b) => defect(`trace.compare(${a.storyId}, ${b.storyId}) is not built`),
  coverage: (model, runs) =>
    defect(`trace.coverage(${model.appId}, ${String(runs.length)}) is not built`),
};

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
