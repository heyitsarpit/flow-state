import { Data, Option, Predicate } from "effect";
import type { Values } from "../core/compiled.ts";
import type { ActorId } from "../core/world.ts";
import type { AnyDefinition, Machine } from "../definition.ts";
import { defect } from "../core/defect.ts";
import { compiledOf } from "../compiled-of.ts";
import { sameValue } from "../core/same.ts";
import { type Actor, bridgeOf, isHandle, type LocalActor, linkOf } from "./actor-handle.ts";
import type { Driver } from "./driver.ts";
import type { ActorRef } from "./refs.ts";
import type { Runtime } from "./runtime.ts";
import { afterTurn } from "./platform/later.ts";

/**
 * Where a send through `handle` came from: a prop or a library callback, its renderer, the prop or
 * callback name, the library's reason, the input kind, and whether the browser trusted the event.
 * Ids and kinds only: no DOM node and no field value.
 */
export type Origin = {
  readonly via: "prop" | "callback";
  readonly source: "react" | "dom";
  readonly name: string;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: only a library callback gives a reason
  readonly reason?: string;
  readonly input: "mouse" | "touch" | "pen" | "keyboard" | "virtual" | "programmatic";
  readonly trusted: boolean;
};

type Tagged = { readonly _tag: string };

/**
 * What one declared control sends: a fixed event, an event built from the gesture (`.from`), or
 * one of a library callback's listed events.
 */
export type Sends = Data.TaggedEnum<{
  Fixed: { event: Tagged };
  Built: { tag: string };
  Callback: { tags: ReadonlyArray<string> };
}>;

/**
 * Constructors and matchers for {@link Sends}.
 */
export const Sends = Data.taggedEnum<Sends>();

/**
 * One declared control: the actor it sends to, its renderer, its prop or callback name, its
 * element (none for a library callback) and what it sends.
 */
export type Connection = {
  readonly actor: readonly [machine: string, name: string];
  readonly source: "react" | "dom";
  readonly name: string;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's word: a library callback has no element
  readonly target: Element | null;
  readonly sends: Sends;
};

/**
 * One gesture's send through a declaration: its actor, its Connection when registered, the event
 * it built (null when its builder sent nothing) and its origin.
 */
export type Fired = {
  readonly actor: readonly [machine: string, name: string];
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's word: a send no registered Connection made
  readonly connection: Connection | null;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's word: a builder that returned null sent nothing
  readonly event: Tagged | null;
  readonly origin: Origin;
};

/**
 * A send's origin as a trace notes it: its actor, its event tag and where it came from.
 */
export type OriginNote = {
  readonly actor: readonly [machine: string, name: string];
  readonly event: string;
  readonly origin: Origin;
};

const originListeners = new WeakMap<Driver, Set<(note: OriginNote) => void>>();

/**
 * Hears each origin a live Runtime's sends through `handle` carry; returns the stop. The inspector
 * sinks listen, so a live trace says where each send came from.
 */
export const onOrigin = (driver: Driver, listener: (note: OriginNote) => void) => {
  const listeners = originListeners.get(driver) ?? new Set();

  originListeners.set(driver, listeners);
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
};

/**
 * What a UI reads actors from: a live Runtime's, whose sends run, or a recorded frame's, whose
 * sends are inert.
 */
export type Surface = {
  readonly ensure: <D extends AnyDefinition>(
    ref: ActorRef<D>,
  ) => { readonly actor: Actor<D>; readonly release: () => void };
};

/**
 * What a frame Surface gives the React hooks: actors reading the shown frame, the frame's time,
 * and a listener told at each publication.
 */
export type FrameView = {
  readonly shared: <D extends AnyDefinition>(ref: ActorRef<D>) => Actor<D>;
  readonly lookup: <D extends AnyDefinition>(ref: ActorRef<D>) => Option.Option<Actor<D>>;
  readonly local: <D extends AnyDefinition>(machine: Machine<D>, input: Values) => LocalActor<D>;
  readonly now: () => number;
  // Counts the frames shown: a new frame, not a republish of the same one, moves it.
  readonly shownCount: () => number;
  readonly subscribe: (listener: () => void) => () => void;
};

