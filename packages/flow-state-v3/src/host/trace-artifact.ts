import { Data, Option, Predicate, Result, Schema, SchemaIssue } from "effect";
import { decodeCanonical, writeCanonical } from "../core/codec.ts";
import { flowError, type FlowError, raise } from "../error.ts";
import type { Model } from "./inspect-model.ts";
import { isImported, markImported, redactedOf } from "./trace-redact.ts";
import type { Trace, TraceEvent } from "./trace-record.ts";
import { type JsonValue, toJsonValue } from "./trace-sanitize.ts";

const KIND = "flow-state/trace";

const VERSION = 1;

const MEMBERS = [
  "appFingerprint",
  "appId",
  "checkpoints",
  "cleanup",
  "end",
  "events",
  "failure",
  "kind",
  "outcome",
  "seed",
  "storyId",
  "version",
];

const EventDocument = Schema.Struct({
  sequence: Schema.Number,
  step: Schema.Number,
  now: Schema.Number,
  tab: Schema.Struct({ name: Schema.String, open: Schema.Number }),
  record: Schema.Record(Schema.String, Schema.Json),
});

const TraceDocument = Schema.Struct({
  kind: Schema.Literal(KIND),
  version: Schema.Literal(VERSION),
  storyId: Schema.String,
  appId: Schema.String,
  appFingerprint: Schema.String,
  seed: Schema.NullOr(Schema.Number),
  events: Schema.Array(EventDocument),
  checkpoints: Schema.Array(Schema.Struct({ name: Schema.String, sequence: Schema.Number })),
  outcome: Schema.Literals(["completed", "failed"]),
  end: Schema.NullOr(Schema.Struct({ step: Schema.Number, now: Schema.Number })),
  failure: Schema.NullOr(Schema.String),
  cleanup: Schema.Literals(["done", "failed"]),
});

type EventJson = typeof EventDocument.Type;

const refused = (
  code: "InvalidTraceRecord" | "InvalidLifecycleTransition" | "InvalidStoryEvidence",
  name: string,
) => raise(flowError([{ code, path: ["trace"], details: { name } }]));

// A record's tag, a Step's step tag and a Runtime record's evidence tag, read from its JSON.
const tagOf = (record: EventJson["record"], ...path: ReadonlyArray<string>) => {
  let at: JsonValue = record;

  for (const key of path)
    at = Predicate.isObject(at) && !Array.isArray(at) && key in at ? (at[key] ?? null) : null;

  return Predicate.isString(at) ? at : "";
};

// Each event as JSON: an imported Trace's are already; a run's are redacted, then written plain.
const eventsJson = (trace: Trace): ReadonlyArray<EventJson> =>
  isImported(trace)
    ? Schema.decodeUnknownSync(Schema.Array(EventDocument))(trace.events)
    : Schema.decodeUnknownSync(Schema.Array(EventDocument))(
        toJsonValue(redactedOf(trace).events),
      );

const documentOf = (trace: Trace) => {
  const events = eventsJson(trace);
  const shown = redactedOf(trace);

  return {
    kind: KIND,
    version: VERSION,
    storyId: shown.storyId,
    appId: shown.appId,
    appFingerprint: shown.appFingerprint,
    seed: Option.getOrNull(shown.seed),
    events,
    checkpoints: events.flatMap((event) =>
      tagOf(event.record, "_tag") === "Step" && tagOf(event.record, "step", "_tag") === "checkpoint"
        ? [{ name: tagOf(event.record, "step", "name"), sequence: event.sequence }]
        : [],
    ),
    outcome: shown.outcome,
    end: Option.getOrNull(shown.end),
    failure: Option.getOrNull(shown.failure),
    cleanup: shown.cleanup,
  } satisfies typeof TraceDocument.Encoded;
};

const encoder = new TextEncoder();

