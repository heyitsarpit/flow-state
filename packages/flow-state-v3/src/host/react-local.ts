import { Option } from "effect";
import { compiledOf } from "../compiled-of.ts";
import type { Values } from "../core/compiled.ts";
import { inputFieldsOf } from "../core/identity.ts";
import { actorLifecycleOf, Verdict } from "../core/life.ts";
import { Input } from "../core/step.ts";
import { type ActorId, actorKey } from "../core/world.ts";
import type { AnyDefinition, Machine } from "../definition.ts";
import type { EventOf, Parts } from "../derive.ts";
import type { EmitHandlersOf } from "../emit-types.ts";
import { foreignActorRef } from "../error.ts";
import { checkedProps, linkOf, type LocalActor, type PropsPatchOf } from "./actor-handle.ts";
import { BootWord } from "./boot-queue.ts";
import { isEntryOpen, type ProviderEntry } from "./owners/react-pool.ts";
import {
  bridgeAttach,
  bridgeOwners,
  flushEmits,
  type QueuedEmit,
  queueEmit,
  sendForEvent,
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

  const definedProps = (props: Values) =>
    Object.fromEntries(Object.entries(props).filter(([, value]) => value !== undefined));

  let preSnapCache = {
    lifecycle: actorLifecycleOf(driver.world().life),
    props: pendingProps,
    snap: Option.some(
      initialSnapshot(compiled, input, pendingProps, actorLifecycleOf(driver.world().life)),
    ),
  };

  const preSnapshot = () => {
    const lifecycle = actorLifecycleOf(driver.world().life);

    if (preSnapCache.lifecycle !== lifecycle || preSnapCache.props !== pendingProps)
      preSnapCache = {
        lifecycle,
        props: pendingProps,
        snap: Option.some(initialSnapshot(compiled, input, definedProps(pendingProps), lifecycle)),
      };

    return preSnapCache.snap;
  };

  const notifyAll = () => {
    for (const listener of Array.from(listeners)) listener();
  };

  const clearLiveSub = () => {
    Option.match(liveUnsub, { onNone: () => undefined, onSome: (stop) => stop() });
    liveUnsub = Option.none();
  };

  const liveAttached = () =>
    Option.filter(attached, ({ actor }) => {
      if (driver.world().incarnations.has(actorKey(actor)) || !isEntryOpen(entry)) return true;

      attached = Option.none();
      clearLiveSub();

      return false;
    });

  const ensureLiveSub = (live: LocalActor<D>) => {
    if (Option.isNone(liveUnsub) && listeners.size > 0)
      liveUnsub = Option.some(live.subscribe(notifyAll));
  };

  const placeholderActor: ActorId = { machine: compiled.id, name: "" };

  // A send once the boot queue drained or dropped: to the live actor, else the disposed Runtime's
  // answer, else held until this handle's own attach.
  const sendNow = (checked: { readonly tag: string; readonly payload: Values }) =>
    Option.match(liveAttached(), {
      onNone: () => {
        const verdict = driver.verdict(Input.Props({ actor: placeholderActor, patch: {} }));

        if (Verdict.$is("Reject")(verdict) && verdict.code === "RuntimeDisposed")
          driver.send(placeholderActor, checked.tag, checked.payload);
        else pendingSends.push(checked);
      },
      onSome: ({ actor }) => {
        driver.send(actor, checked.tag, checked.payload);
      },
    });

  const handle: LocalActor<D> = {
    machine,
    send: (event: EventOf<D>) => {
      const checked = sendForEvent(compiled, event);

      const queued = () =>
        Option.match(attached, {
          onNone: () => undefined,
          onSome: ({ actor }) => driver.send(actor, checked.tag, checked.payload),
        });

      attachment.reserve();
      entry.internals.bootQueue.offer(BootWord.Send({ owner: handle, run: queued }), {
        Drained: () => sendNow(checked),
        Dropped: () => sendNow(checked),
      });
    },
    setProps: (patch: PropsPatchOf<D>) => {
      const checked = checkedProps(compiled, patch, `setProps of ${compiled.id}`);

      Option.match(liveAttached(), {
        onNone: () => {
          const nextProps = Input.Props({ actor: placeholderActor, patch: checked });
          const verdict = driver.verdict(nextProps);

          if (Verdict.$is("Reject")(verdict) && verdict.code === "RuntimeDisposed")
            driver.offer(nextProps, `setProps of ${compiled.id}`);
          else {
            pendingProps = { ...pendingProps, ...checked };
            notifyAll();
          }
        },
        onSome: ({ handle: live }) => {
          live.setProps(patch);
          pendingProps = { ...pendingProps, ...checked };
        },
      });
    },
    getSnapshot: () =>
      Option.match(liveAttached(), {
        onNone: () => project<D>(preSnapshot()),
        onSome: ({ handle: live }) => live.getSnapshot(),
      }),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      Option.match(liveAttached(), {
        onNone: () => undefined,
        onSome: ({ handle: live }) => ensureLiveSub(live),
      });

      return () => {
        listeners.delete(listener);

        if (listeners.size === 0) clearLiveSub();
      };
    },
    onEmit: (handlers: EmitHandlersOf<D>) =>
      Option.match(liveAttached(), {
        onNone: () => queueEmit(pendingEmits, handlers),
        onSome: ({ handle: live }) => live.onEmit(handlers),
      }),
  };

  bridgeOwners.set(handle, entry);

  const runAttach = () => {
    const previous = liveAttached();

    const live = Option.match(previous, {
      onNone: () => {
        clearLiveSub();

        const created = admission.createLocal(
          machine,
          { input, props: definedProps(pendingProps) },
          "component",
        );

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

  const attachment = bridgeAttach(
    entry,
    handle,
    "all",
    () => runAttach(),
    () =>
      Option.match(liveAttached(), {
        onNone: () => undefined,
        onSome: ({ actor }) => driver.input(Input.Release({ actor, use: "component" })),
      }),
  );

  return { key, handle, attach: attachment.mount };
};
