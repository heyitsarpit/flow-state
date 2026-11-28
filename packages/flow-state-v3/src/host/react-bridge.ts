import { Data, MutableRef, Option, Predicate, Result } from "effect";
import { admitted } from "../core/intake.ts";
import type { Compiled, Values } from "../core/compiled.ts";
import type { AnyDefinition } from "../definition.ts";
import type { EventOf } from "../derive.ts";
import type { EmitHandlersOf } from "../emit-types.ts";
import { FlowError, flowError, flowErrorOf, raise } from "../error.ts";
import { type BootQueue, BootWord, type WordOwner } from "./boot-queue.ts";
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

type Attachment = Data.TaggedEnum<{ Unqueued: {}; Queued: {}; Attached: {} }>;

const Attachment = Data.taggedEnum<Attachment>();

/**
 * A React actor bridge's attach. Before ready it takes its place in the Runtime's boot queue, ahead
 * of the handle's own queued sends; an attach the drain refuses goes to the component. Once
 * drained, a mount attaches at once while the Runtime is open. Unmounting releases an attached
 * handle, or withdraws a queued attach with `withdraw`.
 */
export const bridgeAttach = (
  entry: ProviderEntry,
  name: string,
  owner: WordOwner,
  withdraw: (queue: BootQueue, owner: WordOwner) => void,
  runAttach: (held: () => void) => void,
  onDetach: () => void,
) => {
  const { bootQueue } = entry.internals;
  const attachment = MutableRef.make<Attachment>(Attachment.Unqueued());

  const component = {
    // FLOW_STATE_ALLOW_UNKNOWN: whatever the attach threw at the drain, raised to the component.
    raise: Option.none<(thrown: unknown) => void>(),
    // FLOW_STATE_ALLOW_UNKNOWN: a refusal heard before the component's mount took its raise.
    refusal: Option.none<unknown>(),
  };

  const held = () => MutableRef.set(attachment, Attachment.Attached());

  const attachNow = () => {
    if (Attachment.$is("Attached")(MutableRef.get(attachment))) return;

    const ran = Result.try({ try: () => runAttach(held), catch: (cause) => cause });

    if (Result.isSuccess(ran)) return held();

    if (Attachment.$is("Attached")(MutableRef.get(attachment))) onDetach();
    MutableRef.set(attachment, Attachment.Unqueued());

    return raise(
      ran.failure instanceof FlowError
        ? ran.failure
        : flowErrorOf(
            [{ code: "Defect", path: [name], details: { reason: "CallFailed", name } }],
            ran.failure,
          ),
    );
  };

  // FLOW_STATE_ALLOW_UNKNOWN: whatever the attach threw at the drain.
  const refused = (thrown: unknown) => {
    component.refusal = Option.some(thrown);
    Option.match(component.raise, { onNone: () => undefined, onSome: (raise) => raise(thrown) });
  };

  const queue = () =>
    Attachment.$match(MutableRef.get(attachment), {
      Unqueued: () => {
        bootQueue.offer(BootWord.Attach({ owner, run: attachNow, refused }), () => undefined);
        MutableRef.set(attachment, Attachment.Queued());
      },
      Queued: () => undefined,
      Attached: () => undefined,
    });

  return {
    /**
     * The handle's place in the boot queue, taken by a send made before its mount.
     */
    reserve: () => {
      if (bootQueue.gathering()) queue();
    },
    attached: () => Attachment.$is("Attached")(MutableRef.get(attachment)),
    // FLOW_STATE_ALLOW_UNKNOWN: whatever the attach threw at the drain, raised to the component.
    mount: (raise: (thrown: unknown) => void) => {
      component.raise = Option.some(raise);
      Option.match(component.refusal, { onNone: () => undefined, onSome: raise });

      if (bootQueue.gathering()) queue();
      else if (isEntryOpen(entry)) attachNow();

      return () => {
        component.raise = Option.none();
        Attachment.$match(MutableRef.get(attachment), {
          Unqueued: () => undefined,
          Queued: () => withdraw(bootQueue, owner),
          Attached: onDetach,
        });
        MutableRef.set(attachment, Attachment.Unqueued());
      };
    },
  };
};