const exportTrace = (trace: Trace) =>
  encoder.encode(
    Result.getOrElse(writeCanonical(documentOf(trace), "zero"), () =>
      raise(
        flowError([
          { code: "InvariantViolation", path: ["trace.export"], details: { name: trace.storyId } },
        ]),
      ),
    ),
  );

const codecMalformed = (reason: string, at: string) =>
  raise(
    flowError([
      {
        code: "CodecMalformed",
        path: ["trace.import"],
        // SAFETY: every reason the codec names is one of the catalog's nine for this code.
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the codec's reasons are the catalog's
        details: { reason: reason as "json", other: at },
      },
    ]),
  );

const textOf = (bytes: Uint8Array) => {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return codecMalformed("utf8", "$");

  return Result.getOrElse(
    Result.try(() => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)),
    () => codecMalformed("utf8", "$"),
  );
};

// The document's members, checked as the import's table says, in order.
const checked = (json: Schema.Json) => {
  if (!Predicate.isObject(json) || Array.isArray(json))
    return refused("InvalidTraceRecord", "the document is not an object");

  const members = Object.keys(json).toSorted();

  if (members.join(",") !== MEMBERS.join(","))
    return refused("InvalidTraceRecord", `members ${members.join(", ")}`);

  if (json["kind"] !== KIND || json["version"] !== VERSION)
    return refused("InvalidTraceRecord", "kind or version");

  return Result.getOrElse(Schema.decodeUnknownResult(TraceDocument)(json), (issue) =>
    raise(
      flowError([
        {
          code: "CodecSchemaMismatch",
          path: ["trace.import"],
          details: {
            name: SchemaIssue.makeFormatterDefault()(issue.issue),
            other: "$",
          },
        },
      ]),
    ),
  );
};

const FINGERPRINT = /^sha256:[0-9a-f]{64}$/u;

// The identity, sequence, lifecycle and outcome rules a document must hold.
const validated = (document: typeof TraceDocument.Type) => {
  if (document.storyId === "" || document.appId === "" || !FINGERPRINT.test(document.appFingerprint))
    refused("InvalidTraceRecord", "identity");

  document.events.forEach((event, index) => {
    const before = document.events[index - 1];

    if (before !== undefined && event.sequence <= before.sequence)
      refused("InvalidTraceRecord", `sequence ${String(event.sequence)} after ${String(before.sequence)}`);
  });

  const ended = new Set<string>();

  for (const event of document.events) {
    const open = `${event.tab.name}:${String(event.tab.open)}`;

    if (tagOf(event.record, "_tag") === "Runtime") {
      if (ended.has(open) && tagOf(event.record, "evidence", "_tag") !== "RuntimeDisposed")
        refused("InvalidLifecycleTransition", `${open} after its disposal`);

      if (tagOf(event.record, "evidence", "_tag") === "RuntimeDisposed") ended.add(open);
    }
  }

  if (document.outcome === "completed" && (document.cleanup === "failed" || document.end === null))
    refused("InvalidStoryEvidence", "a completed run has an end and a clean cleanup");

  return document;
};

const importTrace = (bytes: Uint8Array): Trace => {
  const json = Result.getOrElse(decodeCanonical(textOf(bytes)), (failure) =>
    codecMalformed(failure.reason, failure.path),
  );

  const document = validated(checked(json));

  return markImported({
    storyId: document.storyId,
    appId: document.appId,
    appFingerprint: document.appFingerprint,
    seed: Option.fromNullishOr(document.seed),
    // SAFETY: an imported Trace holds its events as the JSON the export wrote; only the export and
    // the projections read them, by their JSON shape.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- events kept as written
    events: document.events as unknown as ReadonlyArray<TraceEvent>,
    outcome: document.outcome,
    end: Option.fromNullishOr(document.end),
    failure: Option.fromNullishOr(document.failure),
    cleanup: document.cleanup,
  });
};

/**
 * The answer of comparing two Traces: equal, or the first fact that differs.
 */
