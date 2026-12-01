import { Option } from "effect";
import {
  createContext,
  createElement,
  type ReactNode,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import type { Values } from "../core/compiled.ts";
import type { AnyDefinition, Machine } from "../definition.ts";
import { flowError, invalid, raise } from "../error.ts";
import type { Actor } from "../host/actor-handle.ts";
import { slicesEqual } from "../host/react.ts";
import { selectOnce } from "../host/react-trace.ts";
import type { ActorRef } from "../host/refs.ts";
import type { Snapshot } from "../host/snapshot.ts";
import type { FrameView } from "../host/surface.ts";

/**
 * The frame a frame Surface shows, which the hooks read instead of a Runtime; null under a live
 * provider.
 */
export const FrameContext = createContext<FrameView | null>(null);

/**
 * Provides a frame Surface's view, a new value for each frame shown, so every component that reads
 * Flow's context renders again and registers its callbacks for that frame, memo'd ones included.
 */
// RETURN_TYPE: React component contract preserves ReactNode.
export function FrameProvider(props: {
  readonly frame: FrameView;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- React's children are optional
  readonly children?: ReactNode;
}): ReactNode {
  const { frame } = props;
  const count = useSyncExternalStore(frame.subscribe, frame.shownCount, frame.shownCount);
  const value = useMemo(() => ({ ...frame, shown: count }), [frame, count]);

  return createElement(FrameContext.Provider, { value }, props.children);
}

// An actor of the shown frame: the shared handle when ensuring, else the handle while the frame
// holds the identity.
// oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- as useActorByRef: null for a null ref or an identity the frame lacks
export const useFrameActorByRef = <D extends AnyDefinition>(
  frame: FrameView,
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- as useActorByRef: a null ref looks up nothing
  ref: ActorRef<D> | null,
  ensure: boolean,
) => {
  const read = () => {
    if (ref === null) return null;

    return ensure ? frame.shared(ref) : Option.getOrNull(frame.lookup(ref));
  };

  return useSyncExternalStore(frame.subscribe, read, read);
};

// A local actor under a frame: a gap of the frame, showing its pre-attach snapshot.
export const useFrameLocal = <D extends AnyDefinition>(
  frame: FrameView,
  machine: Machine<D>,
  input: Values,
) => useMemo(() => frame.local(machine, input), [frame.local, machine]);

// A slice of a frame handle's snapshot, the same value until the frame or the slice changes.
export const useFrameView = <D extends AnyDefinition, U>(
  actor: Actor<D>,
  select: (snapshot: Snapshot<D, "outside">) => U,
) => {
  type Kept = { readonly snap: Snapshot<D, "outside">; readonly value: U };

  const kept = useRef(Option.none<Kept>());

  const read = () => {
    const snap = Option.getOrElse(actor.getSnapshot(), () =>
      raise(flowError([invalid(["useView"], "WrongKind", { about: "configuration" })])),
    );

    if (Option.isSome(kept.current) && kept.current.value.snap === snap)
      return kept.current.value.value;

    const next = selectOnce(snap, select);

    const value =
      Option.isSome(kept.current) && slicesEqual(next, kept.current.value.value)
        ? kept.current.value.value
        : next;

    kept.current = Option.some({ snap, value });

    return value;
  };

  return useSyncExternalStore(actor.subscribe, read, read);
};
