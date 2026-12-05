import { Cause, type Duration, Effect, Option, Predicate, Result, Schedule } from "effect";
import { compiledOf } from "../compiled-of.ts";
import type { Values } from "../core/compiled.ts";
import { defect } from "../core/defect.ts";
import type { EvidenceOf } from "../core/evidence.ts";
import { inputOfName } from "../core/identity.ts";
import { actorLifecycleOf } from "../core/life.ts";
import { sameValue } from "../core/same.ts";
import { Input } from "../core/step.ts";
import { type ActorId, actorKey } from "../core/world.ts";
import type { AnyDefinition } from "../definition.ts";
import type { EventOf } from "../derive.ts";
import type { EmitHandlersOf } from "../emit-types.ts";
import { FlowError, flowError, flowErrorOf, raise } from "../error.ts";
import {
  type Actor,
  isHandle,
  linkOf,
  listenErased,
  registerBridge,
  registerListen,
} from "./actor-handle.ts";
import { actorIdForHandle, deliveringEmitOf, renderObserverOf } from "./react-trace.ts";
import type { EmitHandlers } from "./emits.ts";
import { BootWord } from "./boot-queue.ts";
import { isEntryOpen, type ProviderEntry, type ReadyFailure } from "./owners/react-pool.ts";
import {
  AttachPhase,
  bridgeAttach,
  bridgeOwners,
  flushEmits,
  type QueuedEmit,
  queueEmit,
  sendForEvent,
  stagePendingEmits,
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

/**
 * A lookup of `ref` for `useActorByRef(ref)`: a handle while the last publication shows
 * the identity (a live incarnation, a record, a quarantined or ended identity, or a lazy entry's
 * transferred view), none otherwise. It never holds, adopts or loads.
 */
export const createSharedLookup = <D extends AnyDefinition>(
  entry: ProviderEntry,
  ref: ActorRef<D>,
) => {
  const actor = entry.internals.admission.namedRef(ref);
  const { driver, handles } = entry.internals;
  let cached = Option.none<Actor<D>>();

  let overlaid = Option.none<Actor<D>>();

  const overlaidHandle = () => {
    const made = Option.getOrElse(overlaid, () => handles.shared(ref.machine, actor));
    overlaid = Option.some(made);

    return made;
  };

  return {
    actor,
    compiled: compiledOf(ref.machine),
    // The handle a hook shows while a payload above it carries the identity: the same object each
    // render, so React's server snapshot stays stable.
    overlaid: overlaidHandle,
    getSnapshot: () => {
      if (!driver.publication.shows(actor)) {
        cached = Option.none();

        return cached;
      }

      if (Option.isNone(cached)) cached = Option.some(handles.shared(ref.machine, actor));

      return cached;
    },
    subscribe: (listener: () => void) => driver.publication.watchShown(actor, listener),
  };
};

const bridgeNames = new WeakMap<WeakKey, ActorId>();

/**
 * The identity a handle names: a shared bridge's ref, or a handle's own; none for a local actor's
 * handle, which no payload carries.
 */
export const namedActorOf = <D extends AnyDefinition>(actor: Actor<D>) =>
  Option.orElse(Option.fromUndefinedOr(bridgeNames.get(actor)), () =>
    isHandle(actor) ? Option.some(linkOf(actor).actor) : Option.none(),
  );

type SharedLive<D extends AnyDefinition> = { readonly actor: ActorId; readonly handle: Actor<D> };

/**
 * Builds the handle `useActorByRef(ref, {})` returns: sends and emit listeners buffered before
 * attach, the ensure at the commit's attach (which adopts a lazy entry with the ref's machine), and
 * a fresh ensure while mounted when the actor ends.
 */
export const createSharedBridge = <D extends AnyDefinition>(
  entry: ProviderEntry,
  ref: ActorRef<D>,
) => {
  const { admission, driver, handles } = entry.internals;
  const actor = admission.namedRef(ref);
  const compiled = compiledOf(ref.machine);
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

  const pendingSends: Array<{ readonly tag: string; readonly payload: Values }> = [];
  const pendingEmits: Array<QueuedEmit> = [];
  const listeners = new Set<() => void>();

  const notifyAll = () => {
    for (const listener of Array.from(listeners)) listener();
  };

  // An `onEmit` record, its types erased: queued before attach, the live actor's after.
  const listen = (handlers: EmitHandlers) =>
    AttachPhase.$match(attachment.phase(), {
      Unattached: () => queueEmit(pendingEmits, handlers),
      Queued: () => queueEmit(pendingEmits, handlers),
      Attached: ({ live }) => listenErased(live.handle, handlers),
      Ended: ({ live }) => listenErased(live.handle, handlers),
    });

  const handle: Actor<D> = {
    machine: ref.machine,
    send: (event: EventOf<D>) => {
      const checked = sendForEvent(compiled, event);
      const run = () => driver.send(actor, checked.tag, checked.payload);

      const now = () =>
        AttachPhase.$match(attachment.phase(), {
          Unattached: () => (isEntryOpen(entry) ? void pendingSends.push(checked) : run()),
          Queued: () => (isEntryOpen(entry) ? void pendingSends.push(checked) : run()),
          Attached: run,
          Ended: run,
        });

      attachment.reserve();
      entry.internals.bootQueue.offer(BootWord.Word({ owner: handle, run }), now);
    },
    getSnapshot: () => {
      const published = driver.publication.view(actor, compiled);

      return Option.isSome(published) ? project<D>(published) : project<D>(fallbackSnapshot());
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);

      return () => void listeners.delete(listener);
    },
    onEmit: (handlers: EmitHandlersOf<D>) => listen(handlers),
  };

  const attachment = bridgeAttach<SharedLive<D>>(
    entry,
    "useActorByRef",
    handle,
    (queue, owner) => queue.withdrawAttach(owner),
    {
      attach: () => {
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

        staged.commit();
        const ensuredActor = ensured.success;

        return {
          actor: ensuredActor,
          handle:
            actorKey(ensuredActor) === actorKey(actor)
              ? preLive
              : handles.shared(ref.machine, ensuredActor),
        };
      },
      flush: (live) => {
        flushEmits(pendingEmits, (handlers) => listenErased(live.handle, handlers));

        for (const sent of pendingSends.splice(0)) driver.send(live.actor, sent.tag, sent.payload);
      },
      release: (live) => driver.input(Input.Release({ actor: live.actor, use: "component" })),
      changed: notifyAll,
      renews: true,
    },
  );

  bridgeOwners.set(handle, entry);
  bridgeNames.set(handle, actor);
  registerListen(handle, listen);
  registerBridge(
    handle,
    driver,
    () =>
      AttachPhase.$match(attachment.phase(), {
        Unattached: () => Option.none(),
        Queued: () => Option.none(),
        Attached: ({ live }) => Option.some(live.actor),
        Ended: ({ live }) => Option.some(live.actor),
      }),
    Option.some(actor),
  );

  return { handle, attach: attachment.mount };
};

