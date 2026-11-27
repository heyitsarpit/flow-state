import { Duration, Option } from "effect";
import { Alarm } from "./alarms.ts";
import { RuntimeDefaults } from "./defaults.ts";
import { type EntryKey, type Holder, Releasing } from "./entry-view.ts";
import { Act } from "./evidence-of.ts";
import type { Tx } from "./tx.ts";
import { type ActorId, actorKey, type CallId, Command } from "./world.ts";

/**
 * Shared release owner for interrupted Read and Stream calls: moves active calls into
 * `World.releasing`, indexes actor-owned releases in `releasingByActor`, arms the shared
 * `Alarm.Release` bound, settles releases on end, and surfaces overdue calls at the bound. A call
 * already ending on its own is awaited under the same bound without an interrupt.
 */
export const makeReleases = (
  tx: Tx,
  holdersOf: (key: EntryKey) => ReadonlyMap<string, Holder>,
  holderActor: (h: Holder) => Option.Option<ActorId>,
) => {
  const awaitCall = (call: CallId, releasing: Releasing) => {
    tx.putReleasing(call, releasing);
    tx.setAlarm(
      Alarm.Release({ call }),
      tx.env.now + Duration.toMillis(RuntimeDefaults.disposalBound),
    );
  };

  const releaseCall = (call: CallId, releasing: Releasing) => {
    awaitCall(call, releasing);
    tx.command(Command.Interrupt({ call }));
  };

  const ended = (call: CallId) => {
    const releasing = tx.world().releasing.get(call);

    if (releasing === undefined) return Option.none();

    tx.dropReleasing(call);
    tx.clearAlarm(Alarm.Release({ call }));

    if (Releasing.$is("Read")(releasing))
      tx.act(Act.ReadReleased({ operation: releasing.operation }));

    return Option.some(releasing);
  };

  const releaseDue = (call: CallId) =>
    Option.match(Option.fromUndefinedOr(tx.world().releasing.get(call)), {
      onNone: () => [],
      onSome: (rel) => {
        tx.act(Act.ReleaseOverdue());

        return Releasing.$match(rel, {
          Read: ({ entry }) => {
            const actors = [...holdersOf(entry).values()].flatMap((h) =>
              Option.toArray(holderActor(h)),
            );

            for (const actor of actors) tx.touchActor(actor);

            return actors;
          },
          Stream: ({ actor }) =>
            Option.match(actor, {
              onNone: () => [],
              onSome: (a) => {
                tx.touchActor(a);

                return tx.world().incarnations.has(actorKey(a)) ? [a] : [];
              },
            }),
        });
      },
    });

  return { awaitCall, releaseCall, ended, releaseDue };
};
