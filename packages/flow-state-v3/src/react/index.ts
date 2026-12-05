"use client";

import { Option, type Types } from "effect";
import {
  createElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Values } from "../core/compiled.ts";
import { inputOfName } from "../core/identity.ts";
import { compiledOf } from "../compiled-of.ts";
import type { AnyDefinition } from "../definition.ts";
import type { Parts } from "../derive.ts";
import type { EmitHandlersOf } from "../emit-types.ts";
import { initialSnapshot, project, type Snapshot } from "../host/snapshot.ts";
import { clientView, onApplied, serverView } from "../host/react-overlay.ts";
import type {
  Actor,
  ActorRef,
  App,
  LocalActor,
  Machine,
  PropsPatchOf,
  Runtime,
  RuntimeSetup,
} from "../index.ts";
import {
  commitSetupEntry,
  entryForRuntime,
  peekSetupEntry,
  type ProviderEntry,
  type ReadyFailure,
  readyFailureOf,
  releaseProviderEntry,
  setupKey,
  watchExternalBoot,
} from "../host/owners/react-pool.ts";
import { createLocalBridge, localInputKey, renderedProps } from "../host/react-local.ts";
import { coreOf, type Surface } from "../host/surface.ts";
import {
  FrameContext,
  FrameProvider,
  useFrameActorByRef,
  useFrameLocal,
  useFrameView,
} from "./frame.ts";
import { OverlayContext, ProviderContext, useProviderEntry } from "./contexts.ts";
import {
  assertOwnActor,
  createSharedBridge,
  createSharedLookup,
  emptyFallbackSnapshot,
  entryLifecycle,
  namedEmits,
  owedEmits,
  missingProvider,
  namedActorOf,
  slicesEqual,
  throwReadyFailure,
} from "../host/react.ts";
import { selectOnce, selectViewOnce } from "../host/react-trace.ts";

type EmptyOptions = Record<string, never>;

// An attach the boot queue's drain refused, thrown in the next render so the component's
// ErrorBoundary receives it, as an attach after ready raises from its effect.
// FLOW_STATE_ALLOW_UNKNOWN: whatever the attach threw.
const useRaiseInRender = () => {
  const [refused, setRefused] = useState(Option.none<ReadyFailure>());

  if (Option.isSome(refused)) throwReadyFailure(refused.value);

  return useCallback((thrown: unknown) => setRefused(Option.some({ thrown })), []);
};

/**
 * Props of {@link FlowProvider}: a managed {@link RuntimeSetup}, an externally constructed
 * {@link Runtime}, or a {@link Surface}: exactly one.
 */
export type FlowProviderProps<R = never, A extends App = App> =
  | {
      readonly setup: RuntimeSetup<R, A>;
      readonly runtime?: never;
      readonly surface?: never;
      readonly children?: ReactNode;
    }
  | {
      readonly runtime: Runtime<R, A>;
      readonly setup?: never;
      readonly surface?: never;
      readonly children?: ReactNode;
    }
  | {
      readonly surface: Surface;
      readonly setup?: never;
      readonly runtime?: never;
      readonly children?: ReactNode;
    };

type RuntimeProps<R, A extends App> = Exclude<
  FlowProviderProps<R, A>,
  { readonly surface: Surface }
>;

type InputOption<D extends AnyDefinition> = [keyof Parts<D>["Input"]] extends [never]
  ? { readonly input?: Parts<D>["Input"] }
  : { readonly input: Parts<D>["Input"] };

type PropsOption<D extends AnyDefinition> = [keyof Parts<D>["Props"]] extends [never]
  ? { readonly props?: never }
  : { readonly props?: PropsPatchOf<D> };

/**
 * Options accepted by {@link useActor}: `input` is required when the machine declares `Flow.input`
 * fields and optional otherwise; `props`, only for a machine that declares props, is read on every
 * render and applied whole.
 *
 * **Gotchas**
 *
 * - A prop left out of `props` returns to its default.
 */