type HeldState = "Attached" | "ReleasePending";

/**
 * One Surface's bridge state: the registry (S1), its observers (S2), the held refs (S3), and how a
 * send is delivered. A frame Surface always registers and its sends are inert.
 */
export type SurfaceCore = {
  readonly kind: "live" | "frame";
  readonly presenting: boolean;
  readonly surface: Surface;
  readonly frame: Option.Option<FrameView>;
  readonly runtime: () => Option.Option<Runtime>;
  // Whether a Fired record may be told now: a player's gesture window (S7) closes it while a frame
  // is applied.
  readonly firing: () => boolean;
  readonly send: (actor: Actor, event: Tagged) => void;
  // A live Runtime's trace of origins: whether one listens, and the note; a frame Surface has none.
  readonly trace: Option.Option<{
    readonly listening: () => boolean;
    readonly note: (note: OriginNote) => void;
  }>;
};

type CoreState = {
  observed: boolean;
  readonly listeners: Set<(record: Connection | Fired) => void>;
  readonly registry: Map<Element | string, Map<string, Connection>>;
  readonly held: WeakMap<Element, Map<string, HeldState>>;
  readonly pending: Array<readonly [Element, string]>;
  // How many mounted components hold each callback's Connection (`handle.useCallback`).
  readonly holds: Map<string, number>;
  flushing: boolean;
  released: boolean;
};

const states = new WeakMap<SurfaceCore, CoreState>();
const cores = new WeakMap<WeakKey, SurfaceCore>();
const liveCores = new WeakMap<Driver, SurfaceCore>();

const stateOf = (core: SurfaceCore) => {
  const known = states.get(core);

  if (known !== undefined) return known;

  const made: CoreState = {
    observed: core.kind === "frame",
    listeners: new Set(),
    registry: new Map(),
    held: new WeakMap(),
    pending: [],
    holds: new Map(),
    flushing: false,
    released: false,
  };

  states.set(core, made);

  return made;
};

/**
 * Records `core` as the one behind a Surface or an actor handle a frame Surface made.
 */
export const registerCore = (key: WeakKey, core: SurfaceCore) => {
  cores.set(key, core);
};

/**
 * The bridge state behind a Surface.
 */
export const coreOf = (surface: Surface) =>
  cores.get(surface) ?? defect("a Surface this Flow did not make");

const liveRuntimes = new WeakMap<Driver, LiveRuntime>();

/**
 * What a live Surface needs of its Runtime: its `ensureActor`, and the Runtime itself for a
 * provider.
 */
export type LiveRuntime = {
  readonly runtime: Runtime;
  readonly ensureActor: <D extends AnyDefinition>(ref: ActorRef<D>) => Actor<D>;
};

/**
 * The live Surface of a Runtime's driver: made once, beside the Runtime.
 */
export const liveCoreOf = (driver: Driver) => {
  const known = liveCores.get(driver);

  if (known !== undefined) return known;

  const runtimeOf = () =>
    liveRuntimes.get(driver) ?? defect("a live Surface whose Runtime surfaceOf never named");

  const surface: Surface = {
    ensure: (ref) => ({
      actor: runtimeOf().ensureActor(ref),
      release: () => undefined,
    }),
  };

  const core: SurfaceCore = {
    kind: "live",
    presenting: false,
    surface,
    frame: Option.none(),
    runtime: () => Option.map(Option.fromUndefinedOr(liveRuntimes.get(driver)), (r) => r.runtime),
    firing: () => true,
    send: (actor, event) => actor.send(event),
    trace: Option.some({
      listening: () => (originListeners.get(driver)?.size ?? 0) > 0,
      note: (note) => {
        for (const listener of originListeners.get(driver) ?? []) listener(note);
      },
    }),
  };

  liveCores.set(driver, core);
  registerCore(surface, core);

  return core;
};

/**
 * Names the Runtime behind a driver's live Surface.
 */
export const nameLiveRuntime = (driver: Driver, live: LiveRuntime) => {
  liveRuntimes.set(driver, live);

  return liveCoreOf(driver);
};

