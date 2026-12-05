import { Console, Effect, Schema } from "effect";
import { Diagnostic, type FlowError } from "../../error.ts";
import { encodeJson, type JsonValue, toJsonValue } from "../trace-sanitize.ts";

/**
 * Schema-backed JSON status values for the CLI envelope (`CommandLine O3`).
 */
export type EnvelopeStatus = "completed" | "equal" | "different" | "incomplete" | "failed";

/**
 * Unified version-1 CLI JSON envelope emitted to stdout on success/findings or stderr on failure.
 */
export type CliEnvelope = {
  readonly version: 1;
  readonly command: string;
  readonly status: EnvelopeStatus;
  readonly data: JsonValue;
  readonly diagnostics: ReadonlyArray<JsonValue>;
};

const encodeDiagnostic = Schema.encodeSync(Diagnostic);

/**
 * Encodes one {@link Diagnostic} into a sanitized plain JSON value including `summary` and `help`.
 */
export const diagnosticJson = (diagnostic: Diagnostic) =>
  toJsonValue({
    ...encodeDiagnostic(diagnostic),
    summary: diagnostic.summary,
    help: diagnostic.help,
  });

/**
 * Formats a {@link CliEnvelope} as a sanitized single-line JSON string.
 */
export const formatEnvelope = (envelope: CliEnvelope) => encodeJson(toJsonValue(envelope));

/**
 * Writes a version-1 JSON envelope to stdout.
 */
export const writeJsonOut = (
  command: string,
  status: EnvelopeStatus,
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue permits JSON null per RFC 8259
  data: JsonValue,
  diagnostics: ReadonlyArray<Diagnostic> = [],
) =>
  Console.log(
    formatEnvelope({
      version: 1,
      command,
      status,
      data,
      diagnostics: diagnostics.map(diagnosticJson),
    }),
  );

/**
 * Writes a version-1 JSON failure envelope to stderr.
 */
export const writeJsonErr = (
  command: string,
  diagnostics: ReadonlyArray<Diagnostic>,
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue permits JSON null when error carries no partial data
  data: JsonValue = null,
) =>
  Console.error(
    formatEnvelope({
      version: 1,
      command,
      status: "failed",
      data,
      diagnostics: diagnostics.map(diagnosticJson),
    }),
  );

/**
 * Formats an error refusal (`FlowError`) in either text or JSON envelope form and exits 2.
 */
export const printFailureEnvelope = (
  command: string,
  error: FlowError,
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JsonValue permits JSON null when error carries no partial data
  data: JsonValue = null,
) => Effect.as(writeJsonErr(command, error.diagnostics, data), 2);

const VALUE_FLAGS = new Set([
  "--project-root",
  "--app",
  "--format",
  "--step",
  "--actor",
  "--limit",
]);

/**
 * Whether raw CLI argv requests `--format json` (even when parsing fails early).
 */
export const wantsJsonFormat = (argv: ReadonlyArray<string>) => {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (arg === "--format=json") return true;

    if (arg === "--format" && argv[i + 1] === "json") return true;
  }

  return false;
};

const KNOWN_SINGLE_LEAVES = new Set(["check", "trace", "graph", "explain"]);

const extractPositionals = (argv: ReadonlyArray<string>) => {
  const positionals: Array<string> = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (arg === undefined) continue;

    if (!arg.startsWith("--")) {
      positionals.push(arg);
      continue;
    }

    if (!arg.includes("=") && VALUE_FLAGS.has(arg)) i += 1;
  }

  return positionals;
};

/**
 * Extracts the leaf command name (`check`, `story list`, `story run`, `trace`, or `flow`) from raw argv.
 */
export const commandLeafOf = (argv: ReadonlyArray<string>) => {
  const positionals = extractPositionals(argv);
  const first = positionals[0];
  const second = positionals[1];

  if (first === "story" && (second === "list" || second === "run")) return `story ${second}`;

  if (first !== undefined && KNOWN_SINGLE_LEAVES.has(first)) return first;

  return first ?? "flow";
};
