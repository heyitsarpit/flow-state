import { Life } from "./life.ts";
import { Option } from "effect";
import { alarmKey } from "./alarms.ts";
import { type AddressKey, ROOT } from "./instances.ts";
import { alarmOf, dueRunsIn, dueRunsOf, overdueIn } from "./schedule-plan.ts";
import { Scopes } from "./scopes.ts";
import type { Tx } from "./tx.ts";
import type { ActorId, Incarnation } from "./world.ts";

/**
 * An actor's schedule alarms: kept in step with its due runs after each change, and set again
 * when a use wakes it.
 */
export const makeScheduleAlarms = (tx: Tx) => {
  // Whether an actor's timers run: it is used and the Runtime is open.
  const awake = (actor: ActorId) => Life.$is("Open")(tx.world().life) && tx.used(actor);

  /**
   * Keeps an actor's schedule alarms in step with its due runs: one alarm per due run while the
   * actor is awake (used, the Runtime open), none while it sleeps; an alarm whose run left, moved
   * or stopped is cleared. `before` and `after` are the actor's incarnation around one change;
   * none when it does not exist on that side. Only the scopes the change touched move, and the
   * root's when its schedules were replaced: every other scope's runs are the same objects.
   */
  const syncAlarms = (
    before: Option.Option<Incarnation>,
    after: Option.Option<Incarnation>,
    scopes: Scopes,
  ) => {
    const keys = Scopes.$match(scopes, {
      All: () => Option.none<ReadonlySet<AddressKey>>(),
      Some: ({ scopes: touched }) =>
        Option.some(
          Option.exists(
            Option.all({ b: before, a: after }),
            ({ b, a }) => b.schedules !== a.schedules,
          )
            ? new Set([ROOT, ...touched])
            : touched,
        ),
    });

    const runsOf = (incarnation: Incarnation) =>
      Option.match(keys, {
        onNone: () => dueRunsOf(incarnation),
        onSome: (touched) => [...touched].flatMap((key) => dueRunsIn(incarnation, key)),
      });

    const wanted = Option.match(after, {
      onNone: () => [],
      onSome: (incarnation) => (awake(incarnation.actor) ? runsOf(incarnation) : []),
    }).map((due) => ({ alarm: alarmOf(due), at: due.dueAt }));

    const kept = new Set(wanted.map(({ alarm }) => alarmKey(alarm)));

    for (const incarnation of Option.toArray(before))
      for (const due of runsOf(incarnation)) {
        const alarm = alarmOf(due);

        if (!kept.has(alarmKey(alarm))) tx.clearAlarm(alarm);
      }

    for (const { alarm, at } of wanted) tx.setAlarm(alarm, at);
  };

  /**
   * Wakes an actor's schedules at a first use: each later due run has its alarm, and the runs that
   * came due while it slept are returned, in firing order, to fire once each.
   */
  const wake = (incarnation: Incarnation) => {
    const overdue = overdueIn(tx.machines, incarnation, tx.env.now);
    const late = new Set(overdue.map((d) => d.run.arming));

    if (awake(incarnation.actor))
      for (const due of dueRunsOf(incarnation))
        if (!late.has(due.run.arming)) tx.setAlarm(alarmOf(due), due.dueAt);

    return overdue;
  };

  return { syncAlarms, wake };
};