/**
 * The Surface an actor handle reads from: a frame Surface's own handle, or a live Runtime's
 * handle or React bridge; none for a handle no Surface knows.
 */
export const coreOfActor = (actor: Actor) => {
  const frame = cores.get(actor);

  if (frame !== undefined) return Option.some(frame);

  const driver = Option.match(bridgeOf(actor), {
    onSome: (b) => Option.some(b.runtime),
    onNone: () => (isHandle(actor) ? Option.some(linkOf(actor).runtime) : Option.none()),
  });

  return Option.map(driver, liveCoreOf);
};

const tell = (state: CoreState, record: Connection | Fired) => {
  for (const listener of state.listeners) listener(record);
};

const register = (core: SurfaceCore, key: Element | string, connection: Connection) => {
  const state = stateOf(core);

  if (!state.observed || state.released) return;

  const byName = state.registry.get(key) ?? new Map<string, Connection>();
  const known = byName.get(connection.name);

  state.registry.set(key, byName);
  byName.set(connection.name, connection);

  if (known === undefined) tell(state, connection);
};

const update = (core: SurfaceCore, key: Element | string, connection: Connection) => {
  const byName = stateOf(core).registry.get(key);

  const known = byName?.get(connection.name);

  if (known !== undefined && !sameValue(known.sends, connection.sends))
    byName?.set(connection.name, connection);
};

const drop = (core: SurfaceCore, el: Element, name: string) => {
  const state = stateOf(core);
  const byName = state.registry.get(el);

  byName?.delete(name);

  if (byName?.size === 0) state.registry.delete(el);
};

// Each pending release whose ref did not attach again by the microtask leaves (HeldRefTable).
const flush = (core: SurfaceCore) => {
  const state = stateOf(core);
  state.flushing = false;
  const due = state.pending.splice(0);

  for (const [el, name] of due) {
    const held = state.held.get(el);

    if (held?.get(name) !== "ReleasePending") continue;
    held.delete(name);
    drop(core, el, name);
  }
};

/**
 * A ref attached `el` for these Connections (HeldRefTable): absent ones become Attached and
 * register when the Surface is observed; pending ones return to Attached and update in place.
 */
export const attach = (core: SurfaceCore, el: Element, connections: ReadonlyArray<Connection>) => {
  const state = stateOf(core);
  const held = state.held.get(el) ?? new Map<string, HeldState>();

  state.held.set(el, held);

  for (const connection of connections) {
    const before = held.get(connection.name);
    held.set(connection.name, "Attached");

    if (before === undefined) register(core, el, connection);
    else update(core, el, connection);
  }
};

/**
 * A ref let go of `el` for these names: each becomes ReleasePending and leaves a microtask later
 * unless it attaches again first.
 */
export const detach = (core: SurfaceCore, el: Element, names: ReadonlyArray<string>) => {
  const state = stateOf(core);
  const held = state.held.get(el);

  if (held === undefined) return;

  for (const name of names) {
    if (held.get(name) !== "Attached") continue;
    held.set(name, "ReleasePending");
    state.pending.push([el, name]);
  }

  if (state.flushing) return;
  state.flushing = true;
  afterTurn(() => flush(core));
};

/**
 * A library callback's Connection, keyed by its actor, name and listed events: registered once, and
 * updated in place by the same callback made again in a later render.
 */
const callbackKey = (connection: Connection) => {
  const tags = Sends.$is("Callback")(connection.sends) ? connection.sends.tags : [];

  return [...connection.actor, connection.name, ...tags].join("\u0000");
};

export const declareCallback = (core: SurfaceCore, connection: Connection) => {
  const key = callbackKey(connection);
  const state = stateOf(core);

  if (state.registry.get(key)?.has(connection.name) === true) update(core, key, connection);
  else register(core, key, connection);

  return Option.fromUndefinedOr(state.registry.get(key)?.get(connection.name));
};

/**
 * The Connection registered for `el` and `name`, if any.
 */
// oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- a gesture's currentTarget may be null
export const connectionAt = (core: SurfaceCore, el: Element | null, name: string) =>
  el === null
    ? Option.none<Connection>()
    : Option.fromUndefinedOr(stateOf(core).registry.get(el)?.get(name));

