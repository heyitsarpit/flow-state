import { Option, Result } from "effect";
import { compiledOf } from "../compiled-of.ts";
import type { EvidenceOf } from "../core/evidence.ts";
import type { ActorId } from "../core/world.ts";
import type { AnyDefinition } from "../definition.ts";
import { type Actor, bridgeOf, isHandle, linkOf } from "./actor-handle.ts";
import type { Driver } from "./driver.ts";
import type { ProviderEntry } from "./owners/react-pool.ts";

/**
 * Instrumentation hooks registered by a Story's mounted React session onto its tab's `Driver`
 * so live commits, `useOnEmit` deliveries, `useNow` reads, and `useView` selector throws are
 * recorded into the Story trace without altering runtime behavior when no observer is attached.
 */
export type RenderObserver = {
  readonly ensureCommit: () => number;
  readonly endCommit: () => void;
  readonly recordNowRead: (slot: WeakKey, ms: number) => void;
  readonly handlerOrdinal: (slot: WeakKey) => number;
  readonly turnForEmit: (actor: ActorId, address: string, name: string) => number;
  readonly heard: (
    actor: ActorId,
    address: string,
    name: string,
    payload: EvidenceOf<"Emitted">["payload"],
    handler: number,
    turn: number,
    commit: number,
  ) => void;
  readonly selectorThrow: (
    actor: ActorId,
    select: WeakKey,
    snapshot: WeakKey,
    cached: boolean,
  ) => void;
};

const observers = new WeakMap<Driver, RenderObserver>();

const emitSources = new WeakMap<Driver, () => Option.Option<EvidenceOf<"Emitted">>>();

// Each selector's failure beside the snapshot object it read, collected with it.
// FLOW_STATE_ALLOW_UNKNOWN: a selector throws whatever it throws.
const selectorFailures = new WeakMap<WeakKey, Map<WeakKey, unknown>>();

/**
 * Attaches `observer` to `driver` for the lifetime of one React mount session; returns a detach
 * callback that restores the previous uninstrumented state.
 */
export const attachRenderObserver = (driver: Driver, observer: RenderObserver) => {
  observers.set(driver, observer);

  return () => {
    if (observers.get(driver) === observer) observers.delete(driver);
  };
};

/**
 * Returns the active {@link RenderObserver} attached to `driver`, or `undefined` outside a Story
 * render session.
 */
export const renderObserverOf = (driver: Driver) => observers.get(driver);

/**
 * Associates `driver` with its Runtime's active-emit reader so `useOnEmit` recorders capture the
 * exact `Emitted` record (including fragment `.each` slot address) during synchronous delivery.
 */
export const registerEmitSource = (
  driver: Driver,
  source: () => Option.Option<EvidenceOf<"Emitted">>,
) => {
  emitSources.set(driver, source);
};

/**
 * Returns the `Emitted` evidence record currently being delivered for `driver`, if any.
 */
export const deliveringEmitOf = (driver: Driver) => {
  const source = emitSources.get(driver);

  return source === undefined ? Option.none<EvidenceOf<"Emitted">>() : source();
};

/**
 * Resolves the active or named {@link ActorId} represented by a React handle or bridge.
 */
export const actorIdForHandle = <D extends AnyDefinition>(actor: Actor<D>) => {
  const machine = compiledOf(actor.machine).id;
  const bridged = bridgeOf(actor);

  if (Option.isSome(bridged)) {
    const id = Option.orElse(bridged.value.identity(), () => bridged.value.named);

    if (Option.isSome(id)) return id.value;
  }

  if (isHandle(actor)) return linkOf(actor).actor;

  return { machine, name: "" };
};

/**
 * Runs `select` over `snapshot`, or rethrows the error it threw over that same snapshot object
 * before, unrun: a failure is cached beside the snapshot, keyed by the selector, so a
 * boundary reset over unchanged data rethrows it and a new snapshot retries.
 *
 * **Gotchas**
 *
 * - An inline selector is a new key each render, so after a reset it runs again.
 */
export const selectOnce = <S extends WeakKey, U>(snapshot: S, select: (snapshot: S) => U) => {
  const failures = selectorFailures.get(snapshot);

  if (failures !== undefined && failures.has(select))
    // oxlint-disable-next-line lint-bomb/no-throw-in-core -- React ErrorBoundary requires the selector's own error thrown during render
    throw failures.get(select);

  const ran = Result.try({ try: () => select(snapshot), catch: (cause) => cause });

  if (Result.isSuccess(ran)) return ran.success;

  // FLOW_STATE_ALLOW_UNKNOWN: a selector throws whatever it throws.
  const kept = failures ?? new Map<WeakKey, unknown>();

  kept.set(select, ran.failure);
  selectorFailures.set(snapshot, kept);

  // oxlint-disable-next-line lint-bomb/no-throw-in-core -- React ErrorBoundary requires the selector's own error thrown during render
  throw ran.failure;
};

/**
 * Evaluates a `useView` selector with failure caching beside `snapshot` and notifies an active
 * Story render observer of uncached and cached selector throws.
 */
export const selectViewOnce = <D extends AnyDefinition, S extends WeakKey, U>(
  entry: ProviderEntry,
  actor: Actor<D>,
  snapshot: S,
  select: (snapshot: S) => U,
) => {
  const observer = renderObserverOf(entry.internals.driver);
  const failures = selectorFailures.get(snapshot);

  if (failures !== undefined && failures.has(select)) {
    observer?.selectorThrow(actorIdForHandle(actor), select, snapshot, true);
    // oxlint-disable-next-line lint-bomb/no-throw-in-core -- React ErrorBoundary requires the selector's own error thrown during render
    throw failures.get(select);
  }

  const ran = Result.try({ try: () => select(snapshot), catch: (cause) => cause });

  if (Result.isSuccess(ran)) return ran.success;

  observer?.selectorThrow(actorIdForHandle(actor), select, snapshot, false);

  // FLOW_STATE_ALLOW_UNKNOWN: a selector throws whatever it throws.
  const kept = failures ?? new Map<WeakKey, unknown>();

  kept.set(select, ran.failure);
  selectorFailures.set(snapshot, kept);

  // oxlint-disable-next-line lint-bomb/no-throw-in-core -- React ErrorBoundary requires the selector's own error thrown during render
  throw ran.failure;
};
