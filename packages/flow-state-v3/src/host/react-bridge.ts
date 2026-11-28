import { Option, Predicate } from "effect";
import { admitted } from "../core/intake.ts";
import type { Compiled, Values } from "../core/compiled.ts";
import type { AnyDefinition } from "../definition.ts";
import type { EventOf } from "../derive.ts";
import type { EmitHandlersOf } from "../emit-types.ts";
import { flowError, raise } from "../error.ts";
import { BootWord, type WordOwner } from "./boot-queue.ts";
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
 * A React actor bridge's attach. Before ready it takes its place in the Runtime's boot queue at
 * the handle's first word, its mount or a send made before it, so its own sends never precede it;
 * an attach the drain refuses goes to the component. Once drained, a mount attaches at once while
 * the Runtime is open. Unmounting releases an attached handle, or withdraws a queued attach
 * (`which` says whether the handle's queued sends go too).
 */
export const bridgeAttach = (
  entry: ProviderEntry,
  owner: WordOwner,
  which: "attach" | "all",
  runAttach: () => void,
  onDetach: () => void,
) => {
  const { bootQueue } = entry.internals;

  const life = {
    queued: false,
    attached: false,
    // FLOW_STATE_ALLOW_UNKNOWN: whatever the attach threw at the drain, raised to the component.
    raise: Option.none<(thrown: unknown) => void>(),
    // FLOW_STATE_ALLOW_UNKNOWN: a refusal heard before the component's mount took its raise.
    refusal: Option.none<unknown>(),
  };

  const attachNow = () => {
    if (life.attached) return;

    runAttach();
    life.attached = true;
  };

  // FLOW_STATE_ALLOW_UNKNOWN: whatever the attach threw at the drain.
  const refused = (thrown: unknown) => {
    life.refusal = Option.some(thrown);
    Option.map(life.raise, (raise) => raise(thrown));
  };

  const reserve = () => {
    if (life.queued || !bootQueue.gathering()) return;

    life.queued = true;
    bootQueue.offer(BootWord.Attach({ owner, run: attachNow, refused }), {
      Drained: () => undefined,
      Dropped: () => undefined,
    });
  };

  return {
    reserve,
    // FLOW_STATE_ALLOW_UNKNOWN: whatever the attach threw at the drain, raised to the component.
    mount: (raise: (thrown: unknown) => void) => {
      life.raise = Option.some(raise);
      Option.map(life.refusal, raise);

      if (bootQueue.gathering()) reserve();
      else if (isEntryOpen(entry)) attachNow();

      return () => {
        life.raise = Option.none();

        if (life.attached) {
          life.attached = false;
          onDetach();
        } else if (life.queued) bootQueue.withdraw(owner, which);
        life.queued = false;
      };
    },
  };
};