export type UseActorOptions<D extends AnyDefinition> = Types.Simplify<
  InputOption<D> & PropsOption<D>
>;

// Whether the Runtime applied the payload of `id`.
const appliedIn = (entry: ProviderEntry) => (id: string) =>
  entry.internals.driver.world().hydrated.has(id);

const entryForProps = <R, A extends App>(props: RuntimeProps<R, A>) =>
  props.runtime !== undefined ? entryForRuntime(props.runtime) : peekSetupEntry(props.setup);

const sameActiveEntry = (committed: ProviderEntry, candidate: ProviderEntry) => {
  if (committed.mode !== candidate.mode || committed.key !== candidate.key) return false;

  return candidate.mode === "runtime"
    ? committed.token === candidate.token
    : committed === candidate;
};

/**
 * Provides a Flow {@link Runtime} to its subtree, managing setup Runtimes by `(app.id, scope)`.
 *
 * **When to use**
 *
 * Wrap the React subtree that calls {@link useActorByRef}, {@link useActor}, or {@link useView}.
 * Pass `setup` when React owns the Runtime's lifetime or `runtime` when the caller owns it; pass a
 * `surface` to render from a recorded frame (`frameSurface`) or a live Runtime's Surface.
 *
 * **Details**
 *
 * Setup providers construct inertly on render without side effects and acquire the Runtime at commit,
 * sharing one live Runtime per `(app.id, scope)` across re-mounts and sibling providers within
 * `freeGrace`. External `runtime` providers are never disposed on unmount. Ready failures throw in
 * render to the nearest ErrorBoundary.
 */
// RETURN_TYPE: React component contract preserves ReactNode across failure and normal renders.
export function FlowProvider<R = never, A extends App = App>(
  props: FlowProviderProps<R, A>,
): ReactNode {
  if (props.surface === undefined) return createElement(RuntimeProvider<R, A>, props);

  const core = coreOf(props.surface);

  return Option.match(core.frame, {
    onSome: (frame) => createElement(FrameProvider, { frame }, props.children),
    onNone: () =>
      Option.match(core.runtime(), {
        onNone: () => missingProvider("FlowProvider"),
        onSome: (runtime) => createElement(RuntimeProvider, { runtime, children: props.children }),
      }),
  });
}

// RETURN_TYPE: React component contract preserves ReactNode across failure and normal renders.
function RuntimeProvider<R, A extends App>(props: RuntimeProps<R, A>): ReactNode {
  const [committed, setCommitted] = useState<Option.Option<ProviderEntry>>(Option.none());
  const [, setTick] = useState(0);

  if (
    props.runtime === undefined &&
    Option.isSome(committed) &&
    committed.value.mode === "setup" &&
    committed.value.key === setupKey(props.setup)
  ) {
    const failed = readyFailureOf(committed.value);

    if (Option.isSome(failed)) throwReadyFailure(failed.value);
  }

  const candidate = entryForProps(props);

  const active =
    Option.isSome(committed) && sameActiveEntry(committed.value, candidate)
      ? committed.value
      : candidate;

  const failure = readyFailureOf(active);

  if (Option.isSome(failure)) throwReadyFailure(failure.value);

  useLayoutEffect(() => {
    if (candidate.mode === "runtime") {
      setCommitted((prev) =>
        Option.isSome(prev) && prev.value === candidate ? prev : Option.some(candidate),
      );

      return watchExternalBoot(candidate, () => setTick((n) => n + 1));
    }

    const entry = commitSetupEntry(candidate);
    setCommitted((prev) =>
      Option.isSome(prev) && prev.value === entry ? prev : Option.some(entry),
    );

    if (Option.isSome(readyFailureOf(entry))) {
      setTick((n) => n + 1);

      return () => releaseProviderEntry(entry);
    }

    const unsubReady = entry.subscribeReady(() => {
      if (Option.isSome(readyFailureOf(entry))) setTick((n) => n + 1);
    });

    return () => {
      unsubReady();
      releaseProviderEntry(entry);
    };
  }, [candidate]);

  return createElement(ProviderContext.Provider, { value: active }, props.children);
}

