import { Option, Predicate } from "effect";
import type { Evidence, EvidenceOf } from "../core/evidence.ts";
import type { TraceEvent, TraceRecord } from "./trace-record.ts";
import type { JsonValue } from "./trace-sanitize.ts";

type JsonObject = { readonly [key: string]: JsonValue };

type OptionKeys<A> = {
  [K in keyof A]-?: A[K] extends Option.Option<infer _> ? K : never;
}[keyof A];

// Each evidence kind's Option fields, which its JSON writes as the value or null.
const OPTIONS: { readonly [T in Evidence["_tag"]]: ReadonlyArray<OptionKeys<EvidenceOf<T>>> } = {
  Turn: [],
  ListRepair: [],
  Exited: [],
  Called: [],
  Minted: [],
  Sent: [],
  Ended: ["attempt"],
  Delivered: ["attempt"],
  Parked: ["attempt"],
  Unparked: ["attempt"],
  Recorded: ["attempt"],
  Unhandled: [],
  InvalidInput: [],
  RefetchDropped: [],
  InvalidUpdate: ["store"],
  InvalidKey: ["store"],
  SendTargetAbsent: ["sender"],
  Denied: [],
  Schedule: ["key", "dueAt", "left"],
  Lane: ["attempt"],
  Issue: ["ending", "slot"],
  Incarnated: [],
  Finished: [],
  RuntimeDisposed: [],
  Published: [],
  Emitted: [],
  Heard: [],
  PropsChanged: [],
  Reported: ["record"],
  HoldForgotten: [],
  SlowWork: [],
  TurnStorm: [],
  EndedWithWork: [],
  DiscardedOnRelease: ["store"],
  DeliveryDenied: [],
  StreamDown: ["store"],
  StreamFlagged: [],
  Stale: [],
  ContestedField: [],
  HiddenOrder: [],
  VersionRequiredOnDelta: [],
  PredictionFault: ["field"],
  RecordHeld: [],
  RepairOverdue: [],
  GuardContradicted: [],
};

const isObject = (value: JsonValue): value is JsonObject =>
  Predicate.isObject(value) && !Array.isArray(value);

const isList = (value: JsonValue): value is ReadonlyArray<JsonValue> => Array.isArray(value);

// A member of a JSON object, null when it has none.
const field = (value: JsonObject, key: string) => value[key] ?? null;

const objectOf = (value: JsonValue) => (isObject(value) ? value : {});

const listOf = (value: JsonValue) => (isList(value) ? value : []);

const optional = (value: JsonValue) => (value === null ? Option.none() : Option.some(value));

const tagOf = (value: JsonObject) => {
  const tag = field(value, "_tag");

  return Predicate.isString(tag) ? tag : "";
};

const isEvidenceTag = (tag: string): tag is Evidence["_tag"] => Object.hasOwn(OPTIONS, tag);

// A Duration as a step held it: its input text or milliseconds, or its JSON form.
const durationOf = (value: JsonValue) => {
  if (Predicate.isString(value) || Predicate.isNumber(value)) return value;

  const duration = objectOf(value);

  if (tagOf(duration) === "Infinity") return "Infinity";

  const millis = field(duration, "millis");
  const nanos = field(duration, "nanos");

  if (Predicate.isNumber(millis)) return millis;

  return Predicate.isString(nanos) || Predicate.isNumber(nanos) ? Number(nanos) / 1_000_000 : 0;
};

// An issue's ending: the work it names, its Attempt and store Options restored.
const endingOf = (value: JsonValue) =>
  Option.map(optional(value), (ending) => {
    const fields = objectOf(ending);

    return {
      ...fields,
      attempt: optional(field(fields, "attempt")),
      store: optional(field(fields, "store")),
    };
  });

