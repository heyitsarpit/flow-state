import { Cause, Data, Duration, Effect, Exit, Option } from "effect";
import { RuntimeDefaults } from "../../core/defaults.ts";
import { admit, Verdict } from "../../core/life.ts";
import { Input } from "../../core/step.ts";
import type { App, FlowError, Runtime, RuntimeSetup } from "../../index.ts";
import { configOf, internalsOf } from "../runtime.ts";

// FLOW_STATE_ALLOW_UNKNOWN: React ErrorBoundary catches whatever error or defect ready() threw.
export type ReadyFailure = { readonly thrown: unknown };

type BootPhase = Data.TaggedEnum<{
  Idle: {};
  Starting: {};
  Ready: {};
  Errored: { failure: ReadyFailure };
}>;

const BootPhase = Data.taggedEnum<BootPhase>();

type EntryState = {
  readonly boot: BootPhase;
  readonly closeWatched: boolean;
};

type PoolSlot = {
  readonly active: Option.Option<ProviderEntry>;
  readonly pendingClose: Option.Option<Promise<void>>;
};

export type ProviderEntry = {
  readonly mode: "setup" | "runtime";
  readonly key: string;
  readonly token: WeakKey;
  readonly ready: () => Effect.Effect<void, FlowError>;
  readonly internals: ReturnType<typeof internalsOf>;
  readonly freeGraceMs: number;
  readonly listeners: Set<() => void>;
  readonly notifyReady: () => void;
  readonly subscribeReady: (listener: () => void) => () => void;
};

const makeBootStore = () => {
  const entries = new WeakMap<ProviderEntry, EntryState>();

  const get = (entry: ProviderEntry) => {
    const existing = entries.get(entry);

    if (existing !== undefined) return existing;

    const created: EntryState = { boot: BootPhase.Idle(), closeWatched: false };
    entries.set(entry, created);

    return created;
  };

  return {
    init: (entry: ProviderEntry) => void get(entry),
    bootOf: (entry: ProviderEntry) => get(entry).boot,
    startBoot: (entry: ProviderEntry) => {
      const current = get(entry);

      if (!BootPhase.$is("Idle")(current.boot)) return false;

      entries.set(entry, { ...current, boot: BootPhase.Starting() });

      return true;
    },
    markReady: (entry: ProviderEntry) =>
      entries.set(entry, { ...get(entry), boot: BootPhase.Ready() }),
    markErrored: (entry: ProviderEntry, failure: ReadyFailure) =>
      entries.set(entry, { ...get(entry), boot: BootPhase.Errored({ failure }) }),
    claimWatchClose: (entry: ProviderEntry) => {
      const current = get(entry);

      if (current.closeWatched) return false;

      entries.set(entry, { ...current, closeWatched: true });

      return true;
    },
  };
};

const bootStore = makeBootStore();

const isAcquirable = (entry: ProviderEntry) =>
  !BootPhase.$is("Errored")(bootStore.bootOf(entry)) &&
  Verdict.$is("Run")(admit(entry.internals.driver.world().life, Input.ProviderAcquire()));

const makePoolRegistry = () => {
  const slots = new Map<string, PoolSlot>();
  const factories = new WeakMap<ProviderEntry, () => ProviderEntry>();

  const slotOf = (key: string) =>
    slots.get(key) ?? {
      active: Option.none<ProviderEntry>(),
      pendingClose: Option.none<Promise<void>>(),
    };

  const setSlot = (key: string, next: PoolSlot) => {
    if (Option.isNone(next.active) && Option.isNone(next.pendingClose)) slots.delete(key);
    else slots.set(key, next);
  };

  const rememberFactory = (entry: ProviderEntry, build: () => ProviderEntry) => {
    factories.set(entry, build);

    return entry;
  };

  const liveCandidate = (candidate: ProviderEntry) => {
    if (isAcquirable(candidate)) return candidate;

    const rebuild = factories.get(candidate);

    return rebuild === undefined ? candidate : rememberFactory(rebuild(), rebuild);
  };

  return {
    peekActive: (key: string) => slots.get(key)?.active ?? Option.none<ProviderEntry>(),
    rememberFactory,
    acquireOrRegister: (candidate: ProviderEntry) => {
      const current = slotOf(candidate.key);
      const existing = Option.filter(current.active, isAcquirable);
      const entry = Option.getOrElse(existing, () => liveCandidate(candidate));

      const waitBeforeBoot = Option.isSome(existing)
        ? Option.none<Promise<void>>()
        : current.pendingClose;

      const shouldWatchClose = !Option.exists(current.active, (active) => active === entry);

      if (shouldWatchClose) setSlot(candidate.key, { ...current, active: Option.some(entry) });

      return { entry, waitBeforeBoot, shouldWatchClose };
    },
    clearActiveIfSame: (entry: ProviderEntry) => {
      const current = slotOf(entry.key);

      if (Option.exists(current.active, (active) => active === entry))
        setSlot(entry.key, { ...current, active: Option.none() });
    },
    trackClose: (
      entry: ProviderEntry,
      makePromise: (priorClose: Option.Option<Promise<void>>) => Promise<void>,
    ) => {
      const current = slotOf(entry.key);
      const chained = makePromise(current.pendingClose);

      const finalized = chained.finally(() => {
        const latest = slotOf(entry.key);

        if (Option.exists(latest.pendingClose, (pending) => pending === finalized))
          setSlot(entry.key, { ...latest, pendingClose: Option.none() });
      });

      setSlot(entry.key, { ...current, pendingClose: Option.some(finalized) });
    },
  };
};