/**
 * Looks up or ensures a shared actor inside the nearest {@link FlowProvider}.
 *
 * **When to use**
 *
 * Pass `(ref, {})` when this component ensures the actor for its mounted lifetime; omit options
 * (`useActorByRef(ref)`) to observe an actor only while a live incarnation exists, returning `null`
 * otherwise. Pass `null` to skip lookup cleanly.
 */
/* oxlint-disable lint-bomb/no-nullish-function-contracts -- React public binding API returns null for null/absent lookup and allows omitting options when no input is declared */
// RETURN_TYPE: overloaded between null, Actor<D>, and Actor<D> | null depending on arguments.
export function useActorByRef(ref: null, options?: EmptyOptions): null;
// RETURN_TYPE: overloaded between null, Actor<D>, and Actor<D> | null depending on arguments.
export function useActorByRef<D extends AnyDefinition>(
  ref: ActorRef<D>,
  options: EmptyOptions,
): Actor<D>;
// RETURN_TYPE: overloaded between null, Actor<D>, and Actor<D> | null depending on arguments.
export function useActorByRef<D extends AnyDefinition>(
  ref: ActorRef<D> | null,
  options?: EmptyOptions,
): Actor<D> | null;
// RETURN_TYPE: overloaded between null, Actor<D>, and Actor<D> | null depending on arguments.
export function useActorByRef<D extends AnyDefinition>(
  ref: ActorRef<D> | null,
  options?: EmptyOptions,
): Actor<D> | null {
  const frame = useContext(FrameContext);

  // A provider's kind never changes under a mounted component, so each branch keeps its hooks.
  if (frame !== null) return useFrameActorByRef(frame, ref, options !== undefined);

  const entry = useProviderEntry("useActorByRef");
  const overlays = useContext(OverlayContext);
  const ensureMode = options !== undefined;
  const target = ref === null ? null : entry.internals.admission.namedRef(ref);

  const ensured = useMemo(
    () => (ref !== null && ensureMode ? createSharedBridge(entry, ref) : null),
    // Identity follows the provider entry, ref machine, and encoded actor name.
    [entry, ensureMode, ref?.machine, target?.name],
  );

  const lookup = useMemo(
    () => (ref !== null && !ensureMode ? createSharedLookup(entry, ref) : null),
    [entry, ensureMode, ref?.machine, target?.name],
  );

  const raise = useRaiseInRender();

  useEffect(() => {
    if (ensured === null) return undefined;

    return ensured.attach(raise);
  }, [ensured, raise]);

  const subscribeLookup = useCallback(
    (listener: () => void) => {
      if (lookup === null) return () => undefined;

      const { evidence } = entry.internals;

      const stops = [
        lookup.subscribe(listener),
        onApplied(
          evidence.onPublished,
          overlays,
          lookup.compiled,
          lookup.actor,
          appliedIn(entry),
          listener,
        ),
      ];

      return () => {
        for (const stop of stops) stop();
      };
    },
    [entry, lookup, overlays],
  );

  // A payload above that carries the identity shows it: always on the server and while hydrating,
  // and on the client until that payload applies; otherwise the last publication decides.
  const readLookup = useCallback(() => {
    if (lookup === null) return null;

    return Option.isSome(clientView(overlays, lookup.compiled, lookup.actor, appliedIn(entry)))
      ? lookup.overlaid()
      : Option.getOrNull(lookup.getSnapshot());
  }, [entry, lookup, overlays]);

  const readServerLookup = useCallback(() => {
    if (lookup === null) return null;

    return Option.isSome(serverView(overlays, lookup.compiled, lookup.actor))
      ? lookup.overlaid()
      : null;
  }, [lookup, overlays]);

  const lookedUp = useSyncExternalStore(subscribeLookup, readLookup, readServerLookup);

  if (ensured !== null) return ensured.handle;

  return lookedUp;
}

