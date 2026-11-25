import { Predicate, Result, Schema } from "effect";
import { compiledOf, findingsOf } from "../src/host/internals.ts";
import { Diagnostic, FlowError } from "../src/index.ts";

const encode = Schema.encodeSync(Diagnostic);
const decode = Schema.decodeSync(Diagnostic);

// A finding's diagnostic with its path read from the id of what it was found in.
const relative = (d: Diagnostic) => decode({ ...encode(d), path: d.path.slice(1) });

/**
 * Runs a construction as starting it would: a machine or a definition it made with findings raises
 * one FlowError of them, each path read from the machine's or the definition's id.
 */
export const started = <A>(construct: () => A) => {
  const value = construct();
  const [first, ...rest] = findingsOf(value);

  if (first === undefined) return value;

  const raised = Result.try({
    try: () =>
      Predicate.hasProperty(value, "definition")
        ? compiledOf(value)
        : new FlowError({
            code: first.code,
            diagnostics: [
              new Diagnostic({ ...first, classification: "Failure" }),
              ...rest.map((f) => new Diagnostic({ ...f, classification: "Failure" })),
            ],
          }),
    // FLOW_STATE_ALLOW_UNKNOWN: what starting it raised.
    catch: (error: unknown) => error,
  });

  const error = Result.isFailure(raised) ? raised.failure : Result.getOrUndefined(raised);

  if (!(error instanceof FlowError)) return value;

  // oxlint-disable-next-line lint-bomb/no-throw-in-core -- the test reads a refusal as the construction threw it
  throw new FlowError({
    code: error.code,
    diagnostics: [relative(error.diagnostics[0]), ...error.diagnostics.slice(1).map(relative)],
    cause: error.cause,
  });
};

/**
 * Each diagnostic of a refused construction as `[code, path]`, the path dot-joined, or as `told`
 * reads it; none when the construction is accepted. A construction is read as starting it would:
 * its findings, each path from the id of what it was found in. A throw that is not a FlowError
 * reads as `["Thrown", its text]`.
 */
export const refusal = (
  construct: () => unknown,
  told: (d: Diagnostic) => ReadonlyArray<string> = (d) => [d.code, d.path.join(".")],
) =>
  Result.match(
    // FLOW_STATE_ALLOW_UNKNOWN: whatever the construction threw.
    Result.try({ try: () => started(construct), catch: (error: unknown) => error }),
    {
      onSuccess: () => [],
      onFailure: (error) =>
        error instanceof FlowError ? error.diagnostics.map(told) : [["Thrown", String(error)]],
    },
  );
