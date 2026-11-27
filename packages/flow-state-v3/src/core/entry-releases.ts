import { Duration, Option } from "effect";
import { Alarm } from "./alarms.ts";
import { RuntimeDefaults } from "./defaults.ts";
import { type Entry, type EntryKey, type Holder, Request } from "./entry-view.ts";
import { Act } from "./evidence-of.ts";
import type { Tx } from "./tx.ts";
import { type ActorId, type CallId, Command } from "./world.ts";

/**
 * The releasing calls of the entry table, the only writer of `releasing` and of the Release
 * alarms: a call told to stop is held until it ends, and its alarm comes due one disposal bound
 * after the release.
 */
export const makeEntryReleases = (
  tx: Tx,
  holdersOf: (key: EntryKey) => ReadonlyMap<string, Holder>,
  holderActor: (h: Holder) => Option.Option<ActorId>,
) => {
  /**
   * Release: the running call is told to stop and leaves the entry, which is Idle at once.
   */
  // RETURN_TYPE: the entry's own type, Idle after.
  const release = (key: EntryKey, entry: Entry): Entry =>
    Request.$match(entry.request, {
      Idle: () => entry,
      Running: ({ call }) => {
        tx.drop("callHome", call);
        tx.putReleasing(call, {
          entry: key,
          operation: entry.read.operation,
          since: tx.env.now,
        });
        tx.setAlarm(
          Alarm.Release({ call }),
          tx.env.now + Duration.toMillis(RuntimeDefaults.disposalBound),
        );
        tx.command(Command.Interrupt({ call }));

        return { ...entry, request: Request.Idle() };
      },
    });

  /**
   * A call ended: one that was released is dropped with its alarm, evidence `Released`. Returns
   * whether it was.
   */
  const ended = (call: CallId) => {
    const releasing = tx.world().releasing.get(call);

    if (releasing === undefined) return false;

    tx.dropReleasing(call);
    tx.clearAlarm(Alarm.Release({ call }));
    tx.act(Act.ReadReleased({ operation: releasing.operation }));

    return true;
  };

  /**
   * A Release alarm came due: the call still runs past the disposal bound. Nothing is written but
   * evidence `ReleaseOverdue`, once; returns the identities that hold its entry's key, whose
   * snapshots now show it overdue.
   */
  const releaseDue = (call: CallId) =>
    Option.match(Option.fromUndefinedOr(tx.world().releasing.get(call)), {
      onNone: () => [],
      onSome: ({ entry }) => {
        tx.act(Act.ReleaseOverdue());

        const actors = [...holdersOf(entry).values()].flatMap((h) =>
          Option.toArray(holderActor(h)),
        );

        for (const actor of actors) tx.touchActor(actor);

        return actors;
      },
    });

  return { release, ended, releaseDue };
};