// FLOW_STATE_ALLOW_UNKNOWN: an authored handler record's value: a function or a slot's record.
type HandlerTree = Readonly<Record<string, unknown>>;

// FLOW_STATE_ALLOW_UNKNOWN: an emit handler, called with the arguments the emit was heard with.
type Handler = (...args: ReadonlyArray<unknown>) => unknown;

// FLOW_STATE_ALLOW_UNKNOWN: an authored record's value, recognised as a handler.
// RETURN_TYPE: a type guard states the handler it narrows to.
const isHandler = (x: unknown): x is Handler => Predicate.isFunction(x);

// FLOW_STATE_ALLOW_UNKNOWN: an authored record's value, recognised as a slot's record.
// RETURN_TYPE: a type guard states the record it narrows to.
const isTree = (x: unknown): x is HandlerTree =>
  Predicate.isObject(x) && !Array.isArray(x) && !Predicate.isFunction(x);

// The handlers record's paths to its handlers, each slot's name before its emits'.
// RETURN_TYPE: recursive: each slot's record is walked under its name.
const handlerPaths = (tree: HandlerTree, at: ReadonlyArray<string>): Array<Array<string>> =>
  Object.entries(tree).flatMap(([name, value]) => {
    if (isHandler(value)) return [[...at, name]];

    return isTree(value) ? handlerPaths(value, [...at, name]) : [];
  });

