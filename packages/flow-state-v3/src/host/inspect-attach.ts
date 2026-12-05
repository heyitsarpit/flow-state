import { Option, Predicate } from "effect";
import { RuntimeDefaults } from "../core/defaults.ts";
import { type Life, lifecycleOf } from "../core/life.ts";
import { door } from "../entry.ts";
import { flowError, raise } from "../error.ts";
import { cutOf } from "./inspect-cut.ts";
import {
  type InspectorAttachment,
  type InspectorBuffer,
  type InspectorRecord,
  makeSinks,
  type Sinks,
} from "./inspect-sinks.ts";
import { makeRedactor } from "./redact.ts";
import { onOrigin } from "./surface.ts";
import { internalsOf, type Runtime } from "./runtime.ts";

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

// Every callback ever attached: one attaches to one Runtime once.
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
      origins: (listener) => onOrigin(internals.driver, listener),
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
 * `drain` and `dispose` reject with `InspectorSinkFailed`. A send through `handle` adds an `Origin`
 * record (the prop or callback, input kind and trust) ahead of its turn's evidence. Passing `{ capacity? }` returns an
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
