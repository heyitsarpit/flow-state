import { Option, Result } from "effect";
import { compiledOf } from "../compiled-of.ts";
import type { Values } from "../core/compiled.ts";
import { inputFieldsOf } from "../core/identity.ts";
import { actorLifecycleOf, Verdict } from "../core/life.ts";
import { sameValue } from "../core/same.ts";
import { Input } from "../core/step.ts";
import { type ActorId, actorKey } from "../core/world.ts";
import type { AnyDefinition, Machine } from "../definition.ts";
import type { EventOf, Parts } from "../derive.ts";
import type { EmitHandlersOf } from "../emit-types.ts";
import { FlowError, flowErrorOf, foreignActorRef, raise } from "../error.ts";
import {
  checkedProps,
  linkOf,
  listenErased,
  type LocalActor,
  type PropsPatchOf,
  registerBridge,
  registerListen,
} from "./actor-handle.ts";
import type { EmitHandlers } from "./emits.ts";
import { BootWord } from "./boot-queue.ts";
import { isEntryOpen, type ProviderEntry } from "./owners/react-pool.ts";
import { renderObserverOf } from "./react-trace.ts";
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
import { actorIdOf, refOf } from "./refs.ts";
import { initialSnapshot, project } from "./snapshot.ts";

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
 * The props a render passes as the whole value its machine reads: each declared prop, a left-out
 * one as `undefined`, which returns it to its default. A prop its Schema refuses throws
 * `SchemaValidation` (`PropsRefused`) in that render.
 */
export const renderedProps = <D extends AnyDefinition>(
  machine: Machine<D>,
  given: PropsPatchOf<D>,
) => {
  const compiled = compiledOf(machine);
  const checked = checkedProps(compiled, given, `useActor ${compiled.id}`);

  return Object.fromEntries([...compiled.props.checks.keys()].map((name) => [name, checked[name]]));
};

const definedProps = (props: Values) =>
  Object.fromEntries(Object.entries(props).filter(([, value]) => value !== undefined));

type Live<D extends AnyDefinition> = { readonly actor: ActorId; readonly handle: LocalActor<D> };

/**
 * Builds a local actor's React handle: one attach phase, and one props owner whose base is
 * the last props a committed render passed. Before attach the props are one replaceable patch its
 * attach carries as creation's; after attach a changed render queues one props update
 * with the whole value. A remount re-attaches the actor an earlier mount minted while it lives, as
 * React Strict Mode remounts.
 */
