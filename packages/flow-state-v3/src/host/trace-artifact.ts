import { Option, Predicate, Result, Schema, SchemaIssue } from "effect";
import { decodeCanonical, writeCanonical } from "../core/codec.ts";
import { flowError, raise } from "../error.ts";
import { markImported, redactedOf } from "./trace-redact.ts";
import type { Trace } from "./trace-record.ts";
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

/**
 * One event of an exported Trace, as JSON.
 */
export type EventJson = typeof EventDocument.Type;

const refused = (
  code: "InvalidTraceRecord" | "InvalidLifecycleTransition" | "InvalidStoryEvidence",
  name: string,
) => raise(flowError([{ code, path: ["trace"], details: { name } }]));

// A record's tag, a Step's step tag and a Runtime record's evidence tag, read from its JSON.
/**
 * A record's tag at a path of its JSON (`_tag`, `step._tag`, `evidence._tag`), or "".
 */
export const tagOf = (record: EventJson["record"], ...path: ReadonlyArray<string>) => {
  let at: JsonValue = record;

  for (const key of path)
    at = Predicate.isObject(at) && !Array.isArray(at) && key in at ? (at[key] ?? null) : null;

  return Predicate.isString(at) ? at : "";
};

// The events of each Trace `trace.import` returned, as the bytes wrote them: an imported Trace
// keeps no typed events, so a printer shows it empty and only the export and the projections
// read these.
const importedEvents = new WeakMap<Trace, ReadonlyArray<EventJson>>();

// Each event as JSON: an imported Trace's as they were written; a run's redacted, then plain.
/**
 * Each event of a Trace as JSON: an imported one's as written, a run's redacted.
 */
export const eventsJson = (trace: Trace) =>
  importedEvents.get(trace) ??
  Schema.decodeUnknownSync(Schema.Array(EventDocument))(toJsonValue(redactedOf(trace).events));

/**
 * A Trace's exported document.
 */
export const documentOf = (trace: Trace) => {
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

/**
 * The canonical bytes of a Trace's redacted document.
 */
export const exportTrace = (trace: Trace) =>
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
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)
    return codecMalformed("utf8", "$");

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

type Document = typeof TraceDocument.Type;

const checkIdentity = (document: Document) => {
  if (
    document.storyId === "" ||
    document.appId === "" ||
    !FINGERPRINT.test(document.appFingerprint)
  )
    refused("InvalidTraceRecord", "identity");
};

const checkSequences = (document: Document) => {
  for (let index = 1; index < document.events.length; index++) {
    const before = document.events[index - 1]?.sequence ?? 0;
    const at = document.events[index]?.sequence ?? 0;

    if (at <= before)
      refused("InvalidTraceRecord", `sequence ${String(at)} after ${String(before)}`);
  }
};

// Per tab open: no Runtime record after its Runtime's disposal.
const checkLifecycle = (document: Document) => {
  const ended = new Set<string>();

  for (const event of document.events) {
    const open = `${event.tab.name}:${String(event.tab.open)}`;

    const tag =
      tagOf(event.record, "_tag") === "Runtime" ? tagOf(event.record, "evidence", "_tag") : "";

    if (tag !== "" && tag !== "RuntimeDisposed" && ended.has(open))
      refused("InvalidLifecycleTransition", `${open} after its disposal`);

    if (tag === "RuntimeDisposed") ended.add(open);
  }
};

const checkOutcome = (document: Document) => {
  if (document.outcome === "completed" && (document.cleanup === "failed" || document.end === null))
    refused("InvalidStoryEvidence", "a completed run has an end and a clean cleanup");
};

// The identity, sequence, lifecycle and outcome rules a document must hold, in that order.
const validated = (document: Document) => {
  checkIdentity(document);
  checkSequences(document);
  checkLifecycle(document);
  checkOutcome(document);

  return document;
};

/**
 * Reads exported bytes back as a Trace, or throws the one FlowError that refuses them.
 */
export const importTrace = (bytes: Uint8Array) => {
  const json = Result.getOrElse(decodeCanonical(textOf(bytes)), (failure) =>
    codecMalformed(failure.reason, failure.path),
  );

  const document = validated(checked(json));

  const imported = markImported({
    storyId: document.storyId,
    appId: document.appId,
    appFingerprint: document.appFingerprint,
    seed: Option.fromNullishOr(document.seed),
    events: [],
    outcome: document.outcome,
    end: Option.fromNullishOr(document.end),
    failure: Option.fromNullishOr(document.failure),
    cleanup: document.cleanup,
  });

  importedEvents.set(imported, document.events);

  return imported;
};
