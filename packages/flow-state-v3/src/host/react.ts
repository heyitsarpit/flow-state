import { Option, Predicate } from "effect";
import { compiledOf } from "../compiled-of.ts";
import { admitted } from "../core/boundary.ts";
import type { Compiled, Values } from "../core/compiled.ts";
import { defect } from "../core/defect.ts";
import { inputFieldsOf, inputOfName } from "../core/identity.ts";
import { actorLifecycleOf } from "../core/life.ts";
import { sameValue } from "../core/same.ts";
import { Input } from "../core/step.ts";
import { type ActorId, actorKey } from "../core/world.ts";
import type { AnyDefinition, Machine } from "../definition.ts";
import type { EventOf, Parts } from "../derive.ts";
import type { EmitHandlersOf } from "../emit-types.ts";
import { flowError, foreignActorRef, raise } from "../error.ts";
import {
  type Actor,
  checkedProps,
  isHandle,
  linkOf,
  type LocalActor,
  type PropsPatchOf,
} from "./actor-handle.ts";
import { isEntryOpen, type ProviderEntry, type ReadyFailure } from "./owners/react-pool.ts";
import { actorIdOf, type ActorRef, refOf } from "./refs.ts";
import { initialSnapshot, project } from "./snapshot.ts";

const bridgeOwners = new WeakMap<WeakKey, ProviderEntry>();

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

// Validates and decodes an event against a machine's public event boundary, throwing InvalidEvent
// before attach as driver.send does once attached.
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

const sendForEvent = <D extends AnyDefinition>(compiled: Compiled, event: EventOf<D>) => {
  if (!Predicate.hasProperty(event, "_tag") || !Predicate.isString(event._tag))
    return decodePublicEvent(compiled, "", {}, event);

  const { _tag: tag, ...payload } = event;

  return decodePublicEvent(compiled, tag, payload, event);
};

type QueuedEmit<D extends AnyDefinition> = {
  readonly handlers: EmitHandlersOf<D>;
  cancelled: boolean;
  stop: Option.Option<() => void>;
};