/**
 * Tells observers of a gesture's send, when the Surface is observed and its gesture window open.
 */
export const fire = (core: SurfaceCore, fired: Fired) => {
  const state = stateOf(core);

  if (!state.observed || state.released || !core.firing()) return;
  tell(state, fired);
};

/**
 * Whether a live Runtime's trace listens for origins now.
 */
export const noting = (core: SurfaceCore) => Option.exists(core.trace, (t) => t.listening());

/**
 * Whether anyone would hear a Fired record from `core` now.
 */
export const heard = (core: SurfaceCore) => {
  const state = stateOf(core);

  return state.observed && !state.released && state.listeners.size > 0;
};

/**
 * Drops every library callback's Connection no component holds: a frame Surface does this as it
 * applies a frame, and the callbacks the new render makes register again, so a callback whose
 * component left is gone.
 */
export const dropCallbacks = (core: SurfaceCore) => {
  const { registry, holds } = stateOf(core);

  for (const key of registry.keys())
    if (Predicate.isString(key) && (holds.get(key) ?? 0) === 0) registry.delete(key);
};

/**
 * Holds a library callback's Connection for a component's lifetime (`handle.useCallback`):
 * registered now, kept through frame changes, and gone at the last holder's release.
 */
export const holdCallback = (core: SurfaceCore, connection: Connection) => {
  const key = callbackKey(connection);
  const state = stateOf(core);

  state.holds.set(key, (state.holds.get(key) ?? 0) + 1);
  declareCallback(core, connection);

  return () => {
    const left = (state.holds.get(key) ?? 1) - 1;

    if (left > 0) {
      state.holds.set(key, left);

      return;
    }

    state.holds.delete(key);
    state.registry.delete(key);
  };
};

/**
 * The Connection registered for a library callback now, if any.
 */
export const callbackAt = (core: SurfaceCore, connection: Connection) =>
  Option.fromUndefinedOr(stateOf(core).registry.get(callbackKey(connection))?.get(connection.name));

/**
 * Ends a Surface's registry: every entry leaves and nothing registers or fires again.
 */
export const releaseCore = (core: SurfaceCore) => {
  const state = stateOf(core);
  state.released = true;
  state.registry.clear();
  state.listeners.clear();
};

/**
 * What a presentation reads from a Surface while it is observed: its live Connections, and each
 * new Connection and Fired record as it happens.
 */
export type Observed = {
  readonly connections: () => ReadonlyArray<Connection>;
  readonly subscribe: (listener: (record: Connection | Fired) => void) => () => void;
};

/**
 * Observes a Surface from now on: a live Surface registers the Connections of refs that attach
 * after this call (refs that already ran are not replayed); a frame Surface always registers.
 */
// RETURN_TYPE: the Observed contract the testing route exports.
export const observeCore = (core: SurfaceCore): Observed => {
  const state = stateOf(core);
  state.observed = !state.released;

  return {
    connections: () => [...state.registry.values()].flatMap((byName) => [...byName.values()]),
    subscribe: (listener) => {
      state.listeners.add(listener);

      return () => {
        state.listeners.delete(listener);
      };
    },
  };
};

const frameIds = new WeakMap<WeakKey, ActorId>();

/**
 * Records the identity a frame Surface's handle names.
 */
export const registerFrameActor = (actor: Actor, core: SurfaceCore, id: ActorId) => {
  cores.set(actor, core);
  frameIds.set(actor, id);
};

/**
 * The identity an actor handle names, as a Connection carries it: a frame handle's, a shared
 * bridge's ref, an attached local bridge's, or a Runtime handle's.
 */
export const actorOfHandle = (actor: Actor) => {
  const id = Option.orElse(Option.fromUndefinedOr(frameIds.get(actor)), () =>
    Option.match(bridgeOf(actor), {
      onSome: (b) => Option.orElse(b.named, b.identity),
      onNone: () => (isHandle(actor) ? Option.some(linkOf(actor).actor) : Option.none()),
    }),
  );

  return Option.match(id, {
    onNone: () => [compiledOf(actor.machine).id, ""] as const,
    onSome: (a) => [a.machine, a.name] as const,
  });
};
