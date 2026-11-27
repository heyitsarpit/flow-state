import { Option } from "effect";
import { type Entry, type EntryKey, type Holder, Releasing, Request } from "./entry-view.ts";
import { makeReleases } from "./releases.ts";
import type { Tx } from "./tx.ts";
import type { ActorId, CallId } from "./world.ts";

/**
 * Entry-table wrapper over {@link makeReleases}, releasing read entry calls on abort/replace
 * and routing `Alarm.Release` due callbacks for held read entries.
 */
export const makeEntryReleases = (
  tx: Tx,
  holdersOf: (key: EntryKey) => ReadonlyMap<string, Holder>,
  holderActor: (h: Holder) => Option.Option<ActorId>,
) => {
  const releases = makeReleases(tx, holdersOf, holderActor);

  const release = (key: EntryKey, entry: Entry) =>
    Request.$match(entry.request, {
      Idle: () => entry,
      Running: ({ call }) => {
        tx.drop("callHome", call);
        releases.releaseCall(
          call,
          Releasing.Read({ entry: key, operation: entry.read.operation, since: tx.env.now }),
        );

        return { ...entry, request: Request.Idle() };
      },
    });

  const ended = (call: CallId) => Option.isSome(releases.ended(call));

  return { release, ended, releaseDue: releases.releaseDue };
};
