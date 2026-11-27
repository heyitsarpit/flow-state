import { Predicate, Schema } from "effect";
import { entry } from "./entry.ts";
import { Diagnostic, type FlowError } from "./error.ts";

/**
 * How a Diagnostic is printed: `text` for people (several lines), `terse` one line each, `json`
 * its encoded data with its summary and help.
 */
export type Format = "text" | "terse" | "json";

/**
 * A control character (C0, DEL, C1), a line or paragraph separator, or a bidirectional control:
 * what forges a log line, moves a terminal's cursor or reorders what a reader sees.
 */
export const UNSAFE =
  // oxlint-disable-next-line eslint/no-control-regex -- the escaper must match every control character to escape it
  /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu;

/**
 * Every unsafe character as its `\u` escape: the only place Flow escapes, and only when printing.
 */
export const escaped = (text: string) =>
  text.replace(UNSAFE, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);

const encode = Schema.encodeSync(Diagnostic);

// FLOW_STATE_ALLOW_UNKNOWN: the printed document is a Diagnostic's encoded data with its text, already checked.
const asJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

// FLOW_STATE_ALLOW_UNKNOWN: a detail's value is what its code's Schema holds: text, a number or null.
const shown = (value: unknown) => escaped(Predicate.isString(value) ? value : String(value));

const placeOf = (d: Diagnostic) =>
  d.path.length === 0 ? "(root)" : d.path.map((segment) => escaped(String(segment))).join(".");

const detailsOf = (d: Diagnostic) => {
  const entries = Object.entries(d.details);

  return entries.length === 0
    ? "none"
    : entries.map(([key, value]) => `${escaped(key)}=${shown(value)}`).join(", ");
};

// What separates two printed Diagnostics of one FlowError, outside JSON.
const BETWEEN = { text: "\n\n", terse: "\n", json: "," } as const satisfies Record<Format, string>;

const FORMATTERS = {
  text: (d) =>
    [
      `${d.code} (${d.classification}) in ${placeOf(d)}`,
      `  ${escaped(d.summary)}`,
      `  details ${detailsOf(d)}`,
      `  fix ${escaped(d.help)}`,
    ].join("\n"),
  terse: (d) => `${d.code} in ${placeOf(d)}; ${escaped(d.summary)}`,
  json: (d) => {
    const { summary, help } = d;

    return escaped(asJson({ ...encode(d), summary, help }));
  },
} as const satisfies Record<Format, (d: Diagnostic) => string>;

/**
 * Prints one Diagnostic, every unsafe character escaped.
 *
 * **When to use**
 *
 * To show a Diagnostic in a terminal, a log or a page: never print its fields raw.
 *
 * **Details**
 *
 * `text` (the default) prints the code and class, the path, the summary, the details and the help
 * on four lines; `terse` prints the code, the path and the summary on one line; `json` prints the
 * Diagnostic's encoded data with its summary and help, which decodes back to it. Every control
 * character, line or paragraph separator and bidirectional control in a value is printed as its
 * `\u` escape, so a value never adds a line or moves a cursor. A Diagnostic holds no location, so
 * none is printed.
 *
 * @example
 * ```ts
 * const lines = (error: FlowError) => error.diagnostics.map((d) => render(d, "terse"))
 * ```
 */
export const render = entry("render", (diagnostic: Diagnostic, format: Format = "text") =>
  FORMATTERS[format](diagnostic),
);

/**
 * Prints every Diagnostic of a FlowError in order, and nothing of its Cause.
 *
 * **When to use**
 *
 * To show a FlowError: its Cause, stack and fiber ids stay in the process.
 *
 * **Details**
 *
 * `text` separates the Diagnostics with a blank line, `terse` prints one per line, and `json`
 * prints them as one array.
 */
export const renderAll = entry("renderAll", (error: FlowError, format: Format = "text") => {
  const each = error.diagnostics.map((d) => FORMATTERS[format](d));

  return format === "json" ? `[${each.join(",")}]` : each.join(BETWEEN[format]);
});

/**
 * Prints one finding of `flow check` on one line: its severity, its code, its path, where it is
 * written, its summary and its details (its reason among them), every unsafe character escaped.
 */
export const renderFinding = (
  diagnostic: Diagnostic,
  severity: string,
  written: ReadonlyArray<string>,
) =>
  [severity, diagnostic.code, placeOf(diagnostic), ...written.map(escaped)].join(" ") +
  `; ${escaped(diagnostic.summary)} (${detailsOf(diagnostic)})`;

/**
 * Prints words on one line, separated by spaces, every unsafe character escaped: for a line a
 * command prints beside its Diagnostics.
 */
export const renderWords = (words: ReadonlyArray<string>) => words.map(escaped).join(" ");
