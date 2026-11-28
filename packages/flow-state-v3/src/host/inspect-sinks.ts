import { Data, Option, Predicate, Result } from "effect";
import type { Evidence } from "../core/evidence.ts";
import { type Diagnostic, diagnosticOf, flowError, raise } from "../error.ts";
import type { Redactor } from "./redact.ts";
import type { EvidenceLog } from "./runtime.ts";
import { learnCut, learnEvidence, type Schemas } from "./redact-learn.ts";
import { type JsonValue, toJsonValue } from "./trace-sanitize.ts";

/**
 * A value as it leaves the process: plain JSON, each sensitive value a `hmac:` digest.
 */
export type Digested = { readonly [field: string]: JsonValue };

/**
 * An evidence record as it leaves the process: its tag, and its fields as {@link Digested} data.
 */
export type DigestedEvidence = { readonly _tag: Evidence["_tag"] } & Digested;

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

const InspectorRecord = Data.taggedEnum<InspectorRecord>();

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
 * A callback's attachment: `drain` resolves once every record accepted when it was called is
 * delivered; `dispose` delivers that prefix and detaches.
 */
export type InspectorAttachment = {
  readonly drain: () => Promise<void>;
  readonly dispose: () => Promise<void>;
};

// A record waiting for its sink: an accepted one by its sequence, or a diagnostic of another
// sink's failure, which takes none.
type Queued =
  | { readonly kind: "evidence"; readonly sequence: number; readonly evidence: Evidence }
  | { readonly kind: "ready"; readonly record: InspectorRecord };

// One sink's life (the SinkLife table): attached, failed by its callback, disposing or disposed.
type Life = "Attached" | "Failed" | "Disposing" | "Disposed";

type Waiter = {
  readonly through: number;
  readonly resolve: () => void;
  readonly reject: (error: unknown) => void;
};

type Sink = {
  readonly name: string;
  readonly take: (record: InspectorRecord) => void;
  readonly queue: Array<Queued>;
  readonly waiters: Array<Waiter>;
  life: Life;
  delivered: number;
};

const failedError = (name: string) =>
  flowError([{ code: "InspectorSinkFailed", path: ["attachInspector"], details: { name } }]);

// The JSON object a value leaves as; a value that is not an object leaves as an empty one.
const objectOf = (json: JsonValue): Digested =>
  json !== null && Predicate.isObject(json) && !Array.isArray(json) ? json : {};

/**
 * One Runtime's sinks (S2 to S6): each attached callback or buffer with its life, its queue of
 * records not yet delivered and, for a buffer, its window; records reach them on a later task in
 * sequence order, redacted on the way out.
 */
export const makeSinks = (options: {
  readonly redactor: Redactor;
  readonly schemas: () => Schemas;
  readonly cut: () => unknown;
  readonly log: EvidenceLog;
  readonly hook: (listener: (evidence: Evidence, sequence: number) => void) => () => void;
  readonly disposed: () => boolean;
}) => {
  let delivering = false;
  const sinks = new Set<Sink>();

  const digested = (value: unknown) => objectOf(toJsonValue(options.redactor.value(value)));

  // The cut as it leaves the process: its actors' sensitive values learned first.
  const digestedCut = () => {
    const cut = options.cut();
    const actors = Predicate.hasProperty(cut, "actors") ? cut.actors : [];

    learnCut(options.redactor, options.schemas(), Array.isArray(actors) ? actors : []);

    return digested(cut);
  };

  const shown = (queued: Queued) => {
    if (queued.kind === "ready") return queued.record;

    learnEvidence(options.redactor, options.schemas(), queued.evidence);

    return InspectorRecord.Evidence({
      sequence: queued.sequence,
      evidence: { ...digested(queued.evidence), _tag: queued.evidence._tag },
    });
  };

  const settle = (sink: Sink) => {
    const open = sink.waiters.filter((waiter) => waiter.through > sink.delivered);

    for (const waiter of sink.waiters) if (waiter.through <= sink.delivered) waiter.resolve();

    sink.waiters.splice(0, sink.waiters.length, ...open);
  };

  const fail = (sink: Sink, after: number) => {
    sink.life = "Failed";
    sink.queue.length = 0;
    sinks.delete(sink);

    const error = failedError(sink.name);

    for (const waiter of sink.waiters.splice(0)) waiter.reject(error);

    const diagnostic = diagnosticOf(
      { code: "InspectorSinkFailed", path: ["attachInspector"], details: { name: sink.name } },
      Option.none(),
    );

    for (const other of sinks)
      other.queue.push({
        kind: "ready",
        record: InspectorRecord.SinkFailed({ after, diagnostic }),
      });
  };

  // Delivers each sink's queue in order; a callback that throws fails its sink alone.
  const deliver = () => {
    delivering = false;

    for (const sink of [...sinks])
      for (let queued = sink.queue.shift(); queued !== undefined; queued = sink.queue.shift()) {
        const record = shown(queued);
        const after = queued.kind === "evidence" ? queued.sequence : sink.delivered;

        if (Result.isFailure(Result.try(() => sink.take(record)))) {
          fail(sink, after);

          break;
        }

        sink.delivered = Math.max(sink.delivered, after);
        settle(sink);
      }

    for (const sink of sinks) settle(sink);
  };

  const later = () => {
    if (!delivering) {
      delivering = true;
      void Promise.resolve().then(deliver);
    }
  };

  options.hook((evidence, sequence) => {
    for (const sink of sinks) sink.queue.push({ kind: "evidence", sequence, evidence });

    if (sinks.size > 0) later();
  });

  const drain = (sink: Sink) => {
    if (sink.life === "Failed") return Promise.reject(failedError(sink.name));

    const through = options.log.sequence();

    if (sink.delivered >= through && sink.queue.length === 0) return Promise.resolve();

    later();

    return new Promise<void>((resolve, reject) => sink.waiters.push({ through, resolve, reject }));
  };

  const dispose = (sink: Sink) => {
    if (sink.life === "Failed") return Promise.reject(failedError(sink.name));

    if (sink.life === "Disposed") return Promise.resolve();

    sink.life = "Disposing";

    return drain(sink).then(() => {
      sink.life = "Disposed";
      sinks.delete(sink);
    });
  };

  const attach = (name: string, take: (record: InspectorRecord) => void) => {
    if (options.disposed())
      raise(
        flowError([
          {
            code: "RuntimeDisposed",
            path: ["attachInspector"],
            details: { reason: "Disposed", call: "attachInspector()" },
          },
        ]),
      );

    const booted = options.log.booted();
    const through = options.log.sequence();
    const sink: Sink = { name, take, queue: [], waiters: [], life: "Attached", delivered: 0 };

    if (booted) {
      sink.queue.push(
        { kind: "ready", record: InspectorRecord.Missed({ through }) },
        {
          kind: "ready",
          record: InspectorRecord.Snapshot({ sequence: through, cut: digestedCut() }),
        },
      );
      sink.delivered = through;
    } else
      sink.queue.push(
        ...options.log.bootstrap().map((accepted) => ({ kind: "evidence" as const, ...accepted })),
      );

    sinks.add(sink);
    later();

    return { drain: () => drain(sink), dispose: () => dispose(sink) };
  };

  return { attach };
};

/**
 * One Runtime's sinks, as {@link makeSinks} builds them.
 */
export type Sinks = ReturnType<typeof makeSinks>;