const pool = makePoolRegistry();
const externalEntries = new WeakMap<WeakKey, ProviderEntry>();
const freeGraceMs = Duration.toMillis(RuntimeDefaults.freeGrace);

const makeEntry = (
  mode: "setup" | "runtime",
  key: string,
  token: WeakKey,
  ready: () => Effect.Effect<void, FlowError>,
  internals: ReturnType<typeof internalsOf>,
) => {
  const listeners = new Set<() => void>();

  const entry: ProviderEntry = {
    mode,
    key,
    token,
    ready,
    internals,
    freeGraceMs,
    listeners,
    notifyReady: () => {
      for (const listener of Array.from(listeners)) listener();
    },
    subscribeReady: (listener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
  };

  bootStore.init(entry);

  return entry;
};

/**
 * Whether the entry's Runtime has completed boot and is open for actor work.
 */
export const isEntryOpen = (entry: ProviderEntry) =>
  Verdict.$is("Run")(admit(entry.internals.driver.world().life, Input.Run()));

/**
 * Current ready failure of `entry`, if any.
 */
export const readyFailureOf = (entry: ProviderEntry) => {
  const boot = bootStore.bootOf(entry);

  return BootPhase.$is("Errored")(boot) ? Option.some(boot.failure) : Option.none<ReadyFailure>();
};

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
  const existing = pool.peekActive(key);

  if (Option.isSome(existing) && isAcquirable(existing.value)) return existing.value;

  const build = () => {
    const constructed = setup.construct();

    return makeEntry("setup", key, constructed, constructed.ready, internalsOf(constructed));
  };

  return pool.rememberFactory(build(), build);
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

const watchEntryClose = (entry: ProviderEntry) => {
  if (!bootStore.claimWatchClose(entry)) return;

  pool.trackClose(entry, (previousClose) => {
    // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- React provider pool awaits Runtime close once to release scope lock and report unreported close failures
    const ownClose = Effect.runPromiseExit(
      entry.internals.joinClose(() => BootPhase.$is("Ready")(bootStore.bootOf(entry))),
    ).then((exit) => {
      pool.clearActiveIfSame(entry);

      if (Exit.isFailure(exit)) entry.internals.report(exit.cause);
    });

    return Option.match(previousClose, {
      onNone: () => ownClose,
      onSome: (prev) => prev.then(() => ownClose),
    });
  });
};

const runSetupBoot = (entry: ProviderEntry) => {
  if (!Verdict.$is("Run")(admit(entry.internals.driver.world().life, Input.ProviderAcquire())))
    return;

  // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- React provider lifecycle boundary forks Runtime.ready() on commit outside Effect
  const fiber = Effect.runFork(entry.ready());

  fiber.addObserver((exit) => {
    if (Exit.isSuccess(exit)) {
      bootStore.markReady(entry);
      entry.notifyReady();

      return;
    }

    pool.clearActiveIfSame(entry);
    bootStore.markErrored(entry, { thrown: Cause.squash(exit.cause) });
    // Close services/ScopeLock asynchronously without blocking React's ErrorBoundary render;
    // watchEntryClose keeps the slot's pendingClose held until close finishes.
    // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- React provider lifecycle boundary closes acquired services/IDB after ready() failure
    void Effect.runPromiseExit(entry.internals.dispose());
    entry.notifyReady();
  });
};

const startSetupBoot = (entry: ProviderEntry, waitBeforeBoot: Option.Option<Promise<void>>) => {
  if (!bootStore.startBoot(entry)) return;

  Option.match(waitBeforeBoot, {
    onNone: () => runSetupBoot(entry),
    onSome: (priorClose) => void priorClose.then(() => runSetupBoot(entry)),
  });
};

/**
 * Commits a setup provider entry in `useLayoutEffect`: registers it in the pool if no concurrent
 * entry won first, acquires one provider use, waits on any closing prior entry for the same
 * `(app.id, scope)`, and starts `ready()` once.
 */
export const commitSetupEntry = (candidate: ProviderEntry) => {
  const { entry, waitBeforeBoot, shouldWatchClose } = pool.acquireOrRegister(candidate);

  if (shouldWatchClose) watchEntryClose(entry);

  entry.internals.driver.input(Input.ProviderAcquire());
  startSetupBoot(entry, waitBeforeBoot);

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
 * Subscribes a React owner to an external Runtime's boot completion until it opens or unsubscribes.
 */
export const watchExternalBoot = (entry: ProviderEntry, listener: () => void) => {
  if (isEntryOpen(entry)) return () => undefined;

  const wake = () => {
    entry.notifyReady();
    listener();
  };

  const stop = entry.internals.onBooted(wake);

  if (isEntryOpen(entry)) {
    stop();
    wake();

    return () => undefined;
  }

  return stop;
};
