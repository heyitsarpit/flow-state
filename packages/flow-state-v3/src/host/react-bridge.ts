import { Data, MutableRef, Option, Predicate, Result } from "effect";
import { type ActorId, actorKey } from "../core/world.ts";
import { admitted } from "../core/intake.ts";
import type { Compiled, Values } from "../core/compiled.ts";
import type { AnyDefinition } from "../definition.ts";
import type { EventOf } from "../derive.ts";
import { type Actor, listenErased } from "./actor-handle.ts";
import type { EmitHandlers } from "./emits.ts";
import { FlowError, flowError, flowErrorOf, raise } from "../error.ts";
import { type BootQueue, BootWord, type WordOwner } from "./boot-queue.ts";
import { isEntryOpen, type ProviderEntry } from "./owners/react-pool.ts";
import type { Snapshot } from "./snapshot.ts";

export const bridgeOwners = new WeakMap<WeakKey, ProviderEntry>();

/**
 * Pending `onEmit` registration queued before a React actor bridge commits its mount.
 */
export type QueuedEmit = {
  readonly handlers: EmitHandlers;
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
export const queueEmit = (pending: Array<QueuedEmit>, handlers: EmitHandlers) => {
  const record: QueuedEmit = { handlers, cancelled: false, stop: Option.none() };
  pending.push(record);

  return () => {
    record.cancelled = true;
    Option.match(record.stop, { onNone: () => undefined, onSome: (stop) => stop() });
  };
};

/**
 * Adds a bridge's buffered `onEmit` records to its actor's handle before the call that makes or
 * ensures the actor, so they hear that call's own turn: `rollback` stops them when the call is
 * refused, `commit` keeps them and empties the buffer.
 */
export const stagePendingEmits = <D extends AnyDefinition>(
  pending: Array<QueuedEmit>,
  preLive: Actor<D>,
) => {
  const staged = pending.map((record) => ({
    record,
    stop: record.cancelled
      ? Option.none<() => void>()
      : Option.some(listenErased(preLive, record.handlers)),
  }));

  return {
    rollback: () => {
      for (const item of staged)
        Option.match(item.stop, { onNone: () => undefined, onSome: (fn) => fn() });
    },
    commit: () => {
      for (const item of staged) {
        Option.match(item.stop, {
          onNone: () => undefined,
          onSome: (stop) => {
            if (item.record.cancelled) stop();
            else item.record.stop = Option.some(stop);
          },
        });

        const index = pending.indexOf(item.record);

        if (index >= 0) pending.splice(index, 1);
      }
    },
  };
};

/**
 * Subscribes all uncancelled queued `onEmit` handlers onto a live actor handle.
 */
export const flushEmits = (
  pending: Array<QueuedEmit>,
  attach: (handlers: EmitHandlers) => () => void,
) => {
  for (const record of pending.splice(0))
    if (!record.cancelled) record.stop = Option.some(attach(record.handlers));
};

/**
 * A React bridge's attach phase, the one owner of whether its handle reaches an actor: `Unattached`
 * (with the local actor an earlier mount minted, which a remount re-attaches while it lives),
 * `Queued` in the boot queue, `Attached` to a live actor with the stop of its watches, or `Ended`
 * with the actor's last snapshot once a publication showed it gone.
 */
export type AttachPhase<L> = Data.TaggedEnum<{
  Unattached: { previous: Option.Option<L> };
  Queued: { previous: Option.Option<L> };
  Attached: { live: L; stop: () => void };
  Ended: { live: L; last: Option.Option<Snapshot> };
}>;

interface AttachPhaseOf extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: AttachPhase<this["A"]>;
}

/**
 * Constructors and matchers for {@link AttachPhase}.
 */
export const AttachPhase = Data.taggedEnum<AttachPhaseOf>();

/**
 * What a React bridge's attach does: `attach` takes the use and names the live actor (a local
 * re-attaches `previous` while it lives), `flush` offers the words the handle buffered,
 * `release` gives the use back, `changed` tells the handle's readers, and `renews` says whether a
 * mounted bridge whose actor ended ensures a fresh one (a shared ref) or stays ended (a local).
 */
export type AttachWork<L> = {
  readonly attach: (previous: Option.Option<L>) => L;
  readonly flush: (live: L) => void;
  readonly release: (live: L) => void;
  readonly changed: () => void;
  readonly renews: boolean;
};

/**
 * A React actor bridge's attach: the one owner of its {@link AttachPhase}. Before ready
 * the attach takes its place in the Runtime's boot queue, ahead of the handle's own queued sends;
 * an attach the drain refuses goes to the component. Once drained, a mount attaches at once while
 * the Runtime is open. Unmounting releases an attached handle, or withdraws a queued attach with
 * `withdraw`. A publication that shows the actor gone (a disposal, an end, the Runtime's own)
 * moves an attached bridge to `Ended`; a renewing bridge still mounted then attaches afresh.
 */
