import { Duration, Option } from "effect";
import { Alarm } from "./alarms.ts";
import { RuntimeDefaults } from "./defaults.ts";
import type { EntityJudge } from "./entity-judge.ts";
import { type EntityKey, entityKeyOf } from "./entity-record.ts";
import type { StoreContext } from "./entity-store-context.ts";
import type { World } from "./world.ts";

/**
 * The owner of `World.entityStore.unheld` and the `CollectEntity` alarm (`entityGcTime`): a record
 * no answer, claim, queue, mark, forced repair or doubt holds starts its collection clock, and one
 * still unheld when the clock runs out is removed through the record judge.
 */
export const makeEntityCollect = (ctx: StoreContext, judge: EntityJudge) => {
  const { tx, state, set, answersHolding } = ctx;
  const { remove } = judge;

  // The records an answer, a claim, a queue, a mark, a forced repair or a doubt holds.
  const heldRecords = () => {
    const held = new Set<EntityKey>();
    const s = state();

    for (const key of [
      ...s.queues.keys(),
      ...s.marks.keys(),
      ...s.forced.keys(),
      ...s.unechoed.keys(),
    ])
      held.add(key);

    for (const kept of s.kept)
      for (const c of kept.claims) held.add(entityKeyOf(c.entity, c.keyText));

    for (const lane of tx.world().lanes.values())
      for (const c of lane.head.claims) held.add(entityKeyOf(c.entity, c.keyText));

    for (const { lane } of s.settling.values())
      for (const c of lane.head.claims) held.add(entityKeyOf(c.entity, c.keyText));

    answersHolding((ek) => {
      held.add(ek);

      return false;
    });

    return held;
  };

  // The collection clocks after a step: started for a record that lost its last holder, stopped
  // for one held again or gone.
  const clocks = (held: ReadonlySet<EntityKey>) => {
    const unheld = new Map(state().unheld);
    const now = tx.env.now;
    const gc = Duration.toMillis(RuntimeDefaults.entityGcTime);

    for (const ek of state().records.keys())
      if (held.has(ek) && unheld.delete(ek)) tx.clearAlarm(Alarm.CollectEntity({ record: ek }));
      else if (!held.has(ek) && !unheld.has(ek)) {
        unheld.set(ek, now);
        tx.setAlarm(Alarm.CollectEntity({ record: ek }), now + gc);
      }

    for (const ek of [...unheld.keys()].filter((k) => !state().records.has(k))) {
      unheld.delete(ek);
      tx.clearAlarm(Alarm.CollectEntity({ record: ek }));
    }

    return unheld;
  };

  /**
   * The step ended: a record that lost its last holder starts its collection clock, and one held
   * again stops it. Judged only when the step changed the store or the entries.
   */
  const stepEnds = (before: World) => {
    const world = tx.world();

    if (
      world.entityStore === before.entityStore &&
      world.entries === before.entries &&
      world.lanes === before.lanes
    )
      return;

    const unheld = clocks(heldRecords());
    const was = state().unheld;

    if (unheld.size !== was.size || [...unheld].some(([k, v]) => was.get(k) !== v))
      set({ ...state(), unheld });
  };

  /**
   * A record's collection came due: one still unheld is removed, with its saved record.
   */
  const collectDue = (record: string) =>
    Option.map(
      Option.fromUndefinedOr(
        [...state().unheld.keys()].find((ek) => ek === record && state().records.has(ek)),
      ),
      (ek) => {
        const unheld = new Map(state().unheld);
        unheld.delete(ek);
        set({ ...state(), unheld });
        remove(ek);
      },
    );

  return { stepEnds, collectDue };
};