export const createLocalBridge = <D extends AnyDefinition>(
  entry: ProviderEntry,
  machine: Machine<D>,
  input: Parts<D>["Input"],
  key: string,
  initial: Option.Option<Values>,
) => {
  const compiled = compiledOf(machine);
  const { admission, driver } = entry.internals;
  const pendingSends: Array<{ readonly tag: string; readonly payload: Values }> = [];
  const pendingEmits: Array<QueuedEmit> = [];
  const listeners = new Set<() => void>();
  const props = { rendered: initial, slot: Option.getOrElse(initial, () => ({})) };

  let preSnapCache = {
    lifecycle: actorLifecycleOf(driver.world().life),
    slot: props.slot,
    snap: Option.some(
      initialSnapshot(
        compiled,
        input,
        definedProps(props.slot),
        actorLifecycleOf(driver.world().life),
      ),
    ),
  };

  const preSnapshot = () => {
    const lifecycle = actorLifecycleOf(driver.world().life);

    if (preSnapCache.lifecycle !== lifecycle || preSnapCache.slot !== props.slot)
      preSnapCache = {
        lifecycle,
        slot: props.slot,
        snap: Option.some(initialSnapshot(compiled, input, definedProps(props.slot), lifecycle)),
      };

    return preSnapCache.snap;
  };

  const notifyAll = () => {
    for (const listener of Array.from(listeners)) listener();
  };

  const placeholderActor: ActorId = { machine: compiled.id, name: "" };

  const sendNow = (checked: { readonly tag: string; readonly payload: Values }) =>
    AttachPhase.$match(attachment.phase(), {
      Unattached: () => {
        if (isEntryOpen(entry)) pendingSends.push(checked);
        else driver.send(placeholderActor, checked.tag, checked.payload);
      },
      Queued: () => {
        if (isEntryOpen(entry)) pendingSends.push(checked);
        else driver.send(placeholderActor, checked.tag, checked.payload);
      },
      Attached: ({ live }) => driver.send(live.actor, checked.tag, checked.payload),
      Ended: ({ live }) => driver.send(live.actor, checked.tag, checked.payload),
    });

  // A props patch before attach: merged into the slot, unless the Runtime refuses props anyway.
  const slotPatch = (checked: Values) => {
    const nextProps = Input.Props({ actor: placeholderActor, patch: checked });
    const verdict = driver.verdict(nextProps);

    if (Verdict.$is("Reject")(verdict) && verdict.code === "RuntimeDisposed")
      driver.offer(nextProps, `setProps of ${compiled.id}`);
    else {
      props.slot = { ...props.slot, ...checked };
      notifyAll();
    }
  };

  // An `onEmit` record, its types erased: queued before attach, the live actor's after.
  const listen = (handlers: EmitHandlers) =>
    AttachPhase.$match(attachment.phase(), {
      Unattached: () => queueEmit(pendingEmits, handlers),
      Queued: () => queueEmit(pendingEmits, handlers),
      Attached: ({ live }) => listenErased(live.handle, handlers),
      Ended: ({ live }) => listenErased(live.handle, handlers),
    });

  const handle: LocalActor<D> = {
    machine,
    send: (event: EventOf<D>) => {
      const checked = sendForEvent(compiled, event);

      const queued = () =>
        AttachPhase.$match(attachment.phase(), {
          Unattached: () => undefined,
          Queued: () => undefined,
          Attached: ({ live }) => driver.send(live.actor, checked.tag, checked.payload),
          Ended: ({ live }) => driver.send(live.actor, checked.tag, checked.payload),
        });

      attachment.reserve();
      entry.internals.bootQueue.offer(BootWord.Word({ owner: handle, run: queued }), () =>
        sendNow(checked),
      );
    },
    setProps: (patch: PropsPatchOf<D>) => {
      const checked = checkedProps(compiled, patch, `setProps of ${compiled.id}`);

      AttachPhase.$match(attachment.phase(), {
        Unattached: () => slotPatch(checked),
        Queued: () => slotPatch(checked),
        Attached: ({ live }) => live.handle.setProps(patch),
        Ended: ({ live }) => live.handle.setProps(patch),
      });
    },
    getSnapshot: () =>
      AttachPhase.$match(attachment.phase(), {
        Unattached: () => project<D>(preSnapshot()),
        Queued: () => project<D>(preSnapshot()),
        Attached: ({ live }) => live.handle.getSnapshot(),
        Ended: ({ last }) => project<D>(last),
      }),
    subscribe: (listener: () => void) => {
      listeners.add(listener);

      return () => void listeners.delete(listener);
    },
    onEmit: (handlers: EmitHandlersOf<D>) => listen(handlers),
  };

  const attachment = bridgeAttach<Live<D>>(
    entry,
    "useActor",
    handle,
    (queue, owner) => queue.withdrawAll(owner),
    {
      attach: (previous) =>
        Option.match(
          Option.filter(previous, (live) => driver.world().incarnations.has(actorKey(live.actor))),
          {
            onNone: () => {
              const staging = { staged: Option.none<ReturnType<typeof stagePendingEmits>>() };

              const created = Result.try({
                try: () =>
                  admission.createLocal(
                    machine,
                    { input, props: definedProps(props.slot) },
                    "component",
                    (minted) => {
                      staging.staged = Option.some(stagePendingEmits(pendingEmits, minted));
                    },
                  ),
                catch: (cause) =>
                  cause instanceof FlowError
                    ? cause
                    : flowErrorOf(
                        [
                          {
                            code: "Defect",
                            path: ["useActor"],
                            details: { reason: "CallFailed", name: "useActor" },
                          },
                        ],
                        cause,
                      ),
              });

              if (Result.isFailure(created)) {
                Option.match(staging.staged, {
                  onNone: () => undefined,
                  onSome: (staged) => staged.rollback(),
                });

                return raise(created.failure);
              }

              Option.match(staging.staged, {
                onNone: () => undefined,
                onSome: (staged) => staged.commit(),
              });

              return { actor: linkOf(created.success).actor, handle: created.success };
            },
            onSome: (live) => {
              driver.input(
                Input.Ensure({
                  actor: live.actor,
                  use: Option.some("component"),
                  start: "wake",
                  wiring: Option.none(),
                }),
              );

              return live;
            },
          },
        ),
      flush: (live) => {
        flushEmits(pendingEmits, (handlers) => listenErased(live.handle, handlers));

        for (const sent of pendingSends.splice(0)) driver.send(live.actor, sent.tag, sent.payload);
      },
      release: (live) => driver.input(Input.Release({ actor: live.actor, use: "component" })),
      changed: notifyAll,
      renews: false,
    },
  );

  bridgeOwners.set(handle, entry);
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
    Option.none(),
  );

  // The props a committed render passed: equal to the base, nothing; changed, the base moves
  // and the slot takes them before attach, or one props update carries them whole after.
  const rendered = (next: Values) => {
    if (Option.exists(props.rendered, (base) => sameValue(base, next))) return;

    props.rendered = Option.some(next);

    AttachPhase.$match(attachment.phase(), {
      Unattached: () => {
        props.slot = next;
        notifyAll();
      },
      Queued: () => {
        props.slot = next;
        notifyAll();
      },
      Attached: ({ live }) => {
        renderObserverOf(driver)?.ensureCommit();
        live.handle.setProps(next);
      },
      Ended: ({ live }) => {
        renderObserverOf(driver)?.ensureCommit();
        live.handle.setProps(next);
      },
    });
  };

  return { key, handle, attach: attachment.mount, rendered };
};