/**
 * Creates a component-scoped local actor inside the nearest {@link FlowProvider}.
 *
 * **When to use**
 *
 * Use for UI-local state machines owned by one component instance, optionally with `Flow.input`
 * fields, updated via `setProps`.
 *
 * **Details**
 *
 * Pre-attach `getSnapshot()`, `setProps()`, `send()`, and `onEmit()` are buffered until the
 * component commits and the Runtime is open; multiple pre-attach `setProps()` calls collapse into
 * initial props with no extra props turn. Unmounting releases the component use cleanly.
 */
// RETURN_TYPE: conditional tuple overload preserves exact optional vs required options type.
export function useActor<D extends AnyDefinition>(
  machine: Machine<D>,
  ...rest: [keyof Parts<D>["Input"]] extends [never]
    ? [options?: UseActorOptions<D>]
    : [options: UseActorOptions<D>]
): LocalActor<D>;
export function useActor<D extends AnyDefinition>(
  machine: Machine<D>,
  options?: { readonly input?: Values; readonly props?: PropsPatchOf<D> },
) {
  const frame = useContext(FrameContext);

  if (frame !== null) return useFrameLocal(frame, machine, options?.input ?? {});

  const entry = useProviderEntry("useActor");
  const inputValue: Values = options?.input ?? {};
  const key = localInputKey(entry, machine, inputValue);
  const given = options?.props;

  const props =
    given === undefined ? Option.none<Values>() : Option.some(renderedProps(machine, given));

  const bridge = useMemo(
    () => createLocalBridge(entry, machine, inputValue, key, props),
    // Recreate local handle only when provider, machine identity, or canonical input changes; the
    // props of a later render reach it from its layout effect.
    [entry, machine, key],
  );

  useLayoutEffect(() => {
    Option.match(props, { onNone: () => undefined, onSome: bridge.rendered });
  });

  const raise = useRaiseInRender();

  useEffect(() => bridge.attach(raise), [bridge, raise]);

  return bridge.handle;
}
/* oxlint-enable lint-bomb/no-nullish-function-contracts */

/**
 * Subscribes a component to a derived slice of an actor's outside snapshot via
 * `useSyncExternalStore`, re-rendering only when the selected slice changes by Flow's deep equality.
 */
