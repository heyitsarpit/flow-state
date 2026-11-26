import { Option, Predicate } from "effect";
import { admitted } from "../core/boundary.ts";
import type { Compiled, Values } from "../core/compiled.ts";
import type { AnyDefinition } from "../definition.ts";
import type { EventOf } from "../derive.ts";
import type { EmitHandlersOf } from "../emit-types.ts";
import { flowError, raise } from "../error.ts";
import { isEntryOpen, type ProviderEntry } from "./owners/react-pool.ts";

export const bridgeOwners = new WeakMap<WeakKey, ProviderEntry>();

/**
 * Pending `onEmit` registration queued before a React actor bridge commits its mount.
 */
export type QueuedEmit<D extends AnyDefinition> = {
  readonly handlers: EmitHandlersOf<D>;
  cancelled: boolean;
  stop: Option.Option<() => void>;
};

const decodePublicEvent = <D extends AnyDefinition>(
  compiled: Compiled,
  tag: string,
  payload: Values,
  event: EventOf<D>,
) => {
  const decl = compiled.events.get(tag);

  const decoded =
    decl !== undefined && decl.public
      ? admitted(decl.walk, decl.names, payload)
      : Option.none<Values>();

  if (Option.isNone(decoded))
    return raise(
      flowError([
        {
          code: "InvalidEvent",
          path: [compiled.id, tag === "" && Predicate.isString(event._tag) ? event._tag : tag],
          details: { reason: "NotPublic", name: tag, other: compiled.id },
        },
      ]),
    );

  return { tag, payload: decoded.value };
};

/**
 * Validates and decodes an event against a machine's public event boundary before attach.
 */
export const sendForEvent = <D extends AnyDefinition>(compiled: Compiled, event: EventOf<D>) => {
  if (!Predicate.hasProperty(event, "_tag") || !Predicate.isString(event._tag))
    return decodePublicEvent(compiled, "", {}, event);

  const { _tag: tag, ...payload } = event;

  return decodePublicEvent(compiled, tag, payload, event);
};

/**
 * Buffers an `onEmit` handler registration on a React actor bridge before commit attach.
 */
export const queueEmit = <D extends AnyDefinition>(
  pending: Array<QueuedEmit<D>>,
  handlers: EmitHandlersOf<D>,
) => {
  const record: QueuedEmit<D> = { handlers, cancelled: false, stop: Option.none() };
  pending.push(record);

  return () => {
    record.cancelled = true;
    Option.match(record.stop, { onNone: () => undefined, onSome: (stop) => stop() });
  };
};

/**
 * Subscribes all uncancelled queued `onEmit` handlers onto a live actor handle.
 */
export const flushEmits = <D extends AnyDefinition>(
  pending: Array<QueuedEmit<D>>,
  attach: (handlers: EmitHandlersOf<D>) => () => void,
) => {
  for (const record of pending.splice(0))
    if (!record.cancelled) record.stop = Option.some(attach(record.handlers));
};

/**
 * Builds the `useEffect` mount/cleanup handler shared by React actor bridges, attaching once the
 * provider entry is open (or when its boot resolves) and releasing on unmount.
 */
export const mountBridgeAttach =
  (entry: ProviderEntry, runAttach: () => void, onDetach: () => void) => () => {
    const mount = { mounted: true, attached: false };
    let stopWait: Option.Option<() => void> = Option.none();

    const tryAttach = () => {
      if (!mount.mounted || mount.attached || !isEntryOpen(entry)) return;

      mount.attached = true;
      Option.match(stopWait, { onNone: () => undefined, onSome: (stop) => stop() });
      stopWait = Option.none();
      runAttach();
    };

    tryAttach();

    if (!mount.attached) stopWait = Option.some(entry.subscribeReady(tryAttach));

    return () => {
      mount.mounted = false;
      Option.match(stopWait, { onNone: () => undefined, onSome: (stop) => stop() });
      stopWait = Option.none();

      if (mount.attached) onDetach();
    };
  };
