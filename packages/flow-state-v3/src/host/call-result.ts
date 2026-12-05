import { Cause, type Exit, Option } from "effect";
import { CallResult } from "../core/input.ts";
import { OutcomeFailure, OutcomeUnknown, tagOf } from "../flow.ts";
import { defectCause, Ending, judge } from "./owners/owners.ts";

/**
 * How a call ended, as the core hears it: Flow's own marks, then a plain error as a failure; an
 * interrupted call is Interrupted, its cleanup's failure being its Owner's. A write's
 * `Cause.TimeoutError` is unknown, since a write that timed out may still have happened; a read's
 * is a failure like any other.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a call's value and error are the contract's own.
export const resultOf = (kind: "read" | "write") => (ending: Ending<unknown>) =>
  Ending.$match(ending, {
    Done: ({ value }) => CallResult.Success({ value }),
    Died: (died) => CallResult.Defect({ cause: defectCause(died) }),
    Interrupted: () => CallResult.Interrupted(),
    Failed: ({ error }) => {
      if (error instanceof OutcomeUnknown)
        return CallResult.Unknown({ reason: tagOf(error.error), error: error.error });

      if (error instanceof OutcomeFailure)
        return CallResult.Failure({ reason: tagOf(error.error), error: error.error });

      if (kind === "write" && Cause.isTimeoutError(error))
        return CallResult.Unknown({ reason: "TimeoutError", error });

      return CallResult.Failure({ reason: tagOf(error), error });
    },
  });

/**
 * How a stream source's own end reaches the core, before its cleanup runs: done or failed as a
 * call's result, and none for an interrupt, which settles with the call itself.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a source's failure is the contract's own error.
export const sourceEndOf = (exit: Exit.Exit<void, unknown>) =>
  Option.liftPredicate(judge(exit).ending, (ending) => !Ending.$is("Interrupted")(ending)).pipe(
    Option.map(resultOf("read")),
  );
