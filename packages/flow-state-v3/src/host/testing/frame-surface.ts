import { Option } from "effect";
import type { Values } from "../../core/compiled.ts";
import { inputOfName, LOCAL_PREFIX } from "../../core/identity.ts";
import { actorKey, type ActorId } from "../../core/world.ts";
import { compiledOf } from "../../compiled-of.ts";
import type { AnyDefinition, Machine } from "../../definition.ts";
import type { Actor, LocalActor } from "../actor-handle.ts";
import { actorIdOf, type ActorRef } from "../refs.ts";
import { initialSnapshot, outsideOf, type Snapshot } from "../snapshot.ts";
import {
  type ActorOfRef,
  type FrameView,
  registerCore,
  registerFrameActor,
  releaseCore,
  type Surface,
  type SurfaceCore,
} from "../surface.ts";
import type { Frame } from "./run.ts";
import type { Tab } from "./steps.ts";

/**
 * A frame Surface and what its player drives: the frame shown (S5), applied and republished, the
 * gesture window its Fired records pass through, and its release.
 */
export type FrameStage = {
  readonly surface: Surface;
  readonly core: SurfaceCore;
  readonly show: (frame: Frame) => void;
  readonly shown: () => Frame;
  readonly release: () => void;
};

/**
 * Makes a frame Surface showing `first`: each actor reads the shown frame's snapshot (an actor the
 * frame lacks reads its pre-attach snapshot), sends are inert and republish the same frame.
 */
// RETURN_TYPE: the FrameStage contract its player drives.
export const stageOf = (
  first: Frame,
  options: { readonly presenting: boolean; readonly firing: () => boolean },
): FrameStage => {
  let shown = first;
  const listeners = new Set<() => void>();
  const handles = new Map<string, Actor>();
  let locals = 0;

  const republish = () => {
    for (const listener of listeners) listener();
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);

    return () => {
      listeners.delete(listener);
    };
  };

  // The same Option for the same snapshot, so a view reading it twice sees one value.
  const shownOf = new WeakMap<Snapshot, Option.Option<Snapshot>>();

  const view = (compiled: ReturnType<typeof compiledOf>, inside: Snapshot) => {
    const known = shownOf.get(inside);

    if (known !== undefined) return known;

    const made = Option.some(outsideOf(compiled, inside));
    shownOf.set(inside, made);

    return made;
  };

  const handleOf = <D extends AnyDefinition>(
    machine: Machine<D>,
    id: ActorId,
    read: () => Option.Option<Snapshot>,
  ) => {
    const actor: LocalActor<D> = {
      machine,
      send: () => republish(),
      // SAFETY: the frame holds an actor of this machine under its identity.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the frame's snapshots are erased and restored at the handle
      getSnapshot: () => read() as Option.Option<Snapshot<D, "outside">>,
      subscribe,
      onEmit: () => () => undefined,
      setProps: () => undefined,
    };

    registerFrameActor(actor, core, id);

    return actor;
  };

  const initialOf = (compiled: ReturnType<typeof compiledOf>, input: Values) =>
    Option.some(initialSnapshot(compiled, input, {}, "active"));

  // RETURN_TYPE: the handle of the ref's own definition, kept erased by identity.
  const shared = <D extends AnyDefinition>(ref: ActorRef<D>): Actor<D> => {
    const id = actorIdOf(ref);
    const key = actorKey(id);
    const known = handles.get(key);

    if (known !== undefined) {
      // SAFETY: the map holds the handle made for this identity, whose machine is the ref's.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- handles are kept erased by identity
      return known as Actor<D>;
    }

    const compiled = compiledOf(ref.machine);
    const before = initialOf(compiled, inputOfName(compiled, id.name));

    const made = handleOf(ref.machine, id, () => {
      const inside = shown.read(ref);

      return inside === undefined ? before : view(compiled, inside);
    });

    handles.set(key, made);

    return made;
  };

  const frame: FrameView = {
    shared,
    lookup: (ref) => (shown.read(ref) === undefined ? Option.none() : Option.some(shared(ref))),
    local: (machine, input) => {
      const compiled = compiledOf(machine);
      const snapshot = initialOf(compiled, input);
      locals += 1;

      return handleOf(
        machine,
        { machine: compiled.id, name: `${LOCAL_PREFIX}${String(locals)}` },
        () => snapshot,
      );
    },
    now: () => shown.now,
    subscribe,
  };

  const surface: Surface = {
    ensure: <R extends ActorRef>(ref: R) => {
      // SAFETY: shared returns the handle of the ref's own definition, which ActorOfRef names.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the generic Surface erases the ref's definition
      const actor = shared(ref) as ActorOfRef<R>;

      return { actor, release: () => undefined };
    },
  };

  const core: SurfaceCore = {
    kind: "frame",
    presenting: options.presenting,
    surface,
    frame: Option.some(frame),
    runtime: () => Option.none(),
    firing: options.firing,
    send: republish,
  };

  registerCore(surface, core);

  return {
    surface,
    core,
    show: (next) => {
      shown = next;
      republish();
    },
    shown: () => shown,
    release: () => {
      releaseCore(core);
      listeners.clear();
    },
  };
};

/**
 * A recorded frame's Surface: the UI under it reads the frame's snapshots, starts nothing, and
 * its sends are inert, reaching only observers.
 *
 * **When to use**
 *
 * To render the app's real components from one frame of a run (`StoryFrame` wraps it), or to read
 * what a screen declares at that frame with `observe`.
 *
 * **Details**
 *
 * An actor the frame lacks reads its pre-attach snapshot and is a gap of the frame; `useNow` reads
 * the frame's time. After each inert send it republishes the same frame, so a controlled input
 * returns to the frame's value. It always registers declarations.
 */
// RETURN_TYPE: a Surface, its stage kept private.
export const frameSurface = (
  frame: Frame,
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts -- the Plan's word: the frame's own tab unless given
  options?: { readonly tab?: Tab },
): Surface => {
  void options;

  return stageOf(frame, { presenting: false, firing: () => true }).surface;
};
