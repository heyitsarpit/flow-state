import { Equal, Option, Predicate } from "effect";
import type { Values } from "./compiled.ts";
import type { AddressKey } from "./instances.ts";
import { readKeyOf } from "./placings.ts";
import {
  localOpName,
  readPositionCursor,
  type StreamBookmarks,
  type StreamOp,
} from "./stream-bookmarks.ts";
import type { StreamSessions } from "./stream-session.ts";
import { pick, type Tx } from "./tx.ts";
import { actorKey, type Incarnation, type OwnedBy, subjectOf } from "./world.ts";
import { EMPTY_BOOKMARK, type StreamSession, StreamTarget } from "./stream-world.ts";

/**
 * The commands a machine gives its stream sessions: `O.x.refetch(k?)` forgets the bookmarks and
 * reopens, and a bookmark set moves a key's saved position.
 */
export const makeStreamRefetch = (tx: Tx, bookmarks: StreamBookmarks, sessions: StreamSessions) => {
  const { opOfTarget, writeBookmark } = bookmarks;
  const { clearSessionAlarms, releasePhaseCalls, openSession } = sessions;

  const clearRefetchBookmarks = (
    incarnation: Incarnation,
    operation: StreamOp,
    subject: Option.Option<AddressKey>,
    keyTextFilter: Option.Option<string>,
  ) => {
    const target = StreamTarget.ActorHolder({
      actor: incarnation.actor,
      subject,
      operation: operation.name,
    });

    if (Option.isSome(keyTextFilter)) {
      writeBookmark(target, operation.name, keyTextFilter.value, () => EMPTY_BOOKMARK);

      return;
    }

    const localOp = localOpName(incarnation, subject, operation.name);

    if (Option.isNone(subject)) {
      for (const kt of incarnation.bookmarks.get(localOp)?.keys() ?? [])
        writeBookmark(target, operation.name, kt, () => EMPTY_BOOKMARK);

      return;
    }

    const inst = incarnation.instances.get(subject.value);

    if (inst !== undefined)
      for (const kt of inst.bookmarks.get(localOp)?.keys() ?? [])
        writeBookmark(target, operation.name, kt, () => EMPTY_BOOKMARK);
  };

  const matchesRefetchSession = (
    session: StreamSession,
    operationName: string,
    subject: Option.Option<AddressKey>,
    keyTextFilter: Option.Option<string>,
  ) => {
    if (
      !StreamTarget.$is("ActorHolder")(session.target) ||
      session.operation !== operationName ||
      !Equal.equals(session.target.subject, subject)
    )
      return false;

    return Option.isNone(keyTextFilter) || session.keyText === keyTextFilter.value;
  };

  const refetch = (
    incarnation: Incarnation,
    operation: StreamOp,
    owner: OwnedBy,
    key: Option.Option<Values>,
  ) => {
    const subject = subjectOf(owner);

    const keyTextFilter = Option.flatMap(key, (k) =>
      operation.walk.keyText(pick(k, operation.keyFields)),
    );

    if (Option.isSome(keyTextFilter) || Option.isNone(key))
      clearRefetchBookmarks(incarnation, operation, subject, keyTextFilter);

    const actorSessionIds = [...(tx.world().streamsOfActor.get(actorKey(incarnation.actor)) ?? [])];

    for (const sid of actorSessionIds) {
      const session = tx.world().streams.get(sid);

      if (
        session === undefined ||
        !matchesRefetchSession(session, operation.name, subject, keyTextFilter)
      )
        continue;

      const freshOp = opOfTarget(session.target, session.operation);

      if (Option.isNone(freshOp)) continue;

      clearSessionAlarms(session);
      releasePhaseCalls(session);
      openSession(
        {
          ...session,
          reconnectAttempt: 0,
          reconnectSeries: Option.none(),
          reconnectCause: Option.none(),
          restoredRetryUsed: false,
          idleGraceApplied: false,
          failure: Option.none(),
          latestValue: Option.none(),
          currentValue: Option.none(),
        },
        freshOp.value,
        "Refetch",
        false,
      );
    }
  };

  const setBookmark = (
    incarnation: Incarnation,
    operation: StreamOp,
    owner: OwnedBy,
    selected: Values,
  ) => {
    const subject = subjectOf(owner);
    const rawKey = Object.hasOwn(selected, "key") ? tx.env.admit(selected["key"]) : selected;
    const isRecordKey = (v: unknown): v is Values => Predicate.isObject(v) && !Array.isArray(v);
    const keyCandidate = isRecordKey(rawKey) ? rawKey : selected;
    const kt = readKeyOf(operation, keyCandidate);

    if (Option.isNone(kt)) return;

    const atVal = Object.hasOwn(selected, "at")
      ? Option.map(Option.fromUndefinedOr(selected["at"]), (v) => tx.env.admit(v))
      : readPositionCursor(operation, tx.env.admit(selected));

    const target = StreamTarget.ActorHolder({
      actor: incarnation.actor,
      subject,
      operation: operation.name,
    });

    writeBookmark(target, operation.name, kt.value, (b) => ({ ...b, at: atVal }));
  };

  return { refetch, setBookmark };
};

/**
 * The steps of {@link makeStreamRefetch}.
 */
export type StreamRefetch = ReturnType<typeof makeStreamRefetch>;