const evidenceOf = (value: JsonValue) => {
  const evidence = objectOf(value);
  const tag = tagOf(evidence);

  if (!isEvidenceTag(tag)) return evidence;

  const keys: ReadonlyArray<string> = OPTIONS[tag];

  const restored = Object.fromEntries(
    keys.map((key) => [
      key,
      key === "ending" ? endingOf(field(evidence, key)) : optional(field(evidence, key)),
    ]),
  );

  return { ...evidence, ...restored };
};

// FLOW_STATE_ALLOW_UNKNOWN: a step's fields, rebuilt from its JSON for the printers alone.
type StepFields = Readonly<Record<string, unknown>>;

// A step's fields revived, its scope's own steps by `child`.
const revivedStep = (step: JsonObject, child: (value: JsonValue) => StepFields) => {
  const tag = tagOf(step);

  if (tag === "together" || tag === "openTab" || tag === "inTab")
    return { ...step, steps: listOf(field(step, "steps")).map(child) };

  if (tag === "advance") return { ...step, duration: durationOf(field(step, "duration")) };

  if (tag === "ensure")
    return {
      ...step,
      context: new Map(
        Object.entries(objectOf(field(step, "context"))).map(([slot, entries]) => [
          slot,
          new Map(Object.entries(objectOf(entries))),
        ]),
      ),
    };

  if (tag === "advanceNext") {
    const next = objectOf(field(step, "next"));

    return {
      ...step,
      next: {
        actor: optional(field(next, "actor")),
        schedule: optional(field(next, "schedule")),
        timer: optional(field(next, "timer")),
        tab: optional(field(next, "tab")),
      },
    };
  }

  if (tag === "world")
    return {
      ...step,
      words: listOf(field(step, "words")).map((word) => {
        const fields = objectOf(word);

        return "after" in fields
          ? { ...fields, after: durationOf(field(fields, "after")) }
          : fields;
      }),
    };

  return step;
};

// RETURN_TYPE: recursive: a scope step holds its own steps.
const stepOf = (value: JsonValue): StepFields => {
  const revived = revivedStep(objectOf(value), stepOf);

  // oxlint-disable-next-line lint-bomb/no-known-value-widening -- a revived step is an open record its printers read by its tag
  return revived;
};

const recordOf = (value: JsonObject) => {
  const tag = tagOf(value);

  if (tag === "Step") return { ...value, step: stepOf(field(value, "step")) };

  if (tag === "Runtime") return { ...value, evidence: evidenceOf(field(value, "evidence")) };

  if (tag === "Write") return { ...value, reason: optional(field(value, "reason")) };

  if (tag === "Commit") return { ...value, frame: optional(field(value, "frame")) };

  if (tag === "Report") return { ...value, parent: optional(field(value, "parent")) };

  return value;
};

const RECORDS = new Set([
  "Step",
  "Request",
  "Write",
  "Runtime",
  "Commit",
  "SelectorThrow",
  "Task",
  "Report",
]);

/**
 * An exported Trace's events as typed records again, for the printers a run's Trace goes
 * through: each Option field its JSON wrote as the value or null is an Option again, a step's
 * wiring a Map and its durations inputs. A record of no known kind is left out.
 */
export const revivedEvents = (
  events: ReadonlyArray<{
    readonly sequence: number;
    readonly step: number;
    readonly now: number;
    readonly tab: { readonly name: string; readonly open: number };
    readonly record: JsonObject;
  }>,
) =>
  events.flatMap((event) => {
    const none: ReadonlyArray<TraceEvent> = [];

    if (!RECORDS.has(tagOf(event.record))) return none;

    // SAFETY: the record is a written TraceRecord's JSON with its Options, Maps and durations
    // restored above; its values are digests, which every printer reads as text.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- an exported record, printed only
    const record = recordOf(event.record) as TraceRecord;

    const revived: TraceEvent = {
      sequence: event.sequence,
      step: event.step,
      now: event.now,
      tab: event.tab,
      record,
    };

    return [revived];
  });
