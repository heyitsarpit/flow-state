import type { AnyDefinition } from "../../definition.ts";
import { door } from "../../entry.ts";
import type { Trace } from "../trace-record.ts";
import { type TraceView, traceViewOfTrace, type TraceViewOptions } from "../trace-view.ts";
import type { Cut } from "./run.ts";

/**
 * Minimal structural Story run input accepted by {@link traceView}.
 */
export type ViewableRun<Names extends string = string, Ds extends AnyDefinition = AnyDefinition> = {
  readonly trace: Trace;
  readonly checkpoints: { readonly [K in Names]: Cut<Ds> };
};

type TraceViewPublic = <
  Names extends string = never,
  Ds extends AnyDefinition = AnyDefinition,
  Full extends boolean = false,
  All extends boolean = false,
>(
  run: ViewableRun<Names, Ds>,
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- omitted options defaults all filter and detail flags
  options?: TraceViewOptions<Full, All>,
) => TraceView<Names, Ds, Full, All>;

/**
 * Projects a finished Story run into the flat, sanitized plain-JS view shared with `flow trace --format json`.
 *
 * **When to use**
 *
 * In tests and code-mode scripts that inspect events, checkpoints or memory diffs directly in process
 * without CLI startup overhead.
 *
 * **Details**
 *
 * Strips `Flow.private` fields by default (pass `{ includePrivate: true }` to keep them), hides
 * routine `Task`, `Report` and `flush landed` `Write` noise unless `{ all: true }`, aliases long
 * attempt ids (`pay#1`), emits shallow `diff` records on `published` events by default (`{ full: true }`
 * adds full `memory`), and escapes terminal control and bidirectional characters.
 *
 * @example
 * ```ts
 * const view = traceView(run)
 * const issues = view.events.filter((e) => e.kind === "issue" || e.kind === "denied")
 * ```
 */
export const traceView: TraceViewPublic = door(
  "traceView",
  (
    run: ViewableRun,
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- omitted options defaults all filter and detail flags
    options?: TraceViewOptions,
  ) => traceViewOfTrace(run.trace, run.checkpoints, options),
);