export type TraceComparison = Data.TaggedEnum<{ Equal: {}; Different: { fact: string } }>;

const TraceComparison = Data.taggedEnum<TraceComparison>();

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
  readonly [S in Section]: ReadonlyArray<number>;
};

type Section =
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
  | "diagnostics";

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

// The section each evidence tag belongs to; a tag no section names is a diagnostic.
const SECTION_OF: Readonly<Record<string, Section>> = {
  Turn: "transitions",
  SendTargetAbsent: "sends",
  Emitted: "emits",
  Schedule: "schedules",
  Incarnated: "lifecycle",
  Finished: "lifecycle",
  RuntimeDisposed: "lifecycle",
  Published: "lifecycle",
  Lane: "lanes",
  Minted: "lanes",
  Sent: "lanes",
  Parked: "lanes",
  Unparked: "lanes",
  Ended: "endings",
  Delivered: "endings",
  Recorded: "endings",
  ListRepair: "repairs",
  RepairOverdue: "repairs",
  HiddenOrder: "repairs",
  Stale: "resources",
  ContestedField: "resources",
  RecordHeld: "resources",
  StreamDown: "resources",
};

const ISSUES = new Set(["Issue", "Denied", "Unhandled", "Reported", "InvalidInput"]);

// The section an event's record belongs to.
const sectionOf = (record: EventJson["record"]): Option.Option<Section> => {
  const tag = tagOf(record, "_tag");

  if (tag === "Request") return Option.some("resources");

  if (tag === "Step")
    return tagOf(record, "step", "_tag") === "send" ? Option.some("sends") : Option.none();

  if (tag !== "Runtime") return Option.none();

  const evidence = tagOf(record, "evidence", "_tag");

  if (evidence === "Reported") return Option.some("restore");

  return Option.some(SECTION_OF[evidence] ?? "diagnostics");
};

// The actor an event names, as its machine and its whole key text.
const actorOf = (record: EventJson["record"]) => {
  const machine = tagOf(record, "evidence", "actor", "machine");

  return machine === ""
    ? Option.none<string>()
    : Option.some(`${machine}/${tagOf(record, "evidence", "actor", "name")}`);
};

const keeps = (filters: TraceFilters, event: EventJson) => {
  const actor = actorOf(event.record);

  if (
    filters.actor !== undefined &&
    !Option.exists(
      actor,
      (a) => a === filters.actor || a.startsWith(`${filters.actor ?? ""}/`),
    )
  )
    return false;

  return !(filters.issuesOnly === true && !ISSUES.has(tagOf(event.record, "evidence", "_tag")));
};

const sections = (trace: Trace, filters: TraceFilters = {}): TraceSections => {
  const found: Record<Section, Array<number>> = {
    transitions: [],
    sends: [],
    emits: [],
    schedules: [],
    lifecycle: [],
    resources: [],
    lanes: [],
    endings: [],
    repairs: [],
    restore: [],
    hydration: [],
    adoption: [],
    diagnostics: [],
  };

  for (const event of eventsJson(trace))
    if (keeps(filters, event))
      Option.map(sectionOf(event.record), (section) => found[section].push(event.sequence));

  return found;
};

const summary = (trace: Trace): TraceSummary => {
  const counts: Record<string, number> = {};
  const actors = new Map<string, Array<number>>();

  for (const event of eventsJson(trace)) {
    const tag = tagOf(event.record, "_tag");
    const kind = tag === "Runtime" ? tagOf(event.record, "evidence", "_tag") : tag;

    counts[kind] = (counts[kind] ?? 0) + 1;

    Option.map(actorOf(event.record), (actor) =>
      actors.set(actor, [...(actors.get(actor) ?? []), event.sequence]),
    );
  }

  return {
    outcome: trace.outcome,
    counts,
    actors: [...actors].map(([actor, sequences]) => ({ actor, sequences })),
  };
};

