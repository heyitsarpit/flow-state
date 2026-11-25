import { Option, Schema } from "effect";
import { Diagnostic, FlowError, render, renderAll } from "../../src/index.ts";

/**
 * What the sign-in page shows when its Runtime does not start: every problem Flow found, one per
 * line, or a plain sentence for anything that is not Flow's.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a start rejects with Flow's error or anything a service failed with.
export const startupBanner = (error: unknown) =>
  error instanceof FlowError ? renderAll(error, "text") : "Sign-in could not start.";

/**
 * A problem another tab posted to this one, as JSON: shown when it decodes as a Diagnostic, and
 * dropped otherwise, since a message from another tab is not trusted.
 */
export const postedProblem = (posted: unknown) =>
  Option.map(Schema.decodeUnknownOption(Diagnostic)(posted), (diagnostic) =>
    render(diagnostic, "text"),
  );
