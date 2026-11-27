import { Equal, Option, Predicate } from "effect";
import { Operation, type Values } from "./compiled.ts";
import { holderName } from "./entry-view.ts";
import { type AddressKey, slotPathOf } from "./instances.ts";
import type { Persistence } from "./persist.ts";
import type { Tx } from "./tx.ts";
import {
  type ActorId,
  type BookmarkLeaf,
  type BookmarkMap,
  EMPTY_BOOKMARK,
  type Incarnation,
  StreamPhase,
  type StreamHolder,
  StreamTarget,
} from "./world.ts";

export type StreamOp = Extract<Operation, { readonly _tag: "Stream" }>;

/**
 * Callback delivering one stream outcome event into the turn/follow-up pipeline inside a stream
 * batch or settled handler, returning whether any turn inside the batch was refused.
 */
export type StreamTurnDeliver = (
  actor: ActorId,
  subject: Option.Option<AddressKey>,
  event: string,
  payload: Values,
) => "Accepted" | "Unhandled" | "Denied" | "Refused" | "Stopped";

/**
 * Canonical session lookup key for a stream target, operation name and key canonical text.
 */
export const streamSessionKey = (target: StreamTarget, operation: string, keyText: string) =>
  StreamTarget.$match(target, {
    ActorHolder: ({ actor, subject }) =>
      `actor\u0000${actor.machine}\u0000${actor.name}\u0000${Option.getOrElse(subject, () => "")}\u0000${operation}\u0000${keyText}`,
    StoreListen: ({ listenerId, scopeKey }) =>
      `store\u0000${listenerId}\u0000${scopeKey}\u0000${operation}\u0000${keyText}`,
  });

export const holderEntryKey = (h: Pick<StreamHolder, "subject" | "operation" | "holderKey">) =>
  holderName({ subject: h.subject, operation: h.operation, key: h.holderKey });

export const isAfterPosition = (
  // FLOW_STATE_ALLOW_UNKNOWN: position cursor types are contract-defined JSON values.
  candidate: unknown,
  // FLOW_STATE_ALLOW_UNKNOWN: position cursor types are contract-defined JSON values.
  through: unknown,
) => {
  if (Predicate.isNumber(candidate) && Predicate.isNumber(through)) return candidate > through;

  if (Predicate.isString(candidate) && Predicate.isString(through)) return candidate > through;

  if (Predicate.isBigInt(candidate) && Predicate.isBigInt(through)) return candidate > through;

  if (Predicate.isDate(candidate) && Predicate.isDate(through))
    return candidate.getTime() > through.getTime();

  return !Equal.equals(candidate, through);
};

// FLOW_STATE_ALLOW_UNKNOWN: raw catchUp result property validated per-item later.
type UnknownArray = ReadonlyArray<unknown>;

// FLOW_STATE_ALLOW_UNKNOWN: dynamic item or page cursor option kept opaque until Schema encode.
type UnknownOption = Option.Option<unknown>;

// RETURN_TYPE: narrows an unknown catchUp items property to ReadonlyArray<unknown>.
export const isUnknownArray = (
  // FLOW_STATE_ALLOW_UNKNOWN: raw catchUp result property validated per-item later.
  value: unknown,
): value is UnknownArray => Array.isArray(value);

export const readOptionalProp = (
  // FLOW_STATE_ALLOW_UNKNOWN: dynamic field extracted from decoded record by declared name.
  obj: unknown,
  key: string,
) => {
  const result: UnknownOption =
    Predicate.hasProperty(obj, key) && obj[key] !== undefined
      ? Option.some(obj[key])
      : Option.none();

  return result;
};

export const readPositionCursor = (
  op: StreamOp,
  // FLOW_STATE_ALLOW_UNKNOWN: item or selected value checked for declared position field.
  value: unknown,
) => {
  const result: UnknownOption =
    Option.isSome(op.position) && Predicate.hasProperty(value, op.position.value)
      ? Option.some(value[op.position.value])
      : Option.none();

  return result;
};

export const isActiveOpenPhase = (phase: StreamPhase) =>
  StreamPhase.$match(phase, {
    Waiting: () => false,
    Connecting: () => true,
    Live: () => true,
    Repairing: () => true,
    Reconnecting: () => false,
    Flapping: () => false,
    Down: () => false,
  });

export const targetActorOption = (target: StreamTarget) =>
  StreamTarget.$is("ActorHolder")(target) ? Option.some(target.actor) : Option.none<ActorId>();

export const targetStoreOption = (target: StreamTarget) =>
  StreamTarget.$is("StoreListen")(target) ? Option.some(target.scopeKey) : Option.none<string>();

// RETURN_TYPE: maps StoreListen targets onto the synthetic store actor identity consistently.
export const targetEvidenceActor = (target: StreamTarget): ActorId =>
  StreamTarget.$match(target, {
    ActorHolder: ({ actor }) => actor,
    StoreListen: ({ scopeKey }) => ({ machine: "__store__", name: scopeKey }),
  });

