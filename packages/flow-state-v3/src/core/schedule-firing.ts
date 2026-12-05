import { Option, Result } from "effect";
import type { FiringMetadata, Schedule, Series } from "./compiled.ts";
import { Next } from "./schedule-decision.ts";
import { declaredIn, declaredOn, inRange, instanceWithId, trackedAt } from "./schedule-plan.ts";
import { Arming, Cursor, type Run, Timing, type Tracked } from "./timers.ts";
import type { Tx } from "./tx.ts";
import {
  type ActivationId,
  type ActorId,
  type ArmingId,
  type Incarnation,
  trackOf,
} from "./world.ts";

// A host stepper of one timer's Effect Schedule, from its arming time.
type Stepper = (
  actor: ActorId,
  track: string,
  armedAt: number,
) => (
  series: Series,
  attempt: number,
) => Option.Option<{
  readonly ms: number;
  // FLOW_STATE_ALLOW_UNKNOWN: an Effect Schedule step's output, whatever its type.
  readonly output: unknown;
}>;

/**
 * What a timer's firing carries: its metadata for the send's mapper.
 */
export const metadataOf =
  (tx: Tx) => (schedule: Schedule, tracked: Tracked, run: Run, dueAt: number) =>
    ({
      name: schedule.name,
      attempt: run.attempt + 1,
      armedAt: run.armedAt,
      dueAt,
      firedAt: tx.env.now,
      output: Cursor.$is("Stepping")(run.cursor) ? run.cursor.output : undefined,
      key: Option.getOrUndefined(Option.map(tracked.key, (k) => k.value)),
    }) satisfies FiringMetadata;

/**
 * A firing's next step, read before its send: a Duration is done; a series steps from now, done
 * once complete, over when the step is past the timer limit or its stepper throws; a broken
 * cursor is over.
 */
export const nextOf =
  (stepper: Stepper) => (incarnation: Incarnation, slot: string, tracked: Tracked, run: Run) =>
    Cursor.$match(run.cursor, {
      Once: () => Next.Done(),
      Broken: () => Next.Over(),
      Stepping: ({ series }) => {
        const track = trackOf(slot, tracked.key);

        const step = Result.try(() =>
          stepper(incarnation.actor, track, run.armedAt)(series, run.attempt + 2),
        );

        if (Result.isFailure(step)) return Next.Over();

        return Option.match(step.success, {
          onNone: () => Next.Done(),
          onSome: ({ ms, output }) =>
            Result.match(inRange(ms), {
              onFailure: () => Next.Over(),
              onSuccess: (inside) => Next.Again({ ms: inside, output }),
            }),
        });
      },
    });

/**
 * The timer a firing names, while its arming is still live and its deadline has passed: a
 * firing queued twice for one step finds the next step not yet due.
 */
export const firingRun =
  (tx: Tx) =>
  (
    incarnation: Incarnation,
    scope: Option.Option<ActivationId>,
    schedule: string,
    track: string,
    arming: ArmingId,
  ) =>
    Option.filter(
      Option.flatMap(trackedAt(incarnation, scope, schedule, track), (tracked) =>
        Arming.$is("Armed")(tracked.arming) && Timing.$is("Due")(tracked.arming.run.timing)
          ? Option.some({
              tracked,
              run: tracked.arming.run,
              dueAt: tracked.arming.run.timing.dueAt,
            })
          : Option.none(),
      ),
      (due) => due.run.arming === arming && due.dueAt <= tx.env.now,
    );

/**
 * The schedule of an active state by placement slot or schedule name.
 */
export const scheduleNamed =
  (tx: Tx) => (incarnation: Incarnation, scope: Option.Option<ActivationId>, name: string) =>
    Option.fromUndefinedOr(
      Option.match(scope, {
        onNone: () => declaredOn(tx.machines, incarnation),
        onSome: (id) =>
          Option.match(instanceWithId(incarnation, id), {
            onNone: () => [],
            onSome: (i) => declaredIn(i.slot.fragment, i.state),
          }),
      }).find((s) => s.slot === name || s.name === name),
    );
