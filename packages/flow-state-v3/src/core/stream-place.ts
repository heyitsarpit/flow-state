import { Equal, Option, Predicate, Result } from "effect";
import { callSlot, Operation, type Values } from "./compiled.ts";
import { holderName } from "./entry-view.ts";
import { Act } from "./evidence-of.ts";
import { type AddressKey, ROOT } from "./instances.ts";
import { type Active, asOptionalSingleInput, readKeyOf } from "./placings.ts";
import { Scopes } from "./scopes.ts";
import {
  holderEntryKey,
  localOpName,
  readPositionCursor,
  type StreamBookmarks,
  streamSessionKey,
  type StreamOp,
} from "./stream-bookmarks.ts";
import type { StreamSessions } from "./stream-session.ts";
import { pick, type Tx } from "./tx.ts";
import {
  actorKey,
  type Incarnation,
  type Issue,
  IssueSource,
  type OwnedBy,
  subjectOf,
} from "./world.ts";
import {
  EMPTY_BOOKMARK,
  type StreamHolder,
  StreamPhase,
  type StreamSession,
  StreamTarget,
} from "./stream-world.ts";

const holderInTouchedScope = (holder: StreamHolder, scopes: Scopes) =>
  Scopes.$match(scopes, {
    All: () => true,
    Some: ({ scopes: touchedScopes }) =>
      touchedScopes.has(Option.getOrElse(holder.subject, () => ROOT)),
  });

const recordPlacementDefect = (
  tx: Tx,
  incarnation: Incarnation,
  operation: string,
  slot: string,
  hName: string,
  nextPlacementIssues: Map<string, Issue>,
) => {
  nextPlacementIssues.set(hName, {
    source: IssueSource.Placement({ operation }),
    code: "Defect",
    slot: Option.some(slot),
  });
  tx.refuse(
    incarnation.actor,
    { code: "Defect", slot: Option.some(slot) },
    Option.some({ operation, attempt: Option.none() }),
  );
};

