import type { EntryTable } from "./entries.ts";
import { type Data, Option, Predicate, type Result } from "effect";
import { Operation, operationOf } from "../core/compiled.ts";
import type { Evidence } from "../core/evidence.ts";
import { laneKeyText } from "../core/lane-moves.ts";
import { type Life, lifecycleOf } from "../core/life.ts";
import type { Delivery } from "../core/ledger.ts";
import type { Channel } from "../core/vocabulary.ts";
import {
  type ActorKey,
  actorKey,
  type AttemptId,
  type Lane,
  type Phase,
  type Use,
} from "../core/world.ts";
import { Alarm } from "../core/alarms.ts";
import { isInFlight } from "../core/tx.ts";
import type { Driver } from "./driver.ts";
import { Model } from "./inspect-model.ts";
import type { Trace } from "./trace-record.ts";
import { defect } from "../core/defect.ts";
import type { Diagnostic, FlowError } from "../error.ts";
import type { JsonValue } from "./trace-sanitize.ts";
import { door } from "../entry.ts";
import type { BoundKeyedBy } from "../contract.ts";
import type { AnyDefinition } from "../definition.ts";
import type { Parts } from "../derive.ts";
import {
  type App,
  type DefsOf,
  internalsOf,
  type Runtime,
  isRuntime,
  type Snapshot,
  snapshotOf,
} from "./runtime.ts";

/**
 * One record an inspector sink receives: an evidence record with its Runtime-wide sequence, the
 * mark of what a late sink missed, the redacted cut a late sink starts from, or the diagnostic of
 * another sink that failed (no sequence of its own: `after` names the record whose delivery threw).
 *
 * **Details**
 *
 * Every value a record carries is redacted: a sensitive value is `hmac:` plus 64 hex characters.
 */
export type InspectorRecord = Data.TaggedEnum<{
  Evidence: { sequence: number; evidence: DigestedEvidence };
  Missed: { through: number };
  Snapshot: { sequence: number; cut: Digested };
  SinkFailed: { after: number; diagnostic: Diagnostic };
}>;

/**
 * A value as it leaves the process: plain JSON, each sensitive value a `hmac:` digest.
 */
export type Digested = { readonly [field: string]: JsonValue };

/**
 * An evidence record as it leaves the process: its tag, and its fields as {@link Digested} data.
 */
export type DigestedEvidence = { readonly _tag: Evidence["_tag"] } & Digested;

/**
 * A bounded buffer of a Runtime's inspector records.
 *
 * **Details**
 *
 * `snapshot()` returns the newest `capacity` records in sequence order; overflow drops the oldest.
 * `clear()` empties the window and keeps the sequence. `drain()` resolves once every record
 * accepted when it was called is in the window; `dispose()` does the same, then detaches.
 */
export type InspectorBuffer = {
  readonly drain: () => Promise<void>;
  readonly dispose: () => Promise<void>;
  readonly snapshot: () => { readonly records: ReadonlyArray<InspectorRecord> };
  readonly clear: () => void;
};

/**
 * What `attachInspector` accepts beside a callback: a bounded buffer's capacity, or the default.
 */
export type InspectorOptions = {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word `{ capacity? }`
  readonly capacity?: number;
};