/**
 * The emits an `onEmit` record names, as one key: a hook listens again only when they change.
 */
export const namedEmits = (handlers: HandlerTree) =>
  handlerPaths(handlers, [])
    .map((path) => path.join("/"))
    .join(" ");

// The handler down a path of the record, if it has one.
// FLOW_STATE_ALLOW_UNKNOWN: each step down the path reads an authored record's value.
const handlerAt = (tree: HandlerTree, path: ReadonlyArray<string>) =>
  Option.filter(
    path.reduce<Option.Option<unknown>>(
      (at, name) =>
        Option.flatMap(at, (node) =>
          isTree(node) && Object.hasOwn(node, name) ? Option.some(node[name]) : Option.none(),
        ),
      Option.some(tree),
    ),
    isHandler,
  );

// One emit a hook heard, waiting for the commit of a render at or after its publication.
type Owed = {
  readonly path: ReadonlyArray<string>;
  // FLOW_STATE_ALLOW_UNKNOWN: the arguments an emit's handler is called with.
  readonly args: ReadonlyArray<unknown>;
  readonly stamp: number;
  readonly actor: ActorId;
  readonly address: string;
  readonly name: string;
  readonly payload: EvidenceOf<"Emitted">["payload"];
  readonly turn: number;
};

// FLOW_STATE_ALLOW_UNKNOWN: a recording handler or a slot's record, as the handlers hold them.
type RecordedEntry = readonly [string, unknown];

// A record of the same emits as `tree` whose every handler queues its arguments under its path.
// RETURN_TYPE: recursive: each slot's record is copied under its name.
const recorderOf = (
  tree: HandlerTree,
  at: ReadonlyArray<string>,
  // FLOW_STATE_ALLOW_UNKNOWN: the arguments an emit's handler is called with.
  heard: (path: ReadonlyArray<string>, args: ReadonlyArray<unknown>) => void,
): HandlerTree =>
  Object.fromEntries(
    Object.entries(tree).flatMap(([name, value]) => recordedEntry(name, value, at, heard)),
  );

// One entry of a recorder: a handler's recording, a slot's record copied, nothing else.
// RETURN_TYPE: both branches' entries are read as one list of names and values.
const recordedEntry = (
  name: string,
  // FLOW_STATE_ALLOW_UNKNOWN: an authored record's value: a handler or a slot's record.
  value: unknown,
  at: ReadonlyArray<string>,
  // FLOW_STATE_ALLOW_UNKNOWN: the arguments an emit's handler is called with.
  heard: (path: ReadonlyArray<string>, args: ReadonlyArray<unknown>) => void,
): ReadonlyArray<RecordedEntry> => {
  // FLOW_STATE_ALLOW_UNKNOWN: the arguments an emit's handler is called with.
  if (isHandler(value))
    return [[name, (...args: ReadonlyArray<unknown>) => heard([...at, name], args)]];

  return isTree(value) ? [[name, recorderOf(value, [...at, name], heard)]] : [];
};

/**
 * A hook's emits owed to a commit, one queue per mounted hook: `listen(actor, handlers, ask)` queues
 * each emit the handlers name with the publication version that delivered it and asks React for a
 * render; `flush(seen, latest)` runs, in order, every queued emit at or before the version a
 * committed render read, by the latest render's handlers, each call guarded on its own (a throw is
 * one report). Listening again for other names keeps the queue; `clear` drops it, at an unmount,
 * another actor or the Runtime's disposal.
 */
