import { Option, Result } from "effect";
import { compiledOf } from "../compiled-of.ts";
import type { Values } from "../core/compiled.ts";
import { defect } from "../core/defect.ts";
import { inputOfName } from "../core/identity.ts";
import { actorLifecycleOf } from "../core/life.ts";
import { sameValue } from "../core/same.ts";
import { Input } from "../core/step.ts";
import { type ActorId, actorKey } from "../core/world.ts";
import type { AnyDefinition } from "../definition.ts";
import type { EventOf } from "../derive.ts";
import type { EmitHandlersOf } from "../emit-types.ts";
import { FlowError, flowError, flowErrorOf, raise } from "../error.ts";
import { type Actor, isHandle, linkOf } from "./actor-handle.ts";
import { BootWord } from "./boot-queue.ts";
import type { ProviderEntry, ReadyFailure } from "./owners/react-pool.ts";
import {
  bridgeAttach,
  bridgeOwners,
  flushEmits,
  type QueuedEmit,
  queueEmit,
  sendForEvent,
} from "./react-bridge.ts";
import type { ActorRef } from "./refs.ts";
import { initialSnapshot, project } from "./snapshot.ts";

/**
 * Throws `entry`'s ready failure inside render so React's ErrorBoundary receives it.
 */
// RETURN_TYPE: never, so callers need no dummy fallback after calling throwReadyFailure.
export const throwReadyFailure = (failure: ReadyFailure): never => {
  // oxlint-disable-next-line lint-bomb/no-throw-in-core -- React ErrorBoundary requires throwing the ready failure during render
  throw failure.thrown;
};

/**
 * Throws a configuration error when a Flow React hook is called outside `<FlowProvider>`.
 */
// RETURN_TYPE: never, so hooks treat a missing provider context cleanly without fallbacks.
export const missingProvider = (hook: string): never =>
  raise(
    flowError([
      {
        code: "InvalidConfiguration",
        path: [hook],
        details: { reason: "MissingField", about: "app", name: "FlowProvider", other: hook },
      },
    ]),
  );