const queueEmit = <D extends AnyDefinition>(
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

const flushEmits = <D extends AnyDefinition>(
  pending: Array<QueuedEmit<D>>,
  attach: (handlers: EmitHandlersOf<D>) => () => void,
) => {
  for (const record of pending.splice(0))
    if (!record.cancelled) record.stop = Option.some(attach(record.handlers));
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

  const fallback = Option.some(
    initialSnapshot(
      compiled,
      inputOfName(compiled, actor.name),
      {},
      actorLifecycleOf(driver.world().life),
    ),
  );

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

  const handle: Actor<D> = {
    machine: ref.machine,
    send: (event: EventOf<D>) => {
      const checked = sendForEvent(compiled, event);

      if (state.attached) driver.send(actor, checked.tag, checked.payload);
      else pendingSends.push(checked);
    },
    getSnapshot: () => {
      const published = driver.publication.read(actor);

      return Option.isSome(published) ? project<D>(published) : project<D>(fallback);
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
    const live = handles.shared(ref.machine, actor);
    liveHandle = Option.some(live);
    ensurePublicationSub();
    flushEmits(pendingEmits, (handlers) => live.onEmit(handlers));

    const ensured = admission.ensureRef(ref, Option.some("component"));

    if (ensured !== actor) liveHandle = Option.some(handles.shared(ref.machine, ensured));

    state.attached = true;

    for (const sent of pendingSends.splice(0)) driver.send(ensured, sent.tag, sent.payload);
    notifyAll();
  };

  const attach = () => {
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

      if (mount.attached) {
        state.attached = false;
        driver.input(Input.Release({ actor, use: "component" }));
      }
    };
  };

  return { handle, attach };
};

/**
 * Computes the canonical identity key of a local actor's input after synchronous validation.
 */
export const localInputKey = <D extends AnyDefinition>(
  entry: ProviderEntry,
  machine: Machine<D>,
  input: Values,
) => {
  const compiled = compiledOf(machine);

  if (!entry.internals.admission.ownsMachine(machine))
    return foreignActorRef([compiled.id], compiled.id, "Runtime");

  if (inputFieldsOf(compiled).length === 0) return "";

  return actorIdOf(refOf(machine, input, {})).name;
};

/**
 * Builds a pre-attach local actor handle buffering `setProps`, `send`, and `onEmit`, minting
 * only on commit and re-attaching an existing live incarnation across React StrictMode.
 */
export const createLocalBridge = <D extends AnyDefinition>(
  entry: ProviderEntry,
  machine: Machine<D>,
  input: Parts<D>["Input"],
  key: string,
) => {
  const compiled = compiledOf(machine);
  const { admission, driver } = entry.internals;
  let pendingProps: Values = {};
  const pendingSends: Array<{ readonly tag: string; readonly payload: Values }> = [];
  const pendingEmits: Array<QueuedEmit<D>> = [];
  const listeners = new Set<() => void>();

  let attached: Option.Option<{ readonly handle: LocalActor<D>; readonly actor: ActorId }> =
    Option.none();

  let liveUnsub: Option.Option<() => void> = Option.none();

  let preSnap = Option.some(
    initialSnapshot(compiled, input, pendingProps, actorLifecycleOf(driver.world().life)),
  );

  const notifyAll = () => {
    for (const listener of Array.from(listeners)) listener();
  };

  const ensureLiveSub = (live: LocalActor<D>) => {
    if (Option.isNone(liveUnsub) && listeners.size > 0)
      liveUnsub = Option.some(live.subscribe(notifyAll));
  };

  const handle: LocalActor<D> = {
    machine,
    send: (event: EventOf<D>) => {
      const checked = sendForEvent(compiled, event);

      Option.match(attached, {
        onNone: () => {
          pendingSends.push(checked);
        },
        onSome: ({ actor }) => {
          driver.send(actor, checked.tag, checked.payload);
        },
      });
    },
    setProps: (patch: PropsPatchOf<D>) => {
      const checked = checkedProps(compiled, patch, `setProps of ${compiled.id}`);

      Option.match(attached, {
        onNone: () => {
          pendingProps = { ...pendingProps, ...checked };
          preSnap = Option.some(
            initialSnapshot(compiled, input, pendingProps, actorLifecycleOf(driver.world().life)),
          );
          notifyAll();
        },
        onSome: ({ handle: live }) => {
          live.setProps(patch);
        },
      });
    },
    getSnapshot: () =>
      Option.match(attached, {
        onNone: () => project<D>(preSnap),
        onSome: ({ handle: live }) => live.getSnapshot(),
      }),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      Option.match(attached, {
        onNone: () => undefined,
        onSome: ({ handle: live }) => ensureLiveSub(live),
      });

      return () => {
        listeners.delete(listener);

        if (listeners.size === 0 && Option.isSome(liveUnsub)) {
          liveUnsub.value();
          liveUnsub = Option.none();
        }
      };
    },
    onEmit: (handlers: EmitHandlersOf<D>) =>
      Option.match(attached, {
        onNone: () => queueEmit(pendingEmits, handlers),
        onSome: ({ handle: live }) => live.onEmit(handlers),
      }),
  };

  bridgeOwners.set(handle, entry);

  const runAttach = () => {
    const previous = Option.filter(attached, ({ actor }) =>
      driver.world().incarnations.has(actorKey(actor)),
    );

    const live = Option.match(previous, {
      onNone: () => {
        const created = admission.createLocal(machine, { input, props: pendingProps }, "component");
        pendingProps = {};
        const actor = linkOf(created).actor;
        attached = Option.some({ handle: created, actor });

        return created;
      },
      onSome: ({ handle: existing, actor }) => {
        driver.input(
          Input.Ensure({
            actor,
            use: Option.some("component"),
            start: "wake",
            wiring: Option.none(),
          }),
        );

        return existing;
      },
    });

    ensureLiveSub(live);
    flushEmits(pendingEmits, (handlers) => live.onEmit(handlers));

    const boundActor = linkOf(live).actor;

    for (const sent of pendingSends.splice(0)) driver.send(boundActor, sent.tag, sent.payload);
    notifyAll();
  };

  const attach = () => {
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

      if (mount.attached && Option.isSome(attached))
        driver.input(Input.Release({ actor: attached.value.actor, use: "component" }));
    };
  };

  return { key, handle, attach };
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
          {},
          {},
          actorLifecycleOf(entry.internals.driver.world().life),
        ),
      ),
    ),
    () => defect("initial fallback snapshot missing"),
  );
