import { Option } from "effect";
import type { Values } from "./compiled.ts";
import type { ScheduleAction } from "./evidence.ts";
import { Arming, Timing, type Tracked, valueOf } from "./timers.ts";

/**
 * A timer change the decision records: an arm, a restart, a disarm, a pause or a resume, with the
 * timer's key, its reasons, when it is due and the time a pause left.
 */
export type Seen = {
  readonly action: Exclude<ScheduleAction, "fire">;
  readonly key: Option.Option<Values>;
  readonly reasons: ReadonlyArray<string>;
  readonly dueAt: Option.Option<number>;
  readonly left: Option.Option<number>;
};

// When an arming is due: none while it is held.
const dueOf = (arming: Arming) =>
  Arming.$is("Armed")(arming)
    ? Timing.$match(arming.run.timing, {
        Due: ({ dueAt }) => Option.some(dueAt),
        Held: () => Option.none<number>(),
      })
    : Option.none<number>();

/**
 * The arm, restart or disarm a decision made of a timer: a start that armed it while it ran (and
 * not by its own firing) restarts it; the turn's disarm of a running timer disarms it.
 */
// RETURN_TYPE: the decision's Seen list, its actions kept as their literals.
export const changeSeen = (
  timer: Tracked,
  arming: Arming,
  cause: { readonly mine: boolean; readonly armedNow: boolean; readonly disarmed: boolean },
): ReadonlyArray<Seen> => {
  const running = Arming.$is("Armed")(timer.arming);

  const noted = {
    key: Option.map(timer.key, (k) => k.value),
    reasons: valueOf(timer.reasons),
    left: Option.none<number>(),
  };

  if (cause.armedNow && Arming.$is("Armed")(arming))
    return [{ ...noted, action: running && !cause.mine ? "restart" : "arm", dueAt: dueOf(arming) }];

  return running && Arming.$is("Idle")(arming) && cause.disarmed
    ? [{ ...noted, action: "disarm", dueAt: Option.none() }]
    : [];
};