export function useView<D extends AnyDefinition, U>(
  actor: Actor<D>,
  select: (snapshot: Snapshot<D, "outside">) => U,
) {
  const frame = useContext(FrameContext);

  if (frame !== null) return useFrameView(actor, select);

  const entry = useProviderEntry("useView");
  assertOwnActor(entry, actor);
  const overlays = useContext(OverlayContext);
  const compiled = compiledOf(actor.machine);
  const named = namedActorOf(actor);

  type Cache = Option.Option<{
    readonly actor: Actor<D>;
    readonly lifecycle: ReturnType<typeof entryLifecycle>;
    readonly snap: Option.Option<Snapshot<D, "outside">>;
    readonly select: (snapshot: Snapshot<D, "outside">) => U;
    readonly value: U;
  }>;

  const cacheRef = useRef<Cache>(Option.none());
  const serverCacheRef = useRef<Cache>(Option.none());

  // The pre-attach view of the named identity, from its input: what an ensuring hook shows on the
  // server and while hydrating when no payload above carries it.
  const initial = useMemo(
    () =>
      project<D>(
        Option.some(
          initialSnapshot(
            compiled,
            Option.match(named, {
              onNone: () => ({}),
              onSome: (a) => inputOfName(compiled, a.name),
            }),
            {},
            "active",
          ),
        ),
      ),
    [compiled, Option.getOrUndefined(named)?.name],
  );

  const subscribe = useCallback(
    (listener: () => void) => {
      const { evidence } = entry.internals;

      const stops = [
        actor.subscribe(listener),
        ...Option.toArray(
          Option.map(named, (a) =>
            onApplied(evidence.onPublished, overlays, compiled, a, appliedIn(entry), listener),
          ),
        ),
      ];

      return () => {
        for (const stop of stops) stop();
      };
    },
    [actor, entry, overlays, compiled, Option.getOrUndefined(named)?.name],
  );

  // The slice `select` takes of `snapOption`, as `cached` holds it when nothing it read changed or
  // the new slice equals it: the same value for the same inputs, as React requires of a snapshot.
  const selectedFrom = (
    cached: Cache,
    snapOption: Option.Option<Snapshot<D, "outside">>,
    reportThrow: boolean,
  ) => {
    const lifecycle = entryLifecycle(entry);

    if (
      Option.isSome(cached) &&
      Object.is(actor, cached.value.actor) &&
      Object.is(lifecycle, cached.value.lifecycle) &&
      Object.is(snapOption, cached.value.snap) &&
      Object.is(select, cached.value.select)
    )
      return cached.value;

    const snapshot = Option.getOrElse(snapOption, () => emptyFallbackSnapshot(entry, actor));

    const next = reportThrow
      ? selectViewOnce(entry, actor, snapshot, select)
      : selectOnce(snapshot, select);

    const value =
      Option.isSome(cached) && slicesEqual(next, cached.value.value) ? cached.value.value : next;

    return { actor, lifecycle, snap: snapOption, select, value };
  };

  const getSelected = () => {
    const shown = project<D>(
      Option.flatMap(named, (a) => clientView(overlays, compiled, a, appliedIn(entry))),
    );

    const kept = selectedFrom(
      cacheRef.current,
      Option.isSome(shown) ? shown : actor.getSnapshot(),
      true,
    );

    cacheRef.current = Option.some(kept);

    return kept.value;
  };

  const getServerSelected = () => {
    const shown = project<D>(Option.flatMap(named, (a) => serverView(overlays, compiled, a)));

    const kept = selectedFrom(
      serverCacheRef.current,
      Option.isSome(shown) ? shown : initial,
      false,
    );

    serverCacheRef.current = Option.some(kept);

    return kept.value;
  };

  return useSyncExternalStore(subscribe, getSelected, getServerSelected);
}

/**
 * Hears an actor's emits in a component: each handler of the latest render, called after the
 * commit of the first render whose snapshot is at or after the emit's turn.
 *
 * **When to use**
 *
 * For a one-shot signal a machine gives its view: move focus, relay a change to the state that owns
 * a value, show a toast. A fragment's emits are heard under its instance name, and an `.each`
 * copy's handler hears its keys.
 *
 * **Details**
 *
 * Emits queue in turn order and flush in order; a render React discards delivers nothing, and a
 * server render delivers nothing. Listening is not a use: it keeps no actor alive.
 */
// RETURN_TYPE: a hook that only listens returns nothing.
export function useOnEmit<D extends AnyDefinition>(
  actor: Actor<D>,
  handlers: EmitHandlersOf<D>,
): void {
  // A frame emits nothing: a recorded run's emits were heard when it ran.
  if (useContext(FrameContext) !== null) return;

  const entry = useProviderEntry("useOnEmit");
  assertOwnActor(entry, actor);
  const seen = entry.internals.driver.publication.version();
  const named = namedEmits(handlers);
  const owed = useMemo(() => owedEmits(entry), [entry]);
  const [, ask] = useReducer((n: number) => n + 1, 0);

  useLayoutEffect(() => owed.clear, [owed, actor]);

  // Listens again only when the emits the handlers name change, not their record's identity.
  useLayoutEffect(() => owed.listen(actor, handlers, ask), [owed, actor, named]);

  useLayoutEffect(() => owed.flush(actor, seen, handlers));
}

export { useNow } from "./now.ts";

export { Hydrate } from "./hydrate.ts";

export type { HydrateProps } from "./hydrate.ts";

export { handle } from "./handle.ts";

export type { Rows, Spread, UserProps } from "./handle.ts";
