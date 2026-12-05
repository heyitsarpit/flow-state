import { Data, Option, Predicate, Result } from "effect";
import type { Evidence } from "../core/evidence.ts";
import { type Diagnostic, diagnosticOf, flowError, type FlowError, raise } from "../error.ts";
import type { Redactor } from "./redact.ts";
import { afterTurn } from "./platform/later.ts";
import type { EvidenceLog } from "./evidence-log.ts";
import type { Origin, OriginNote } from "./surface.ts";
import { cutAt, evidenceAt, type Schemas } from "./redact-positions.ts";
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
 * One record an inspector sink receives: an evidence record with its Runtime-wide sequence, a
 * send's origin through `handle`, the
 * mark of what a late sink missed, the redacted cut a late sink starts from, or the diagnostic of
 * another sink that failed (no sequence of its own: `after` names the record whose delivery threw).
 *
 * **Details**
 *
 * Every value a record carries is redacted: a sensitive value is `hmac:` plus 64 hex characters.
 */
export type InspectorRecord = Data.TaggedEnum<{
  Evidence: { sequence: number; evidence: DigestedEvidence };
  // A send through `handle`: where it came from, noted before the evidence its turn writes
  // (`after` is the last sequence then), with its actor and event tag; no payload.
  Origin: {
    after: number;
    actor: readonly [machine: string, name: string];
    event: string;
    origin: Origin;
  };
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
  readonly reject: (error: FlowError) => void;
};

type Sink = {
  readonly name: string;
  readonly take: (record: InspectorRecord) => void;
  readonly queue: Array<Queued>;
  readonly waiters: Array<Waiter>;
};

// A sink's life and the last sequence it was given; a disposing one keeps the promise its first
// `dispose()` answered.
type SinkState = {
  readonly life: Life;
  readonly delivered: number;
  readonly disposing: Option.Option<Promise<void>>;
};

// The Plan's `drain()` and `dispose()` answer Promises: the only ones here, made in one place.
const promised = (register: (resolve: () => void, reject: (error: FlowError) => void) => void) =>
  // oxlint-disable-next-line lint-bomb/no-unwrapped-promise-in-effect-core -- the Plan's attachInspector drain() and dispose() are Promises, settled by a delivery that runs outside any Runtime fiber
  new Promise<void>(register);

const failedError = (name: string) =>
  flowError([{ code: "InspectorSinkFailed", path: ["attachInspector"], details: { name } }]);

