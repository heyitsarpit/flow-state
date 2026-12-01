import {
  attachPrivateFields,
  privateFieldsOf,
  rawRender,
  type Trace,
  type TraceEvent,
  TraceRecord,
  traceOfOwner,
} from "./trace-record.ts";
import { encodeJson } from "./trace-sanitize.ts";
import { cliRedactedOf, redactedOf } from "./trace-redact.ts";
import { renderTraceText, type TraceTextOptions } from "./trace-text.ts";
import { traceViewOfTrace } from "./trace-view.ts";

export { attachPrivateFields, privateFieldsOf, rawRender, TraceRecord, traceOfOwner };

export type { Trace, TraceEvent };

/**
 * Output format accepted by {@link render}: step-grouped `text`, flat `raw`, or compact sanitized `json`.
 */
export type TraceFormat = "text" | "raw" | "json";

const renderers = {
  text: (trace: Trace, options: TraceTextOptions = {}) =>
    renderTraceText(cliRedactedOf(trace), options),
  raw: (trace: Trace) => rawRender(redactedOf(trace)),
  json: (trace: Trace, options: TraceTextOptions = {}) =>
    encodeJson(traceViewOfTrace(trace, {}, options)),
};

/**
 * Prints a trace.
 *
 * **When to use**
 *
 * To read what a Story run did, step by step, in compact step-grouped text (`"text"`), the full
 * flat line-per-event log (`"raw"`), or the sanitized flat JSON document (`"json"`).
 *
 * **Details**
 *
 * `"text"` groups events by Story step with virtual clock timestamps, strips `Flow.private` fields,
 * shows shallow memory diffs on transitions, aliases attempt ids, and hides routine `Task`,
 * `Report` and `flush landed` `Write` noise unless `{ all: true }`. `"raw"` prints one line per
 * raw trace event in sequence order. `"json"` encodes the sanitized plain-JS view matching
 * `flow trace --format json`.
 *
 * @example
 * ```ts
 * const run = await story.run()
 * console.log(render(run.trace, "text"))
 * ```
 */
export const render = (trace: Trace, format: TraceFormat, options: TraceTextOptions = {}) =>
  renderers[format](trace, options);