export const makeStreamPlacements = (
  tx: Tx,
  bookmarks: StreamBookmarks,
  sessions: StreamSessions,
) => {
  const { opOfTarget, writeBookmark, scopeMemoryOf } = bookmarks;
  const { clearSessionAlarms, releasePhaseCalls, openSession } = sessions;

  const holderStillMatches = (
    operations: ReadonlyMap<string, Operation>,
    holder: StreamHolder,
    active: ReadonlyMap<string, Active>,
  ) => {
    const match = active.get(
      holderName({ operation: holder.operation, subject: holder.subject, key: holder.holderKey }),
    );

    if (match === undefined) return false;

    const op = operations.get(holder.operation);

    if (op === undefined || !Operation.$is("Stream")(op)) return false;

    const selected = Option.match(match.input, {
      onNone: () =>
        asOptionalSingleInput(
          match.placing.select.slot,
          callSlot(match.placing.select, match.view),
        ),
      onSome: (inputRes) => Result.map(inputRes, Option.some),
    });

    if (Result.isFailure(selected)) return true;

    if (Option.isNone(selected.success)) return false;

    const kt = readKeyOf(op, tx.env.admit(selected.success.value));

    return Option.isSome(kt) && kt.value === holder.keyText;
  };

  const unplaceEmptySession = (
    session: StreamSession,
    op: Option.Option<StreamOp>,
    unplacedKeyTextsByOp: Map<string, string>,
  ) => {
    if (Option.isSome(op) && Option.isSome(op.value.fills)) {
      const mem = scopeMemoryOf(session.target);
      const fillsField = op.value.fills.value;

      if (Option.isSome(mem) && Array.isArray(mem.value[fillsField])) {
        if (mem.value[fillsField].length === 0)
          writeBookmark(session.target, session.operation, session.keyText, (b) => ({
            ...b,
            filled: false,
          }));
        else unplacedKeyTextsByOp.set(session.operation, session.keyText);
      }
    }

    clearSessionAlarms(session);
    releasePhaseCalls(session);
    tx.dropStream(session.id);
  };

  const dropNonMatchingHolders = (
    holders: ReadonlyMap<string, StreamHolder>,
    holderLife: Incarnation["id"],
    operations: ReadonlyMap<string, Operation>,
    scopes: Scopes,
    active: ReadonlyMap<string, Active>,
  ) => {
    const nextHolders = new Map(holders);
    let changed = false;

    for (const [hKey, holder] of holders) {
      if (
        holder.life === holderLife &&
        holderInTouchedScope(holder, scopes) &&
        !holderStillMatches(operations, holder, active)
      ) {
        nextHolders.delete(hKey);
        changed = true;
      }
    }

    return changed ? Option.some(nextHolders) : Option.none();
  };

  const updateHoldersOnUnplace = (
    session: StreamSession,
    holderLife: Incarnation["id"],
    operations: ReadonlyMap<string, Operation>,
    scopes: Scopes,
    active: ReadonlyMap<string, Active>,
    unplacedKeyTextsByOp: Map<string, string>,
  ) => {
    const holders = tx.world().streamHolders.get(session.keyTextKey);

    if (holders === undefined || holders.size === 0) return;

    const nextHolders = dropNonMatchingHolders(holders, holderLife, operations, scopes, active);

    if (Option.isNone(nextHolders)) return;

    tx.setStreamHolders(session.keyTextKey, nextHolders.value);

    if (nextHolders.value.size === 0) {
      const op = operations.get(session.operation);

      unplaceEmptySession(
        session,
        op !== undefined && Operation.$is("Stream")(op) ? Option.some(op) : Option.none(),
        unplacedKeyTextsByOp,
      );
    }
  };

  const checkFillsKeySwitch = (
    fillsField: string,
    target: StreamTarget,
    operationName: string,
    keyText: string,
    unplacedKeyTextsByOp: ReadonlyMap<string, string>,
  ) => {
    const mem = scopeMemoryOf(target);

    const nonEmpty =
      Option.isSome(mem) &&
      Array.isArray(mem.value[fillsField]) &&
      mem.value[fillsField].length > 0;

    if (!nonEmpty) writeBookmark(target, operationName, keyText, (b) => ({ ...b, filled: false }));

    const switchedFrom = unplacedKeyTextsByOp.get(operationName);

    if (nonEmpty && switchedFrom !== undefined && switchedFrom !== keyText)
      tx.act(
        Act.Reported({
          code: "FillsOtherKey",
          record: Option.none(),
          reason: `operation ${operationName} switched from key ${switchedFrom} to ${keyText} while ${fillsField} remained populated`,
        }),
      );
  };

  const checkFillsAndContractDuplicates = (
    incarnation: Incarnation,
    op: StreamOp,
    target: StreamTarget,
    operationName: string,
    keyText: string,
    unplacedKeyTextsByOp: ReadonlyMap<string, string>,
  ) => {
    if (Option.isSome(op.fills))
      checkFillsKeySwitch(op.fills.value, target, operationName, keyText, unplacedKeyTextsByOp);

    const subjectText = StreamTarget.$is("ActorHolder")(target)
      ? Option.getOrElse(target.subject, () => "")
      : "";

    const contractScope = `${actorKey(incarnation.actor)}\u0000${subjectText}\u0000${op.contract}\u0000${keyText}`;
    const existingSameContract = tx.world().streamsByContractKey.get(contractScope);

    if (existingSameContract !== undefined && existingSameContract.size > 0)
      tx.act(
        Act.Reported({
          code: "DuplicateSession",
          record: Option.none(),
          reason: `operations on ${op.contract} bound identical key ${keyText} in the same actor scope`,
        }),
      );
  };

  const openNewPlacedSession = (
    incarnation: Incarnation,
    op: StreamOp,
    target: StreamTarget,
    operationName: string,
    keyText: string,
    admittedInput: Values,
    sKey: string,
    unplacedKeyTextsByOp: ReadonlyMap<string, string>,
  ) => {
    checkFillsAndContractDuplicates(
      incarnation,
      op,
      target,
      operationName,
      keyText,
      unplacedKeyTextsByOp,
    );

    openSession(
      {
        id: tx.mint("stream"),
        keyTextKey: sKey,
        target,
        operation: operationName,
        contract: op.contract,
        key: pick(admittedInput, op.keyFields),
        keyText,
        input: admittedInput,
        generation: 0,
        phase: StreamPhase.Reconnecting({ dueAt: Option.none() }),
        idleDueAt: Option.none(),
        idleGraceApplied: false,
        reconnectAttempt: 0,
        reconnectSeries: Option.none(),
        reconnectCause: Option.none(),
        restoredRetryUsed: false,
        drop: Option.none(),
        failure: Option.none(),
        latestValue: Option.none(),
        currentValue: Option.none(),
      },
      op,
      "Initial",
      false,
    );
  };

  const resolveStreamPlacementInput = (
    incarnation: Incarnation,
    op: StreamOp,
    entry: Active,
    hName: string,
    nextPlacementIssues: Map<string, Issue>,
  ) => {
    const rawResult = Option.match(entry.input, {
      onNone: () =>
        asOptionalSingleInput(
          entry.placing.select.slot,
          callSlot(entry.placing.select, entry.view),
        ),
      onSome: (inputRes) => Result.map(inputRes, Option.some),
    });

    if (Result.isFailure(rawResult)) {
      recordPlacementDefect(
        tx,
        incarnation,
        entry.holder.operation,
        rawResult.failure,
        hName,
        nextPlacementIssues,
      );

      return Option.none();
    }

    if (Option.isNone(rawResult.success)) {
      nextPlacementIssues.delete(hName);

      return Option.none();
    }

    const admitted = tx.env.admit(rawResult.success.value);
    const kt = readKeyOf(op, admitted);

    if (Option.isNone(kt)) {
      recordPlacementDefect(
        tx,
        incarnation,
        entry.holder.operation,
        entry.placing.select.slot,
        hName,
        nextPlacementIssues,
      );

      return Option.none();
    }

    nextPlacementIssues.delete(hName);

    return Option.some({ keyText: kt.value, input: admitted });
  };

  const placeEntry = (
    incarnation: Incarnation,
    op: StreamOp,
    entry: Active,
    nextIssues: Map<string, Issue>,
    unplacedKeyTextsByOp: ReadonlyMap<string, string>,
  ) => {
    const hName = holderName(entry.holder);
    const resolved = resolveStreamPlacementInput(incarnation, op, entry, hName, nextIssues);

    if (Option.isNone(resolved)) return;

    const { keyText, input } = resolved.value;
    const subject = subjectOf(entry.owner);

    const target = StreamTarget.ActorHolder({
      actor: incarnation.actor,
      subject,
      operation: entry.holder.operation,
    });

    const sKey = streamSessionKey(target, entry.holder.operation, keyText);

    const newHolder: StreamHolder = {
      life: incarnation.id,
      actor: incarnation.actor,
      subject,
      operation: entry.holder.operation,
      holderKey: entry.holder.key,
      owner: entry.owner,
      keyText,
      input,
    };

    const holders = new Map(tx.world().streamHolders.get(sKey));
    const alreadyHeld = holders.size > 0;

    holders.set(holderEntryKey(newHolder), newHolder);
    tx.setStreamHolders(sKey, holders);

    if (!alreadyHeld && !tx.world().streamByKey.has(sKey))
      openNewPlacedSession(
        incarnation,
        op,
        target,
        entry.holder.operation,
        keyText,
        input,
        sKey,
        unplacedKeyTextsByOp,
      );
  };

  const unplaceAllInScopes = (
    incarnation: Incarnation,
    operations: ReadonlyMap<string, Operation>,
    scopes: Scopes,
    active: ReadonlyMap<string, Active>,
    unplacedKeyTextsByOp: Map<string, string>,
  ) => {
    const sessionIds = [...(tx.world().streamsOfActor.get(actorKey(incarnation.actor)) ?? [])];

    for (const sid of sessionIds) {
      const session = tx.world().streams.get(sid);

      if (session !== undefined && StreamTarget.$is("ActorHolder")(session.target))
        updateHoldersOnUnplace(
          session,
          incarnation.id,
          operations,
          scopes,
          active,
          unplacedKeyTextsByOp,
        );
    }
  };

  const syncPlacementIssues = (
    incarnation: Incarnation,
    prevIssues: Option.Option<ReadonlyMap<string, Issue>>,
    nextIssues: ReadonlyMap<string, Issue>,
  ) => {
    if (
      Equal.equals(
        Option.getOrElse(prevIssues, () => new Map()),
        nextIssues,
      )
    )
      return;

    if (nextIssues.size === 0) tx.drop("streamPlacementIssues", incarnation.id);
    else tx.put("streamPlacementIssues", incarnation.id, nextIssues);
    tx.touchActor(incarnation.actor);
  };

  /**
   * Opens or unplaces stream subscriptions after an actor placement pass across touched scopes.
   */
  const placeScopes = (
    incarnation: Incarnation,
    scopes: Scopes,
    active: ReadonlyMap<string, Active>,
  ) => {
    const compiled = tx.machines.get(incarnation.actor.machine);

    if (compiled === undefined) return;

    const unplacedKeyTextsByOp = new Map<string, string>();
    unplaceAllInScopes(incarnation, compiled.operations, scopes, active, unplacedKeyTextsByOp);

    const prevIssues = Option.fromUndefinedOr(tx.world().streamPlacementIssues.get(incarnation.id));
    const nextIssues = new Map(Option.getOrUndefined(prevIssues));

    for (const [hName, issue] of nextIssues)
      if (!active.has(hName) || issue.source._tag !== "Placement") nextIssues.delete(hName);

    for (const entry of active.values()) {
      const op = compiled.operations.get(entry.holder.operation);

      if (op !== undefined && Operation.$is("Stream")(op))
        placeEntry(incarnation, op, entry, nextIssues, unplacedKeyTextsByOp);
    }

    syncPlacementIssues(incarnation, prevIssues, nextIssues);
  };

  const pruneSessionHolders = (
    session: StreamSession,
    predicate: (session: StreamSession, holder: StreamHolder) => boolean,
  ) => {
    const holders = tx.world().streamHolders.get(session.keyTextKey);

    if (holders === undefined || holders.size === 0) return;

    const nextHolders = new Map(holders);
    let changed = false;

    for (const [k, h] of holders)
      if (predicate(session, h)) {
        nextHolders.delete(k);
        changed = true;
      }

    if (!changed) return;

    tx.setStreamHolders(session.keyTextKey, nextHolders);

    if (nextHolders.size === 0) {
      clearSessionAlarms(session);
      releasePhaseCalls(session);
      tx.dropStream(session.id);
    }
  };

  const releaseAllMatching = (
    predicate: (session: StreamSession, holder: StreamHolder) => boolean,
  ) => {
    for (const session of tx.world().streams.values())
      if (StreamTarget.$is("ActorHolder")(session.target)) pruneSessionHolders(session, predicate);
  };

  const end = (incarnation: Incarnation) => {
    if (tx.world().streamPlacementIssues.has(incarnation.id))
      tx.drop("streamPlacementIssues", incarnation.id);

    releaseAllMatching((_, h) => h.life === incarnation.id);
  };

  const endScope = (incarnation: Incarnation, at: AddressKey) =>
    releaseAllMatching((_, h) => h.life === incarnation.id && Option.contains(h.subject, at));

  const freezeScope = (incarnation: Incarnation, at: AddressKey) =>
    releaseAllMatching((_, h) => h.life === incarnation.id && Option.contains(h.subject, at));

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

  return { placeScopes, end, endScope, freezeScope, refetch, setBookmark };
};
