import { Option, Schema } from "effect";
import type { StoryRun } from "../../src/host/testing/index.ts";
import { TraceRecord } from "../../src/host/trace.ts";
import { Evidence } from "../../src/host/internals.ts";

/**
 * The Runtime evidence of one open of the tab, in order.
 */
export const inOpen = (run: StoryRun<string>, open: number) =>
  run.trace.events.flatMap((e) =>
    e.tab.open === open && TraceRecord.$is("Runtime")(e.record) ? [e.record.evidence] : [],
  );

/**
 * The reports of one open, each as its code and the record it names.
 */
export const reports = (run: StoryRun<string>, open: number) =>
  inOpen(run, open).flatMap((e) =>
    Evidence.$is("Reported")(e) ? [`${e.code} ${Option.getOrElse(e.record, () => "-")}`] : [],
  );

/**
 * The reports of one open with their reasons.
 */
export const reportsWithReasons = (run: StoryRun<string>, open: number) =>
  inOpen(run, open).flatMap((e) =>
    Evidence.$is("Reported")(e)
      ? [{ code: e.code, record: Option.getOrElse(e.record, () => "-"), reason: e.reason }]
      : [],
  );

/**
 * The events one open delivered for an operation's endings, in order.
 */
export const heard = (run: StoryRun<string>, open: number, operation: string) =>
  inOpen(run, open).flatMap((e) =>
    Evidence.$is("Delivered")(e) && e.operation === operation ? [e.event] : [],
  );

/**
 * Every ending one open recorded, as its channel, reason and Attempt.
 */
export const endedIn = (run: StoryRun<string>, open: number) =>
  inOpen(run, open).flatMap((e) =>
    Evidence.$is("Ended")(e)
      ? [`${e.channel} ${e.reason} ${Option.getOrElse(e.attempt, () => "-")}`]
      : [],
  );

const Envelope = Schema.fromJsonString(
  Schema.Struct({ shape: Schema.optionalKey(Schema.String), format: Schema.Number }),
);

/**
 * The format a stored record's envelope names.
 */
export const formatOf = (text: string) => Schema.decodeUnknownSync(Envelope)(text).format;

/**
 * The stamp a stored record's envelope carries, if the key is stored and its envelope has one.
 */
export const stampIn = (stored: ReadonlyMap<string, string>, key: string) =>
  Option.flatMap(Option.fromUndefinedOr(stored.get(key)), (text) =>
    Option.fromUndefinedOr(Schema.decodeUnknownSync(Envelope)(text).shape),
  );
