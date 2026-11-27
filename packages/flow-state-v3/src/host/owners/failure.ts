import { Array as Arr, Cause, Effect, Exit, Option } from "effect";
import {
  type Diagnostic,
  diagnosticOf,
  type Finding,
  FlowError,
  flowErrorOver,
} from "../../error.ts";
import { defect } from "../../core/defect.ts";
import { type Heard, interruptsOf } from "./owners.ts";

/**
 * What one crossing of cleanup found: the work's own failure first, when it failed, each failed
 * cleanup where it ran, a failed forget's diagnostics, and a close still running at its bound.
 */
export type Crossing = {
  readonly where: ReadonlyArray<string>;
  readonly reason: "Closing" | "RunEnded";
  readonly primary: ReadonlyArray<{
    readonly finding: Finding;
    // FLOW_STATE_ALLOW_UNKNOWN: the work fails with whatever it raised.
    readonly cause: Cause.Cause<unknown>;
  }>;
  readonly cleanups: ReadonlyArray<Heard>;
  readonly forget: ReadonlyArray<Diagnostic>;
  readonly overdue: ReadonlyArray<Finding>;
};

type Phase = "work" | "forget" | "services";

// The phase a failed cleanup ran in: the Runtime's work, its forget, or its services' release.
// RETURN_TYPE: the phase union, which a read of a path's first segment widens to string.
const phaseOf = (heard: Heard): Phase =>
  heard.at[0] === "services" || heard.at[0] === "forget" ? heard.at[0] : "work";

// One failed cleanup as its own CleanupFailed, at the crossing, its phase and where it ran,
// classed by its own Cause.
const cleanupFailed = (where: Crossing["where"], reason: Crossing["reason"]) => (heard: Heard) =>
  diagnosticOf(
    { code: "CleanupFailed", path: [...where, ...heard.at], details: { reason } },
    Option.some(heard.cause),
  );

/**
 * One FlowError for a crossing of cleanup, or none when nothing failed: the work's own failure
 * first, then one CleanupFailed per failed cleanup in phase order (the work's, the forget's
 * failure, the services'), then an overdue close; its Cause keeps every failure whole.
 *
 * **Details**
 *
 * Each diagnostic is classed by its own Cause: an interrupted work's own failure stays an
 * Interruption beside a cleanup that died. Two cleanups that failed with equal errors are two
 * diagnostics, and one reason in the combined Cause.
 */
export const failureOf = ({ where, reason, primary, cleanups, forget, overdue }: Crossing) => {
  const inPhase = (phase: Phase) =>
    cleanups.filter((h) => phaseOf(h) === phase).map(cleanupFailed(where, reason));

  const diagnostics = [
    ...primary.map((p) => diagnosticOf(p.finding, Option.some(p.cause))),
    ...inPhase("work"),
    ...forget,
    ...inPhase("forget"),
    ...inPhase("services"),
    ...overdue.map((f) => diagnosticOf(f, Option.none())),
  ];

  const cause = [...primary.map((p) => p.cause), ...cleanups.map((h) => h.cause)].reduce(
    (all, one) => Cause.combine(all, one),
    Cause.empty,
  );

  return Arr.match(diagnostics, {
    onEmpty: () => Option.none<FlowError>(),
    onNonEmpty: (found) => Option.some(flowErrorOver(found, cause)),
  });
};

/**
 * A runPromise's rejection: its Effect's own failure, classed by its own Cause (an interrupt alone
 * for an aborted run), then the cleanup that failed beside an interrupt, classed by its whole
 * Cause; the FlowError keeps the Cause whole.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a host Effect fails with its own error.
export const runFailure = (cause: Cause.Cause<unknown>) => {
  const interrupted = Cause.hasInterrupts(cause);
  const cleanups = interrupted && !Cause.hasInterruptsOnly(cause) ? [{ cause, at: [] }] : [];

  const failure = failureOf({
    where: ["runPromise"],
    reason: "RunEnded",
    primary: [
      {
        finding: { code: "RunFailed", path: ["runPromise"], details: {} },
        cause: interrupted ? interruptsOf(cause) : cause,
      },
    ],
    cleanups,
    forget: [],
    overdue: [],
  });

  return Option.getOrElse(failure, () => defect("a run's failure has no diagnostic"));
};

/**
 * Converts a stopped Runtime's exit into a `FlowError` failure while preserving its original die cause.
 */
// RETURN_TYPE: preserves FlowError in the typed failure channel alongside the driver's stopped cause.
export const stoppedRuntimeFailure = (
  ended: Effect.Effect<void>,
  // FLOW_STATE_ALLOW_UNKNOWN: maps raw stop defects into the host's FlowError failure.
  onDefect: (defect: unknown) => FlowError,
): Effect.Effect<never, FlowError> =>
  Effect.gen(function* () {
    const exit = yield* Effect.exit(ended);

    if (Exit.isFailure(exit)) {
      // FLOW_STATE_ALLOW_UNKNOWN: inspects any Cause failure value before converting raw defects.
      const existing: Option.Option<unknown> = Cause.findErrorOption(exit.cause);

      const error = Option.match(existing, {
        onSome: (err) => (err instanceof FlowError ? err : onDefect(err)),
        onNone: () => onDefect(Cause.squash(exit.cause)),
      });

      return yield* Effect.failCause(Cause.combine(Cause.fail(error), exit.cause));
    }

    return yield* Effect.fail(onDefect(new Error("runtime stopped")));
  });

/**
 * Runs both effects in sequence even if the first fails, combining both failures cleanly.
 */
// RETURN_TYPE: unifies the error channel as FlowError across both lifecycle cleanup effects.
export const sequenceEffects = (
  first: Effect.Effect<void, FlowError>,
  second: Effect.Effect<void, FlowError>,
): Effect.Effect<void, FlowError> =>
  Effect.gen(function* () {
    const firstExit = yield* Effect.exit(first);
    const secondExit = yield* Effect.exit(second);

    return yield* Exit.match(secondExit, {
      onFailure: (cause) =>
        Exit.isFailure(firstExit)
          ? Effect.failCause(Cause.combine(firstExit.cause, cause))
          : Effect.failCause(cause),
      onSuccess: () =>
        Exit.isFailure(firstExit) ? Effect.failCause(firstExit.cause) : Effect.void,
    });
  });
