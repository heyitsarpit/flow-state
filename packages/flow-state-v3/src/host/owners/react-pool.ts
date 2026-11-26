import { Cause, Duration, Effect, Exit, Option } from "effect";
import { RuntimeDefaults } from "../../core/defaults.ts";
import { admit, Verdict } from "../../core/life.ts";
import { Input } from "../../core/step.ts";
import type { App, FlowError, Runtime, RuntimeSetup } from "../../index.ts";
import { configOf, internalsOf } from "../runtime.ts";

// FLOW_STATE_ALLOW_UNKNOWN: React ErrorBoundary catches whatever error or defect ready() threw.
export type ReadyFailure = { readonly thrown: unknown };

type BootState = { bootStarted: boolean; failure: Option.Option<ReadyFailure> };

export type ProviderEntry = {
  readonly mode: "setup" | "runtime";
  readonly key: string;
  readonly token: WeakKey;
  readonly ready: () => Effect.Effect<void, FlowError>;
  readonly internals: ReturnType<typeof internalsOf>;
  readonly freeGraceMs: number;
  readonly listeners: Set<() => void>;
  readonly bootListeners: Set<() => void>;
  readonly notifyReady: () => void;
  readonly subscribeBoot: (listener: () => void) => () => void;
  readonly subscribeReady: (listener: () => void) => () => void;
};

const bootStates = new WeakMap<ProviderEntry, BootState>();

const stateOf = (entry: ProviderEntry) => {
  const existing = bootStates.get(entry);

  if (existing !== undefined) return existing;

  const created: BootState = { bootStarted: false, failure: Option.none() };
  bootStates.set(entry, created);

  return created;
};

const makeRegistry = () => {
  const entries = new Map<string, ProviderEntry>();

  return {
    get: (key: string) => entries.get(key),
    put: (key: string, entry: ProviderEntry) => void entries.set(key, entry),
    dropIfSame: (key: string, entry: ProviderEntry) => {
      if (entries.get(key) === entry) entries.delete(key);
    },
  };
};

const pool = makeRegistry();
const externalEntries = new WeakMap<WeakKey, ProviderEntry>();
const handledBootFailures = new WeakSet<ProviderEntry>();
const freeGraceMs = Duration.toMillis(RuntimeDefaults.freeGrace);

const makeEntry = (
  mode: "setup" | "runtime",
  key: string,
  token: WeakKey,
  ready: () => Effect.Effect<void, FlowError>,
  internals: ReturnType<typeof internalsOf>,
) => {
  const listeners = new Set<() => void>();
  const bootListeners = new Set<() => void>();

  const entry: ProviderEntry = {
    mode,
    key,
    token,
    ready,
    internals,
    freeGraceMs,
    listeners,
    bootListeners,
    notifyReady: () => {
      for (const listener of Array.from(listeners)) listener();

      for (const listener of Array.from(bootListeners)) listener();
    },
    subscribeBoot: (listener) => {
      bootListeners.add(listener);

      return () => {
        bootListeners.delete(listener);
      };
    },
    subscribeReady: (listener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
  };

  stateOf(entry);

  return entry;
};

const isAcquirable = (entry: ProviderEntry) =>
  Verdict.$is("Run")(admit(entry.internals.driver.world().life, Input.ProviderAcquire()));

/**
 * Whether the entry's Runtime has completed boot and is open for actor work.
 */
export const isEntryOpen = (entry: ProviderEntry) =>
  Verdict.$is("Run")(admit(entry.internals.driver.world().life, Input.Run()));

/**
 * Current ready failure of `entry`, if any.
 */
export const readyFailureOf = (entry: ProviderEntry) => stateOf(entry).failure;

/**
 * Pool key of a RuntimeSetup (`app.id` + `scope`).
 */
export const setupKey = <R, A extends App>(setup: RuntimeSetup<R, A>) => {
  const cfg = configOf(setup);

  return `${cfg.app.id}\0${cfg.scope ?? ""}`;
};

/**
 * Resolves the provider entry during render without side effects: reuses an acquirable pooled
 * Runtime for `(app.id, scope)`, otherwise constructs a candidate without acquiring or starting it.
 */
export const peekSetupEntry = <R, A extends App>(setup: RuntimeSetup<R, A>) => {
  const key = setupKey(setup);
  const existing = pool.get(key);

  if (existing !== undefined && isAcquirable(existing)) return existing;

  const constructed = setup.construct();

  return makeEntry("setup", key, constructed, constructed.ready, internalsOf(constructed));
};

/**
 * Wraps an external Runtime for `<FlowProvider runtime={...}>`, memoized per Runtime instance.
 */
export const entryForRuntime = <R, A extends App>(runtime: Runtime<R, A>) => {
  const cached = externalEntries.get(runtime);

  if (cached !== undefined) return cached;

  const created = makeEntry("runtime", "", runtime, runtime.ready, internalsOf(runtime));
  externalEntries.set(runtime, created);

  return created;
};

const startSetupBoot = (entry: ProviderEntry) => {
  const state = stateOf(entry);

  if (state.bootStarted) return;

  state.bootStarted = true;
  // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- React provider lifecycle boundary forks Runtime.ready() on commit outside Effect
  const fiber = Effect.runFork(entry.ready());

  fiber.addObserver((exit) => {
    if (Exit.isSuccess(exit)) {
      entry.notifyReady();

      return;
    }

    pool.dropIfSame(entry.key, entry);
    handledBootFailures.add(entry);
    state.failure = Option.some({ thrown: Cause.squash(exit.cause) });
    // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- React provider lifecycle boundary closes acquired services/IDB after ready() failure
    void Effect.runPromiseExit(entry.internals.dispose()).then((disposeExit) => {
      if (Exit.isFailure(disposeExit)) entry.internals.report(disposeExit.cause);

      entry.notifyReady();
    });
  });
};

/**
 * Commits a setup provider entry in `useLayoutEffect`: registers it in the pool if no concurrent
 * entry won first, acquires one provider use, and starts `ready()` once.
 */
export const commitSetupEntry = (candidate: ProviderEntry) => {
  const existing = pool.get(candidate.key);
  const entry = existing !== undefined && isAcquirable(existing) ? existing : candidate;

  if (pool.get(entry.key) !== entry) {
    pool.put(entry.key, entry);
    // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- React provider pool awaits Runtime close to evict and report ProviderGrace disposal failures
    void Effect.runPromiseExit(entry.internals.joinClose()).then((exit) => {
      pool.dropIfSame(entry.key, entry);

      if (Exit.isFailure(exit) && !handledBootFailures.has(entry))
        entry.internals.report(exit.cause);
    });
  }

  entry.internals.driver.input(Input.ProviderAcquire());
  startSetupBoot(entry);

  return entry;
};

/**
 * Releases one provider use on unmount for a managed setup entry; external `runtime` entries are
 * never released or disposed.
 */
export const releaseProviderEntry = (entry: ProviderEntry) => {
  if (entry.mode === "runtime") return;

  entry.internals.driver.input(Input.ProviderRelease({ graceMs: entry.freeGraceMs }));
};

/**
 * Watches an external `runtime=` provider until it becomes Open so mounted actors can attach.
 */
export const watchExternalBoot = (entry: ProviderEntry, listener: () => void) => {
  if (isEntryOpen(entry)) return () => undefined;

  const stopNotify = entry.subscribeBoot(listener);
  const stopBooted = entry.internals.onBooted(entry.notifyReady);

  return () => {
    stopNotify();
    stopBooted();
  };
};
