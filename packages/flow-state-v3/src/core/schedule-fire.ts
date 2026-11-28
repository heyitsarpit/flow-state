import { Option } from "effect";
import type { Firing } from "./schedule-decision.ts";
import { Arming, Scheduled } from "./timers.ts";
import type { ActorId } from "./world.ts";

// The key of the timer a firing came from: the one whose run carries its arming.
const firedKey = (schedules: ReadonlyMap<string, Scheduled>, firing: Firing) =>
  Option.flatMap(Option.fromUndefinedOr(schedules.get(firing.slot)), (scheduled) =>
    Option.flatMap(
      Option.fromUndefinedOr(
        Scheduled.$match(scheduled, {
          Single: ({ timer }) => [timer],
          Keyed: ({ timers }) => [...timers.values()],
        }).find(
          (timer) => Arming.$is("Armed")(timer.arming) && timer.arming.run.arming === firing.arming,
        ),
      ),
      (timer) => Option.map(timer.key, (key) => key.value),
    ),
  );

/**
 * The `Schedule` record of a timer's firing whose send a turn committed: its schedule, its
 * instance's address and the key of the timer it came from.
 */
export const fireOf = (
  actor: ActorId,
  firing: Firing,
  schedules: ReadonlyMap<string, Scheduled>,
  address: string,
) => ({
  actor,
  schedule: firing.name,
  address,
  action: "fire" as const,
  key: firedKey(schedules, firing),
  reasons: [],
  dueAt: Option.none<number>(),
  left: Option.none<number>(),
});
