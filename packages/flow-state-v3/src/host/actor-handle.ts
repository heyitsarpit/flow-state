import { Option, Predicate } from "effect";
import { defect } from "../core/defect.ts";
import type { ActorId } from "../core/world.ts";
import type { AnyDefinition, Machine } from "../definition.ts";
import type { EventOf } from "../derive.ts";
import type { EmitHandlersOf } from "../emit-types.ts";
import { entry } from "../entry.ts";
import type { Driver } from "./driver.ts";
import type { EmitHandlers, Emits } from "./emits.ts";
import type { ActorRef } from "./refs.ts";
import { outside, type Snapshot, snapshotOf } from "./snapshot.ts";

/**
 * A handle to an actor: it follows the identity, not the incarnation.
 *
 * **Details**
 *
 * `onEmit(handlers)` adds a listener of the actor's emits, any of its own and, under each slot's
 * name, its fragments'; it returns the listener's stop. Listening is not a use.
 */
export type Actor<D extends AnyDefinition = AnyDefinition> = {
  readonly machine: Machine<D>;
  // A method, so a handle of one machine reads as a handle of any machine.
  send(event: EventOf<D>): void;
  readonly getSnapshot: () => Option.Option<Snapshot<D, "outside">>;
  // A method, so a handle of one machine reads as a handle of any machine.
  onEmit(handlers: EmitHandlersOf<D>): () => void;
};

// The Runtime and identity each handle belongs to, kept beside it rather than on it, so no
// caller reaches the driver through a handle.
const handles = new WeakMap<WeakKey, { readonly runtime: Driver; readonly actor: ActorId }>();

/**
 * Whether a target is a handle a Runtime made, rather than a ref.
 */
// RETURN_TYPE: a type guard states the type it narrows to.
export const isHandle = (target: Actor | ActorRef): target is Actor => handles.has(target);

/**
 * The Runtime and identity a handle belongs to.
 */
export const linkOf = (handle: Actor) =>
  handles.get(handle) ?? defect("a handle without its Runtime");

/**
 * A Runtime's handle maker: each handle sends to, reads and listens to one identity of it.
 */
export const makeHandles =
  (driver: Driver, emits: Emits) =>
  // RETURN_TYPE: the Actor contract keeps its machine's definition type.
  <D extends AnyDefinition>(machine: Machine<D>, actor: ActorId): Actor<D> => {
    const handle: Actor<D> = {
      machine,
      send: entry(`send to ${actor.name}`, (event: EventOf<D>) => {
        // An event a caller without types sent: no tag names no event, so the driver refuses it.
        if (!Predicate.hasProperty(event, "_tag") || !Predicate.isString(event._tag))
          return driver.send(actor, "", {});

        const { _tag: tag, ...payload } = event;
        driver.send(actor, tag, payload);
      }),
      getSnapshot: entry(`getSnapshot of ${actor.name}`, () =>
        Option.map(snapshotOf(driver, actor), (x) => outside(machine, x)),
      ),
      onEmit: entry(`onEmit of ${actor.name}`, (handlers: EmitHandlers) =>
        emits.listen(actor, handlers),
      ),
    };

    handles.set(handle, { runtime: driver, actor });

    return handle;
  };