export const owedEmits = (entry: ProviderEntry) => {
  const { driver } = entry.internals;
  const owed: Array<Owed> = [];

  const queueFor = <D extends AnyDefinition>(actor: Actor<D>) => {
    const observer = renderObserverOf(driver);

    observer?.handlerOrdinal(owed);

    // FLOW_STATE_ALLOW_UNKNOWN: the arguments an emit's handler is called with.
    return (path: ReadonlyArray<string>, args: ReadonlyArray<unknown>) => {
      const delivering = deliveringEmitOf(driver);

      const emittedActor = Option.match(delivering, {
        onNone: () => actorIdForHandle(actor),
        onSome: (e) => e.actor,
      });

      const address = Option.match(delivering, { onNone: () => "", onSome: (e) => e.address });

      const name = Option.match(delivering, {
        onNone: () => path.at(-1) ?? "",
        onSome: (e) => e.name,
      });

      const payload = Option.match(delivering, {
        onNone: () => ({}),
        onSome: (e) => e.payload,
      });

      const turn = observer?.turnForEmit(emittedActor, address, name) ?? 0;

      owed.push({
        path,
        args,
        stamp: driver.publication.version(),
        actor: emittedActor,
        address,
        name,
        payload,
        turn,
      });
    };
  };

  return {
    listen: <D extends AnyDefinition>(
      actor: Actor<D>,
      handlers: EmitHandlersOf<D>,
      ask: () => void,
    ) => {
      const enqueue = queueFor(actor);

      return listenErased(
        actor,
        recorderOf(handlers, [], (path, args) => {
          enqueue(path, args);
          ask();
        }),
      );
    },
    clear: () => {
      owed.length = 0;
    },
    flush: <D extends AnyDefinition>(actor: Actor<D>, seen: number, latest: EmitHandlersOf<D>) => {
      if (!isEntryOpen(entry)) {
        owed.length = 0;

        return;
      }

      const due = owed.findIndex((o) => o.stamp > seen);
      const ready = owed.splice(0, due < 0 ? owed.length : due);
      const active: Array<{ readonly o: Owed; readonly run: Handler }> = [];

      for (const o of ready) {
        const handler = handlerAt(latest, o.path);

        if (Option.isSome(handler)) active.push({ o, run: handler.value });
      }

      if (active.length === 0) return;

      const observer = renderObserverOf(driver);
      const ordinal = observer?.handlerOrdinal(owed) ?? 1;
      const commit = observer?.ensureCommit() ?? 0;

      for (const { o, run } of active) {
        observer?.heard(o.actor, o.address, o.name, o.payload, ordinal, o.turn, commit);
        const ran = Result.try({ try: () => run(...o.args), catch: (cause) => cause });

        if (Result.isFailure(ran))
          entry.internals.report(
            Cause.die(
              flowErrorOf(
                [
                  {
                    code: "Defect",
                    path: [compiledOf(actor.machine).id, "onEmit", ...o.path],
                    details: { reason: "ListenerThrew", name: o.path.at(-1) ?? "" },
                  },
                ],
                ran.failure,
              ),
            ),
          );
      }
    },
  };
};

const tickCounts = new WeakMap<WeakKey, number>();

/**
 * Calls `tick` every `every` on the Runtime Clock, as a task of the Runtime's work, so its
 * disposal stops it; returns the stop.
 */
export const ticksOn = (entry: ProviderEntry, every: Duration.Duration, tick: () => void) => {
  const { work } = entry.internals.driver;
  const count = (tickCounts.get(work) ?? 0) + 1;

  tickCounts.set(work, count);
  const key = `useNow ${String(count)}`;

  work.fork(
    key,
    Effect.repeat(Effect.sync(tick), Schedule.spaced(every)).pipe(Effect.delay(every)),
    () => undefined,
  );

  return () => work.cancel(key);
};

const foreignRef = (path: ReadonlyArray<string>) =>
  raise(flowError([{ code: "ForeignActorRef", path, details: { reason: "OtherRuntime" } }]));

/**
 * Verifies that `actor` belongs to the active `<FlowProvider>` Runtime before `useView` reads or
 * subscribes to it; rejects foreign handles with `ForeignActorRef`.
 */
export const assertOwnActor = <D extends AnyDefinition>(entry: ProviderEntry, actor: Actor<D>) => {
  const machineId = compiledOf(actor.machine).id;
  const bridged = bridgeOwners.get(actor);

  if (bridged !== undefined) return bridged === entry ? undefined : foreignRef([machineId]);

  if (!isHandle(actor)) return foreignRef([machineId]);

  const link = linkOf(actor);

  return link.runtime === entry.internals.driver
    ? undefined
    : foreignRef([link.actor.machine, link.actor.name]);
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
