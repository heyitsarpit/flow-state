import { Data, Option, Predicate, Result } from "effect";
import { writeCanonical } from "../core/codec.ts";
import { flowError, type FlowError } from "../error.ts";
import type { Evidence } from "../core/evidence.ts";
import type { Model } from "./inspect-model.ts";
import {
  documentOf,
  type EventJson,
  eventsJson,
  exportTrace,
  importTrace,
  tagOf,
} from "./trace-artifact.ts";
import type { Trace } from "./trace-record.ts";
import type { JsonValue } from "./trace-sanitize.ts";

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

// RETURN_TYPE: a type guard states the JSON list it narrows to.
const isList = (value: JsonValue): value is ReadonlyArray<JsonValue> => Array.isArray(value);

const listOf = (value: JsonValue) => (isList(value) ? value : []);

// A JSON object's member; null for a value that is no object or lacks it.
const member = (value: JsonValue, key: string) =>
  value !== null && Predicate.isObject(value) && !isList(value) ? (value[key] ?? null) : null;

// The section each evidence tag belongs to: a closed table, so a new tag must be placed.
const SECTION_OF = {
  Turn: "transitions",
  ListRepair: "repairs",
  Exited: "transitions",
  Called: "transitions",
  Minted: "lanes",
  Sent: "lanes",
  Ended: "endings",
  Delivered: "endings",
  Parked: "lanes",
  Unparked: "lanes",
  Recorded: "endings",
  Unhandled: "diagnostics",
  InvalidInput: "diagnostics",
  RefetchDropped: "diagnostics",
  InvalidUpdate: "diagnostics",
  InvalidKey: "diagnostics",
  SendTargetAbsent: "sends",
  Denied: "diagnostics",
  Schedule: "schedules",
  Lane: "lanes",
  Issue: "diagnostics",
  Incarnated: "lifecycle",
  Finished: "lifecycle",
  RuntimeDisposed: "lifecycle",
  Published: "lifecycle",
  Emitted: "emits",
  Heard: "emits",
  PropsChanged: "transitions",
  Reported: "restore",
  HoldForgotten: "restore",
  SlowWork: "diagnostics",
  TurnStorm: "diagnostics",
  EndedWithWork: "lifecycle",
  DiscardedOnRelease: "resources",
  DeliveryDenied: "diagnostics",
  StreamDown: "resources",
  StreamFlagged: "diagnostics",
  Stale: "resources",
  ContestedField: "resources",
  HiddenOrder: "repairs",
  VersionRequiredOnDelta: "resources",
  PredictionFault: "diagnostics",
  RecordHeld: "resources",
  RepairOverdue: "repairs",
  GuardContradicted: "diagnostics",
} as const satisfies Record<Evidence["_tag"], Section>;

const isEvidenceTag = (tag: string): tag is Evidence["_tag"] => Object.hasOwn(SECTION_OF, tag);

const ISSUES = new Set(["Issue", "Denied", "Unhandled", "Reported", "InvalidInput"]);

// The section an event's record belongs to.
// RETURN_TYPE: a section, or none for a record no section holds.
const sectionOf = (record: EventJson["record"]): Option.Option<Section> => {
  const tag = tagOf(record, "_tag");

  if (tag === "Request") return Option.some("resources");

  if (tag === "Step")
    return tagOf(record, "step", "_tag") === "send" ? Option.some("sends") : Option.none();

  if (tag !== "Runtime") return Option.none();

  const evidence = tagOf(record, "evidence", "_tag");

  return isEvidenceTag(evidence) ? Option.some(SECTION_OF[evidence]) : Option.none<Section>();
};

// The actor an event names, as its machine and its whole key text.
const actorOf = (record: EventJson["record"]) => {
  if (tagOf(record, "_tag") === "SelectorThrow") {
    const machine = tagOf(record, "actor", "machine");

    return machine === ""
      ? Option.none<string>()
      : Option.some(`${machine}/${tagOf(record, "actor", "name")}`);
  }

  const machine = tagOf(record, "evidence", "actor", "machine");

  return machine === ""
    ? Option.none<string>()
    : Option.some(`${machine}/${tagOf(record, "evidence", "actor", "name")}`);
};

const keeps = (filters: TraceFilters, event: EventJson) => {
  const actor = actorOf(event.record);

  if (
    filters.actor !== undefined &&
    !Option.exists(actor, (a) => a === filters.actor || a.startsWith(`${filters.actor ?? ""}/`))
  )
    return false;

  return !(filters.issuesOnly === true && !ISSUES.has(tagOf(event.record, "evidence", "_tag")));
};

// oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's filters are optional data; none keeps every event
const sections = (trace: Trace, filters: TraceFilters = {}) => {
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

// RETURN_TYPE: the exported projection contract TraceTools names.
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

// RETURN_TYPE: the exported projection contract TraceTools names.
const compare = (a: Trace, b: Trace): Result.Result<TraceComparison, FlowError> => {
  if (a.appId !== b.appId || a.appFingerprint !== b.appFingerprint)
    return Result.fail(
      flowError([
        {
          code: "ArtifactIdentityMismatch",
          path: ["trace.compare"],
          details: {
            name: `${a.appId} ${a.appFingerprint}`,
            other: `${b.appId} ${b.appFingerprint}`,
          },
        },
      ]),
    );

  const left = documentOf(a);
  const right = documentOf(b);
  const count = Math.max(left.events.length, right.events.length);

  for (let n = 0; n < count; n++) {
    const x = Result.getOrElse(writeCanonical(left.events[n] ?? null, "zero"), () => "");
    const y = Result.getOrElse(writeCanonical(right.events[n] ?? null, "zero"), () => "");

    if (x !== y)
      return Result.succeed(
        TraceComparison.Different({ fact: `event ${String(n + 1)}: ${x} against ${y}` }),
      );
  }

  return Result.succeed(
    left.outcome === right.outcome
      ? TraceComparison.Equal()
      : TraceComparison.Different({ fact: `outcome ${left.outcome} against ${right.outcome}` }),
  );
};

// RETURN_TYPE: the exported projection contract TraceTools names.
const coverage = (model: Model, runs: ReadonlyArray<Trace>): TraceCoverage => {
  const events = runs.flatMap(eventsJson).map((event) => event.record);

  const evidenceOf = (tag: string) =>
    events.flatMap((record) =>
      tagOf(record, "_tag") === "Runtime" && tagOf(record, "evidence", "_tag") === tag
        ? [record["evidence"] ?? null]
        : [],
    );

  const field = (value: JsonValue, ...path: ReadonlyArray<string>) =>
    value !== null && Predicate.isObject(value) && !isList(value) ? tagOf(value, ...path) : "";

  const turned = new Set(
    evidenceOf("Turn").flatMap((turn) => {
      const machine = field(turn, "actor", "machine");
      const parts = member(turn, "parts");

      return listOf(parts).map((part) => `${machine} ${field(part, "at")}`);
    }),
  );

  const denied = new Set(
    evidenceOf("Denied").flatMap((denial) => {
      const reasons = member(denial, "reasons");

      return listOf(reasons).filter(Predicate.isString);
    }),
  );

  const delivered = new Set(
    evidenceOf("Delivered").map((d) => `${field(d, "operation")} ${field(d, "event")}`),
  );

  const scheduled = new Set(evidenceOf("Schedule").map((s) => field(s, "schedule")));

  return {
    transitions: model.machines.flatMap((m) =>
      m.transitions.map((t) => `${m.id} ${t.place}`).filter((place) => !turned.has(place)),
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