const compare = (a: Trace, b: Trace): Result.Result<TraceComparison, FlowError> => {
  if (a.appId !== b.appId || a.appFingerprint !== b.appFingerprint)
    return Result.fail(
      flowError([
        {
          code: "ArtifactIdentityMismatch",
          path: ["trace.compare"],
          details: { name: `${a.appId} ${a.appFingerprint}`, other: `${b.appId} ${b.appFingerprint}` },
        },
      ]),
    );

  const left = documentOf(a);
  const right = documentOf(b);
  const count = Math.max(left.events.length, right.events.length);

  for (let n = 0; n < count; n++) {
    const x = Result.getOrElse(writeCanonical(left.events[n] ?? null, "zero"), () => "");
    const y = Result.getOrElse(writeCanonical(right.events[n] ?? null, "zero"), () => "");

    if (x !== y) return Result.succeed(TraceComparison.Different({ fact: `event ${String(n + 1)}: ${x} against ${y}` }));
  }

  return Result.succeed(
    left.outcome === right.outcome
      ? TraceComparison.Equal()
      : TraceComparison.Different({ fact: `outcome ${left.outcome} against ${right.outcome}` }),
  );
};

const coverage = (model: Model, runs: ReadonlyArray<Trace>): TraceCoverage => {
  const events = runs.flatMap(eventsJson).map((event) => event.record);

  const evidenceOf = (tag: string) =>
    events.flatMap((record) =>
      tagOf(record, "_tag") === "Runtime" && tagOf(record, "evidence", "_tag") === tag
        ? [record["evidence"]]
        : [],
    );

  const field = (value: JsonValue | undefined, ...path: ReadonlyArray<string>) =>
    Predicate.isObject(value) && !Array.isArray(value) ? tagOf(value, ...path) : "";

  const turned = new Set(
    evidenceOf("Turn").flatMap((turn) => {
      const machine = field(turn, "actor", "machine");
      const parts = Predicate.isObject(turn) && !Array.isArray(turn) ? turn["parts"] : [];

      return (Array.isArray(parts) ? parts : []).map((part) => `${machine} ${field(part, "at")}`);
    }),
  );

  const denied = new Set(
    evidenceOf("Denied").flatMap((denial) => {
      const reasons = Predicate.isObject(denial) && !Array.isArray(denial) ? denial["reasons"] : [];

      return (Array.isArray(reasons) ? reasons : []).filter(Predicate.isString);
    }),
  );

  const delivered = new Set(
    evidenceOf("Delivered").map((d) => `${field(d, "operation")} ${field(d, "event")}`),
  );

  const scheduled = new Set(evidenceOf("Schedule").map((s) => field(s, "schedule")));

  return {
    transitions: model.machines.flatMap((m) =>
      m.transitions
        .map((t) => `${m.id} ${t.place}`)
        .filter((place) => !turned.has(place)),
    ),
    denyCodes: model.machines.flatMap((m) =>
      m.transitions.flatMap((t) =>
        t.guards.flatMap((g) => g.denyCodes.filter((code) => !denied.has(code))),
      ),
    ),
    outcomes: model.machines.flatMap((m) =>
      m.outcomes
        .filter((o) => !delivered.has(`${o.operation} ${o.event}`))
        .map((o) => `${m.id} ${o.operation} ${o.outcome}`),
    ),
    schedules: model.machines.flatMap((m) =>
      m.schedules.filter((s) => !scheduled.has(s.name)).map((s) => `${m.id} ${s.name}`),
    ),
    sends: model.sends
      .filter((s) => !turned.has(`${s.from} ${s.place}`))
      .map((s) => `${s.from} ${s.place}`),
  };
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
 * The Trace tools, as `trace` exports them.
 */
export const traceTools: TraceTools = {
  export: exportTrace,
  import: importTrace,
  sections,
  summary,
  compare,
  coverage,
};