type AttachInspector = {
  (runtime: Runtime, callback: (evidence: Evidence) => void): { readonly dispose: () => void };
  (runtime: Runtime, options: InspectorOptions): InspectorBuffer;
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
 * Each record is passed after the publication it describes. A callback that throws detaches
 * itself. `dispose` detaches the callback. Passing `{ capacity? }` returns an
 * {@link InspectorBuffer}.
 *
 * **Gotchas**
 *
 * - This build delivers records synchronously at the end of each step, not on a later task.
 */
export const attachInspector = door<AttachInspector>(
  "attachInspector",
  (runtime: Runtime, sink: ((evidence: Evidence) => void) | InspectorOptions) =>
    Predicate.isFunction(sink)
      ? { dispose: internalsOf(runtime).attach(sink) }
      : defect("attachInspector(runtime, { capacity }) is not built"),
);

export type { Evidence };

export type { EvidenceOf, LaneFact, ReportCode } from "../core/evidence.ts";

export type { ActorKey, AttemptId, Use } from "../core/world.ts";

export type { Channel } from "../core/vocabulary.ts";

/**
 * A write lane head's phase, as the cut's `phase` names it.
 */
export type PhaseTag = Phase["_tag"];

/**
 * One read of a Runtime's state, as plain data: every live actor's snapshot, each write lane,
 * each owed ending, each armed timer, the uses of each identity and the lifecycle.
 *
 * **Details**
 *
 * Actors are named by their stored key (machine, then name). A lane's `operation` is the
 * definition's operation name, `contract` its contract's id, `state` InFlight or Held (an Idle lane
 * is not listed), `phase` its head's phase tag, `key` its key text (none for an unkeyed operation)
 * and `retryCount` its head's re-sends. An owed row's `delivery` is its delivery tag. A timer's
 * `dueAt` is known for a schedule only. `lifecycle` is the Runtime's life: Inert, Booting, Open, Failed, Disposing, Disposed or
 * Stopped.
 * `Ds` is the Runtime's app's definitions: snapshots and operation names are theirs.
 */
export type RuntimeCut<Ds extends AnyDefinition = AnyDefinition> = {
  readonly actors: ReadonlyArray<{ readonly actor: ActorKey; readonly snapshot: SnapshotOf<Ds> }>;
  readonly lanes: ReadonlyArray<{
    readonly actor: ActorKey;
    readonly operation: OperationOf<Ds>;
    readonly contract: string;
    readonly state: "InFlight" | "Held";
    readonly key: Option.Option<string>;
    readonly attempt: AttemptId;
    // What the server keys the head's sends by: its Attempt's id, or the values of the input
    // fields its contract declares as its idempotency.
    readonly keyedBy: ReadonlyArray<KeyedByIn<Ds>>;
    readonly phase: Phase["_tag"];
    readonly retryCount: number;
  }>;
  readonly owed: ReadonlyArray<{
    readonly actor: ActorKey;
    readonly operation: OperationOf<Ds>;
    readonly attempt: Option.Option<AttemptId>;
    readonly channel: Channel;
    readonly reason: string;
    readonly delivery: Delivery["_tag"];
  }>;
  readonly timers: ReadonlyArray<{
    readonly kind: Alarm["_tag"];
    readonly actor: Option.Option<ActorKey>;
    readonly dueAt: Option.Option<number>;
  }>;
  readonly uses: ReadonlyArray<{ readonly actor: ActorKey; readonly uses: ReadonlyArray<Use> }>;
  // Each lazy entry of the app and whether this Runtime has adopted it; eager entries are not listed.
  readonly lazyEntries: ReadonlyArray<{
    readonly id: string;
    readonly state: "Inactive" | "Adopted";
  }>;
  readonly lifecycle: Life["_tag"];
};

// One snapshot of any of the app's definitions.
type SnapshotOf<Ds extends AnyDefinition> = Ds extends AnyDefinition ? Snapshot<Ds> : never;

/**
 * An operation name of any of the app's definitions.
 */
export type OperationOf<Ds extends AnyDefinition> = Ds extends AnyDefinition
  ? keyof Parts<Ds>["Operations"] & string
  : never;

// FLOW_STATE_ALLOW_UNKNOWN: erased AnyDefinition exposes unknown keyedBy elements.
type KeyedByIn<Ds extends AnyDefinition> = Parts<Ds>["Tree"] extends
  | readonly []
  | readonly [unknown, ...ReadonlyArray<unknown>]
  ? Ds extends AnyDefinition
    ? {
        readonly [K in keyof Parts<Ds>["Operations"]]: Parts<Ds>["Operations"][K] extends {
          readonly kind: "write";
        }
          ? BoundKeyedBy<Parts<Ds>["Operations"][K]>
          : never;
      }[keyof Parts<Ds>["Operations"]]
    : never
  : unknown;

const contractOf = (driver: Driver, machine: string, operation: string) =>
  Option.match(operationOf(driver.machines, machine, operation), {
    onNone: () => operation,
    onSome: (op) => op.contract,
  });

// What the server keys a lane's head by, as its write's contract declares it.
const keyedByOf = (driver: Driver, lane: Lane) =>
  Option.match(
    Option.filter(
      operationOf(driver.machines, lane.actor.machine, lane.operation),
      Operation.$is("Write"),
    ),
    {
      onNone: () => [lane.head.id],
      onSome: (op) =>
        op.idempotency === "attempt"
          ? [lane.head.id]
          : op.idempotency.map((field) => lane.head.input[field]),
    },
  );

// RETURN_TYPE: the exported RuntimeCut contract.
const cutOf = (driver: Driver, entries: EntryTable): RuntimeCut => {
  const world = driver.world();

  const actorOf = (alarm: Alarm) =>
    Alarm.$match(alarm, {
      Schedule: ({ actor }) => Option.some(actorKey(actor)),
      Grace: ({ actor }) => Option.some(actorKey(actor)),
      Silent: () => Option.none<ActorKey>(),
      Bound: () => Option.none<ActorKey>(),
      Release: () => Option.none<ActorKey>(),
      Collect: () => Option.none<ActorKey>(),
      CollectEntity: () => Option.none<ActorKey>(),
      ProviderGrace: () => Option.none<ActorKey>(),
      StreamIdle: ({ actor }) => Option.map(actor, actorKey),
      StreamReconnect: ({ actor }) => Option.map(actor, actorKey),
    });

  return {
    actors: [...world.incarnations.values()].flatMap((live) =>
      Option.toArray(
        Option.map(snapshotOf(driver, live.actor), (snapshot) => ({
          actor: actorKey(live.actor),
          snapshot,
        })),
      ),
    ),
    lanes: [...world.lanes.values()].map((lane) => ({
      actor: actorKey(lane.actor),
      operation: lane.operation,
      contract: contractOf(driver, lane.actor.machine, lane.operation),
      state: isInFlight(lane) ? "InFlight" : "Held",
      key: laneKeyText(driver.machines, lane),
      attempt: lane.head.id,
      keyedBy: keyedByOf(driver, lane),
      phase: lane.head.phase._tag,
      retryCount: lane.head.retryCount,
    })),
    owed: [...world.owed.values()].flat().map((row) => ({
      actor: actorKey(row.actor),
      operation: row.operation,
      attempt: row.attempt,
      channel: row.channel,
      reason: row.reason,
      delivery: row.delivery._tag,
    })),
    timers: [...world.alarms.values()].map(({ alarm, at }) => ({
      kind: alarm._tag,
      actor: actorOf(alarm),
      dueAt: Alarm.$is("Schedule")(alarm) ? Option.some(at) : Option.none<number>(),
    })),
    uses: [...world.uses].map(([actor, uses]) => ({ actor, uses })),
    lazyEntries: entries.view(),
    lifecycle: lifecycleOf(world.life),
  };
};

type Inspect = {
  <R, A extends App>(runtime: Runtime<R, A>): RuntimeCut<DefsOf<A>>;
  (app: App): Promise<Model>;
};

// Reading an app's Model, refused until it is built.
const modelOf = async (subject: App) => defect(`inspect(${subject.id}) is not built`);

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
  isRuntime(subject)
    ? cutOf(internalsOf(subject).driver, internalsOf(subject).entries)
    : modelOf(subject),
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
export const render: (model: Model, format: ModelFormat) => string = (model, format) =>
  defect(`render(${model.appId}, ${format}) is not built`);

/**
 * The formats {@link render} prints a Model in.
 */
export type ModelFormat = "text" | "json" | "mermaid";