const stagePendingEmits = <D extends AnyDefinition>(
  pending: Array<QueuedEmit<D>>,
  preLive: Actor<D>,
) => {
  const staged = pending.map((record) => ({
    record,
    stop: record.cancelled
      ? Option.none<() => void>()
      : Option.some(preLive.onEmit(record.handlers)),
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
 * Validates `ref` synchronously and returns a lookup subscription adapter for `useActorByRef(ref)`.
 */
export const createSharedLookup = <D extends AnyDefinition>(
  entry: ProviderEntry,
  ref: ActorRef<D>,
) => {
  const actor = entry.internals.admission.ownRef(ref);
  const key = actorKey(actor);
  const { driver, handles } = entry.internals;
  let cached = Option.none<Actor<D>>();

  return {
    actor,
    getSnapshot: () => {
      if (!driver.world().incarnations.has(key)) {
        cached = Option.none();

        return cached;
      }

      if (Option.isNone(cached)) cached = Option.some(handles.shared(ref.machine, actor));

      return cached;
    },
    subscribe: (listener: () => void) =>
      driver.publication.watchLive(actor, listener, driver.world().incarnations.has(key)),
  };
};

/**
 * Builds a pre-attach shared actor handle with FIFO send and emit buffering, plus commit attach
 * / unmount release.
 */
export const createSharedBridge = <D extends AnyDefinition>(
  entry: ProviderEntry,
  ref: ActorRef<D>,
) => {
  const actor = entry.internals.admission.ownRef(ref);
  const compiled = compiledOf(ref.machine);
  const { admission, driver, handles } = entry.internals;
  const actorInput = inputOfName(compiled, actor.name);

  let fallbackCache = {
    lifecycle: actorLifecycleOf(driver.world().life),
    snap: Option.some(
      initialSnapshot(compiled, actorInput, {}, actorLifecycleOf(driver.world().life)),
    ),
  };

  const fallbackSnapshot = () => {
    const lifecycle = actorLifecycleOf(driver.world().life);

    if (fallbackCache.lifecycle !== lifecycle)
      fallbackCache = {
        lifecycle,
        snap: Option.some(initialSnapshot(compiled, actorInput, {}, lifecycle)),
      };

    return fallbackCache.snap;
  };

  const state = { attached: false };
  const pendingSends: Array<{ readonly tag: string; readonly payload: Values }> = [];
  const pendingEmits: Array<QueuedEmit<D>> = [];
  const listeners = new Set<() => void>();
  let liveUnsub: Option.Option<() => void> = Option.none();
  let liveHandle: Option.Option<Actor<D>> = Option.none();

  const notifyAll = () => {
    for (const listener of Array.from(listeners)) listener();
  };

  const ensurePublicationSub = () => {
    if (Option.isNone(liveUnsub) && listeners.size > 0)
      liveUnsub = Option.some(driver.publication.subscribe(actor, notifyAll));
  };

  // Where a send goes: the actor this handle's attach ensured, else the ref's own identity, as a
  // send of an unmounted handle goes through the send table.
  const target = { actor };

  const handle: Actor<D> = {
    machine: ref.machine,
    send: (event: EventOf<D>) => {
      const checked = sendForEvent(compiled, event);
      const run = () => driver.send(target.actor, checked.tag, checked.payload);

      attachment.reserve();
      entry.internals.bootQueue.offer(BootWord.Send({ owner: handle, run }), {
        Drained: () => {
          if (state.attached) driver.send(actor, checked.tag, checked.payload);
          else pendingSends.push(checked);
        },
        Dropped: run,
      });
    },
    getSnapshot: () => {
      const published = driver.publication.read(actor);

      return Option.isSome(published) ? project<D>(published) : project<D>(fallbackSnapshot());
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      ensurePublicationSub();

      return () => {
        listeners.delete(listener);

        if (listeners.size === 0 && Option.isSome(liveUnsub)) {
          liveUnsub.value();
          liveUnsub = Option.none();
        }
      };
    },
    onEmit: (handlers: EmitHandlersOf<D>) =>
      Option.match(liveHandle, {
        onNone: () => queueEmit(pendingEmits, handlers),
        onSome: (live) => live.onEmit(handlers),
      }),
  };

  bridgeOwners.set(handle, entry);

  const runAttach = () => {
    const preLive = handles.shared(ref.machine, actor);
    const staged = stagePendingEmits(pendingEmits, preLive);

    const ensured = Result.try({
      try: () => admission.ensureRef(ref, Option.some("component")),
      catch: (cause) =>
        cause instanceof FlowError
          ? cause
          : flowErrorOf(
              [
                {
                  code: "Defect",
                  path: ["useActorByRef"],
                  details: { reason: "CallFailed", name: "useActorByRef" },
                },
              ],
              cause,
            ),
    });

    if (Result.isFailure(ensured)) {
      staged.rollback();

      return raise(ensured.failure);
    }

    const ensuredActor: ActorId = ensured.success;
    target.actor = ensuredActor;
    const live = ensuredActor === actor ? preLive : handles.shared(ref.machine, ensuredActor);
    staged.commit();
    liveHandle = Option.some(live);
    state.attached = true;
    ensurePublicationSub();
    flushEmits(pendingEmits, (handlers) => live.onEmit(handlers));

    for (const sent of pendingSends.splice(0)) driver.send(ensuredActor, sent.tag, sent.payload);
    notifyAll();
  };

  const attachment = bridgeAttach(
    entry,
    handle,
    "attach",
    () => runAttach(),
    () => {
      state.attached = false;
      driver.input(Input.Release({ actor, use: "component" }));
    },
  );

  return { handle, attach: attachment.mount };
};

/**
 * Verifies that `actor` belongs to the active `<FlowProvider>` Runtime before `useView` reads or
 * subscribes to it; rejects foreign handles with `ForeignActorRef`.
 */
export const assertOwnActor = <D extends AnyDefinition>(entry: ProviderEntry, actor: Actor<D>) => {
  const machineId = compiledOf(actor.machine).id;
  const bridged = bridgeOwners.get(actor);

  if (bridged !== undefined) {
    if (bridged === entry) return;

    return raise(
      flowError([
        { code: "ForeignActorRef", path: [machineId], details: { reason: "OtherRuntime" } },
      ]),
    );
  }

  if (isHandle(actor)) {
    const link = linkOf(actor);

    if (link.runtime === entry.internals.driver) return;

    return raise(
      flowError([
        {
          code: "ForeignActorRef",
          path: [link.actor.machine, link.actor.name],
          details: { reason: "OtherRuntime" },
        },
      ]),
    );
  }

  return raise(
    flowError([
      { code: "ForeignActorRef", path: [machineId], details: { reason: "OtherRuntime" } },
    ]),
  );
};

/**
 * Compares selected slices with Flow's deep equality so `useView` skips renders on equal slices.
 */
export const slicesEqual = sameValue;

/**
 * Current actor lifecycle of `entry`'s Runtime (`active` or `disposed`), so views reading an
 * unattached handle invalidate their fallback cache when the Runtime disposes.
 */
export const entryLifecycle = (entry: ProviderEntry) =>
  actorLifecycleOf(entry.internals.driver.world().life);

/**
 * Computes a fallback outside snapshot when a view subscribes to an unattached external handle
 * whose snapshot is still empty.
 */
export const emptyFallbackSnapshot = <D extends AnyDefinition>(
  entry: ProviderEntry,
  actor: Actor<D>,
) =>
  Option.getOrElse(
    project<D>(
      Option.some(
        initialSnapshot(
          compiledOf(actor.machine),
          isHandle(actor) ? inputOfName(compiledOf(actor.machine), linkOf(actor).actor.name) : {},
          {},
          actorLifecycleOf(entry.internals.driver.world().life),
        ),
      ),
    ),
    () => defect("initial fallback snapshot missing"),
  );