// The JSON object a value leaves as; a value that is not an object leaves as an empty one.
// RETURN_TYPE: the Digested contract a record's evidence and cut carry.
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
  // FLOW_STATE_ALLOW_UNKNOWN: the cut is the Runtime's own data, redacted and written as JSON.
  readonly cut: () => unknown;
  readonly log: EvidenceLog;
  readonly hook: (listener: (evidence: Evidence, sequence: number) => void) => () => void;
  readonly disposed: () => boolean;
  readonly origins: (listener: (note: OriginNote) => void) => () => void;
}) => {
  let delivering = false;
  const states = new Map<Sink, SinkState>();

  const stateOf = (sink: Sink) =>
    states.get(sink) ?? { life: "Disposed" as const, delivered: 0, disposing: Option.none() };

  // The sinks a record may still reach: attached ones, and disposing ones for their prefix.
  const open = () =>
    [...states].flatMap(([sink, state]) =>
      state.life === "Attached" || state.life === "Disposing" ? [sink] : [],
    );

  // FLOW_STATE_ALLOW_UNKNOWN: any value a record carries, redacted and written as JSON.
  const digested = (value: unknown) => objectOf(toJsonValue(options.redactor.value(value)));

  // The cut as it leaves the process: its actors' sensitive values digested by their Schemas.
  const digestedCut = () => digested(cutAt(options.redactor, options.schemas(), options.cut()));

  const shown = (queued: Queued) => {
    if (queued.kind === "ready") return queued.record;

    const evidence = evidenceAt(options.redactor, options.schemas(), queued.evidence);

    return InspectorRecord.Evidence({
      sequence: queued.sequence,
      evidence: { ...digested(evidence), _tag: evidence._tag },
    });
  };

  const settle = (sink: Sink) => {
    const { delivered } = stateOf(sink);
    const waiting = sink.waiters.filter((waiter) => waiter.through > delivered);

    for (const waiter of sink.waiters) if (waiter.through <= delivered) waiter.resolve();

    sink.waiters.splice(0, sink.waiters.length, ...waiting);
  };

  const fail = (sink: Sink, after: number) => {
    states.set(sink, { ...stateOf(sink), life: "Failed" });
    sink.queue.splice(0);

    const error = failedError(sink.name);

    for (const waiter of sink.waiters.splice(0)) waiter.reject(error);

    const diagnostic = diagnosticOf(
      { code: "InspectorSinkFailed", path: ["attachInspector"], details: { name: sink.name } },
      Option.none(),
    );

    for (const other of open())
      other.queue.push({
        kind: "ready",
        record: InspectorRecord.SinkFailed({ after, diagnostic }),
      });
  };

  // Whether a record may be delivered now: an evidence record once its state is published.
  const due = (queued: Queued) =>
    queued.kind === "ready" || queued.sequence <= options.log.published();

  // Delivers one sink's due records in order; a callback that throws fails its sink alone.
  const deliverTo = (sink: Sink) => {
    for (let queued = sink.queue[0]; queued !== undefined && due(queued); queued = sink.queue[0]) {
      sink.queue.shift();

      const record = shown(queued);
      const state = stateOf(sink);
      const after = queued.kind === "evidence" ? queued.sequence : state.delivered;

      if (Result.isFailure(Result.try(() => sink.take(record)))) {
        fail(sink, after);

        return;
      }

      states.set(sink, { ...state, delivered: Math.max(state.delivered, after) });
      settle(sink);
    }
  };

  const later = () => {
    if (!delivering) {
      delivering = true;
      afterTurn(deliver);
    }
  };

  // Delivers every sink; a failure's diagnostic queued for a sink already visited goes on the
  // next task.
  const deliver = () => {
    delivering = false;

    for (const sink of open()) deliverTo(sink);

    for (const sink of open()) settle(sink);

    if (open().some((sink) => sink.queue.some(due))) later();
  };

  options.hook((evidence, sequence) => {
    const attached = [...states].flatMap(([sink, state]) =>
      state.life === "Attached" ? [sink] : [],
    );

    for (const sink of attached) sink.queue.push({ kind: "evidence", sequence, evidence });
  });

  options.origins((note) => {
    for (const [sink, state] of states)
      if (state.life === "Attached")
        sink.queue.push({
          kind: "ready",
          record: InspectorRecord.Origin({ after: options.log.sequence(), ...note }),
        });

    later();
  });

  options.log.onPublished(() => {
    if (open().some((sink) => sink.queue.length > 0)) later();
  });

  const drain = (sink: Sink) =>
    promised((resolve, reject) => {
      const through = options.log.sequence();
      const state = stateOf(sink);

      if (state.life === "Failed") reject(failedError(sink.name));
      else if (state.life === "Disposed" || (state.delivered >= through && sink.queue.length === 0))
        resolve();
      else {
        sink.waiters.push({ through, resolve, reject });
        later();
      }
    });

  const dispose = (sink: Sink) => {
    const state = stateOf(sink);

    if (state.life !== "Attached") return Option.getOrElse(state.disposing, () => drain(sink));

    const disposing = drain(sink).then(() => {
      states.set(sink, { ...stateOf(sink), life: "Disposed" });
    });

    states.set(sink, { ...state, life: "Disposing", disposing: Option.some(disposing) });

    return disposing;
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
    const sink: Sink = { name, take, queue: [], waiters: [] };

    states.set(sink, {
      life: "Attached",
      delivered: booted ? through : 0,
      disposing: Option.none(),
    });

    if (booted)
      sink.queue.push(
        { kind: "ready", record: InspectorRecord.Missed({ through }) },
        {
          kind: "ready",
          record: InspectorRecord.Snapshot({ sequence: through, cut: digestedCut() }),
        },
      );
    else
      sink.queue.push(
        ...options.log.bootstrap().map((accepted) => ({ kind: "evidence" as const, ...accepted })),
      );

    later();

    return { drain: () => drain(sink), dispose: () => dispose(sink) };
  };

  return { attach };
};

/**
 * One Runtime's sinks, as {@link makeSinks} builds them.
 */
export type Sinks = ReturnType<typeof makeSinks>;