export const bridgeAttach = <L extends { readonly actor: ActorId }>(
  entry: ProviderEntry,
  name: string,
  owner: WordOwner,
  withdraw: (queue: BootQueue, owner: WordOwner) => void,
  work: AttachWork<L>,
) => {
  const { bootQueue, driver } = entry.internals;

  const phase = MutableRef.make<AttachPhase<L>>(
    AttachPhase.Unattached({ previous: Option.none() }),
  );

  const component = {
    // FLOW_STATE_ALLOW_UNKNOWN: whatever the attach threw at the drain, raised to the component.
    raise: Option.none<(thrown: unknown) => void>(),
    // FLOW_STATE_ALLOW_UNKNOWN: a refusal heard before the component's mount took its raise.
    refusal: Option.none<unknown>(),
  };

  // FLOW_STATE_ALLOW_UNKNOWN: whatever the attach threw, raised to the component.
  const refused = (thrown: unknown) => {
    component.refusal = Option.some(thrown);
    Option.match(component.raise, { onNone: () => undefined, onSome: (raise) => raise(thrown) });
  };

  // FLOW_STATE_ALLOW_UNKNOWN: whatever the attach threw.
  const asFlowError = (thrown: unknown) =>
    thrown instanceof FlowError
      ? thrown
      : flowErrorOf(
          [{ code: "Defect", path: [name], details: { reason: "CallFailed", name } }],
          thrown,
        );

  const gone = (live: L) =>
    !isEntryOpen(entry) || !driver.world().incarnations.has(actorKey(live.actor));

  // The publication showed the attached actor's presence change: gone moves it to Ended.
  const heard = () =>
    AttachPhase.$match(MutableRef.get(phase), {
      Unattached: () => undefined,
      Queued: () => undefined,
      Ended: () => undefined,
      Attached: ({ live, stop }) => {
        if (!gone(live)) return;

        stop();
        MutableRef.set(
          phase,
          AttachPhase.Ended({ live, last: driver.publication.read(live.actor) }),
        );

        if (work.renews && Option.isSome(component.raise) && isEntryOpen(entry)) {
          const renewed = Result.try({ try: () => attachNow(), catch: (cause) => cause });

          if (Result.isFailure(renewed)) refused(renewed.failure);
        }
      },
    });

  const watched = (live: L) => {
    const stopLive = driver.publication.watchLive(live.actor, heard);
    const stopShown = driver.publication.subscribe(live.actor, work.changed);

    return () => {
      stopLive();
      stopShown();
    };
  };

  const settle = (previous: Option.Option<L>) => {
    const ran = Result.try({ try: () => work.attach(previous), catch: asFlowError });

    if (Result.isFailure(ran)) {
      MutableRef.set(phase, AttachPhase.Unattached({ previous: Option.none() }));

      return raise(ran.failure);
    }

    const live = ran.success;
    MutableRef.set(phase, AttachPhase.Attached({ live, stop: watched(live) }));

    const flushed = Result.try({ try: () => work.flush(live), catch: asFlowError });

    if (Result.isFailure(flushed)) {
      AttachPhase.$match(MutableRef.get(phase), {
        Unattached: () => undefined,
        Queued: () => undefined,
        Ended: () => undefined,
        Attached: ({ stop }) => stop(),
      });
      work.release(live);
      MutableRef.set(phase, AttachPhase.Unattached({ previous: Option.none() }));

      return raise(flushed.failure);
    }

    work.changed();
  };

  // RETURN_TYPE: recursive: a renewal heard from the publication attaches again.
  const attachNow = (): void =>
    AttachPhase.$match(MutableRef.get(phase), {
      Unattached: ({ previous }) => settle(previous),
      Queued: ({ previous }) => settle(previous),
      Attached: () => undefined,
      Ended: () => settle(Option.none()),
    });

  const queue = () =>
    AttachPhase.$match(MutableRef.get(phase), {
      Unattached: ({ previous }) => {
        bootQueue.offer(BootWord.Attach({ owner, run: attachNow, refused }), () => undefined);
        MutableRef.set(phase, AttachPhase.Queued({ previous }));
      },
      Queued: () => undefined,
      Attached: () => undefined,
      Ended: () => undefined,
    });

  return {
    /**
     * The phase the handle reads and sends by.
     */
    phase: () => MutableRef.get(phase),
    /**
     * The handle's place in the boot queue, taken by a send made before its mount.
     */
    reserve: () => {
      if (bootQueue.gathering()) queue();
    },
    // FLOW_STATE_ALLOW_UNKNOWN: whatever the attach threw at the drain, raised to the component.
    mount: (raiseIn: (thrown: unknown) => void) => {
      component.raise = Option.some(raiseIn);
      Option.match(component.refusal, { onNone: () => undefined, onSome: raiseIn });

      if (bootQueue.gathering()) queue();
      else if (isEntryOpen(entry)) attachNow();

      return () => {
        component.raise = Option.none();
        AttachPhase.$match(MutableRef.get(phase), {
          Unattached: () => undefined,
          Queued: ({ previous }) => {
            withdraw(bootQueue, owner);
            MutableRef.set(phase, AttachPhase.Unattached({ previous }));
          },
          Attached: ({ live, stop }) => {
            stop();
            work.release(live);
            MutableRef.set(
              phase,
              AttachPhase.Unattached({
                previous: work.renews ? Option.none() : Option.some(live),
              }),
            );
          },
          Ended: () => MutableRef.set(phase, AttachPhase.Unattached({ previous: Option.none() })),
        });
      };
    },
  };
};