const isEmptyBookmark = (leaf: BookmarkLeaf) =>
  Option.isNone(leaf.at) &&
  !leaf.filled &&
  Option.isNone(leaf.last) &&
  !leaf.resetPending &&
  Option.isNone(leaf.dropAt) &&
  !leaf.heard;

const updatedBookmarkMap = (
  map: BookmarkMap,
  operation: string,
  keyText: string,
  fn: (current: BookmarkLeaf) => BookmarkLeaf,
) => {
  const opMap = map.get(operation);
  const current = opMap?.get(keyText) ?? EMPTY_BOOKMARK;
  const nextLeaf = fn(current);

  if (Equal.equals(current, nextLeaf)) return map;

  const nextOuter = new Map(map);
  const nextInner = new Map(opMap);

  if (isEmptyBookmark(nextLeaf)) nextInner.delete(keyText);
  else nextInner.set(keyText, nextLeaf);

  if (nextInner.size === 0) nextOuter.delete(operation);
  else nextOuter.set(operation, nextInner);

  return nextOuter;
};

export const localOpName = (
  incarnation: Incarnation,
  subject: Option.Option<AddressKey>,
  op: string,
) =>
  Option.match(subject, {
    onNone: () => op,
    onSome: (at) => {
      const instance = incarnation.instances.get(at);

      if (instance === undefined) return op;

      const prefix = `${slotPathOf(instance)}.`;

      for (const candidate of instance.slot.fragment.operations.keys())
        if (`${prefix}${candidate}` === op) return candidate;

      return op;
    },
  });

export const makeStreamBookmarks = (tx: Tx, persistence: Persistence) => {
  const opOfTarget = (target: StreamTarget, opName: string) =>
    StreamTarget.$match(target, {
      ActorHolder: ({ actor }) =>
        Option.filter(
          Option.fromUndefinedOr(tx.machines.get(actor.machine)?.operations.get(opName)),
          Operation.$is("Stream"),
        ),
      StoreListen: ({ listenerId }) =>
        Option.fromUndefinedOr(tx.world().storeOperations.get(listenerId)),
    });

  const readBookmark = (target: StreamTarget, operation: string, keyText: string) => {
    if (!StreamTarget.$is("ActorHolder")(target)) return EMPTY_BOOKMARK;

    const incarnation = tx.incarnationOf(target.actor);

    if (incarnation === undefined) return EMPTY_BOOKMARK;

    const localOp = localOpName(incarnation, target.subject, operation);

    return Option.match(target.subject, {
      onNone: () => incarnation.bookmarks.get(localOp)?.get(keyText) ?? EMPTY_BOOKMARK,
      onSome: (at) =>
        incarnation.instances.get(at)?.bookmarks.get(localOp)?.get(keyText) ?? EMPTY_BOOKMARK,
    });
  };

  const writeBookmark = (
    target: StreamTarget,
    operation: string,
    keyText: string,
    fn: (current: BookmarkLeaf) => BookmarkLeaf,
  ) => {
    if (!StreamTarget.$is("ActorHolder")(target)) return;

    const incarnation = tx.incarnationOf(target.actor);

    if (incarnation === undefined) return;

    const localOp = localOpName(incarnation, target.subject, operation);

    if (Option.isNone(target.subject)) {
      const next = updatedBookmarkMap(incarnation.bookmarks, localOp, keyText, fn);

      if (next === incarnation.bookmarks) return;

      tx.putIncarnation({ ...incarnation, bookmarks: next });
      persistence.saveActor(target.actor);

      return;
    }

    const at = target.subject.value;
    const instance = incarnation.instances.get(at);

    if (instance === undefined) return;

    const next = updatedBookmarkMap(instance.bookmarks, localOp, keyText, fn);

    if (next === instance.bookmarks) return;

    const nextInstances = new Map(incarnation.instances);
    nextInstances.set(at, { ...instance, bookmarks: next });
    tx.putIncarnation({ ...incarnation, instances: nextInstances });
    persistence.saveActor(target.actor);
  };

  const scopeMemoryOf = (target: StreamTarget) => {
    if (!StreamTarget.$is("ActorHolder")(target)) return Option.none<Values>();

    const incarnation = tx.incarnationOf(target.actor);

    if (incarnation === undefined) return Option.none<Values>();

    return Option.match(target.subject, {
      onNone: () => Option.some(incarnation.memory),
      onSome: (at) => Option.fromUndefinedOr(incarnation.instances.get(at)?.memory),
    });
  };

  return { opOfTarget, readBookmark, writeBookmark, scopeMemoryOf };
};

export type StreamBookmarks = ReturnType<typeof makeStreamBookmarks>;
