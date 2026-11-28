import { Cause, Context, Deferred, Duration, Effect, Exit, Layer, Option, Ref } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vite-plus/test";
import { RuntimeDefaults } from "../../core/defaults.ts";
import { app, definition, Flow, machine, runtimeSetup, transaction } from "../../index.ts";
import { Host, type Ownership, ScopeLock } from "../host.ts";
import { buildRuntime, internalsOf } from "../runtime.ts";
import { Store } from "../store.ts";
import { tabClock } from "../testing/clock.ts";
import {
  commitSetupEntry,
  isEntryOpen,
  peekSetupEntry,
  type ProviderEntry,
  readyFailureOf,
  releaseProviderEntry,
} from "./react-pool.ts";

describe("react-pool ProviderGrace cleanup and ReleaseOverdue reporting (React O1)", () => {
  it("React O1: ProviderGrace expiring past disposalBound delivers ReleaseOverdue through host.report", async () => {
    class SlowSvc extends Context.Service<SlowSvc, { readonly ok: boolean }>()("pool/SlowSvc") {}

    const op = transaction({
      id: "Pool/Slow",
      input: {},
      key: [],
      concurrency: "reject",
      services: [SlowSvc],
      commit: () => SlowSvc.use(() => Effect.void),
    });

    const M = definition({
      id: "PoolOverdue/M",
      states: ["IDLE"],
      events: {},
      internalEvents: { Done: {}, Unsure: Flow.uncertain({}) },
      operations: ({ E }) => ({
        op: op.outcomes({ success: E.Done, failure: {}, unknown: E.Unsure }),
      }),
    });

    const MMachine = machine(M, ({ S }) => ({ default: S.IDLE }));

    // FLOW_STATE_ALLOW_UNKNOWN: host report captures whatever failure Cause reached it.
    const reported: Array<Cause.Cause<unknown>> = [];
    const overdueReported = Deferred.makeUnsafe<void>();

    const tab = tabClock(
      Host.of({
        hidden: () => false,
        onHidden: () => () => undefined,
        sessionSeed: "2".padStart(32, "0"),
        digestKey: new Uint8Array(32),
        freezeValues: true,
        workClock: Option.none(),
        report: (cause) => {
          reported.push(cause);

          if (Cause.pretty(cause).includes("ReleaseOverdue"))
            Deferred.doneUnsafe(overdueReported, Exit.void);
        },
      }),
      0,
      () => {
        // oxlint-disable-next-line lint-bomb/no-throw-in-core -- fails test cleanly if TestClock drain loops
        throw new Error("pool test loop did not settle");
      },
    );

    const built = buildRuntime(
      {
        app: app({ id: "pool-overdue", machines: { m: MMachine } }),
        services: Layer.effect(
          SlowSvc,
          Effect.acquireRelease(Effect.succeed({ ok: true }), () => Effect.never),
        ),
      },
      tab.platform,
      () => undefined,
      Option.none(),
    );

    const listeners = new Set<() => void>();

    const entry: ProviderEntry = {
      mode: "setup",
      key: "pool-overdue\0",
      token: built.runtime,
      ready: built.runtime.ready,
      internals: internalsOf(built.runtime),
      freeGraceMs: 0,
      listeners,
      notifyReady: () => {
        for (const l of Array.from(listeners)) l();
      },
      subscribeReady: (l) => {
        listeners.add(l);

        return () => void listeners.delete(l);
      },
    };

    const readyWait = Deferred.makeUnsafe<void>();
    const stopReady = entry.subscribeReady(() => void Deferred.doneUnsafe(readyWait, Exit.void));
    commitSetupEntry(entry);
    tab.settle();
    await Effect.runPromise(Deferred.await(readyWait));
    stopReady();
    tab.settle();

    releaseProviderEntry(entry);
    tab.settle();
    tab.perform(TestClock.adjust(Duration.millis(10)));
    tab.settle();
    tab.perform(TestClock.adjust(Duration.sum(RuntimeDefaults.disposalBound, Duration.millis(50))));
    tab.settle();
    tab.perform(TestClock.adjust(Duration.sum(RuntimeDefaults.disposalBound, Duration.millis(50))));
    tab.settle();
    await Effect.runPromise(Deferred.await(overdueReported));

    expect(reported.some((c) => Cause.pretty(c).includes("ReleaseOverdue"))).toBe(true);
  });

  it("React O1: immediate remount for same scope waits for prior Closing ScopeLock release instead of booting SecondTabNoPersistence", async () => {
    class Svc extends Context.Service<Svc, { readonly ok: boolean }>()("pool/LockRaceSvc") {}

    const op = transaction({
      id: "Pool/LockRace",
      input: {},
      key: [],
      concurrency: "reject",
      services: [Svc],
      commit: () => Svc.use(() => Effect.void),
    });

    const M = definition({
      id: "PoolLockRace/M",
      states: ["IDLE"],
      events: {},
      internalEvents: { Done: {}, Unsure: Flow.uncertain({}) },
      operations: ({ E }) => ({
        op: op.outcomes({ success: E.Done, failure: {}, unknown: E.Unsure }),
      }),
    });

    const MMachine = machine(M, ({ S }) => ({ default: S.IDLE }));
    const ownerships: Array<Ownership> = [];
    const heldLocks = Ref.makeUnsafe(0);
    const lockReleasing = Deferred.makeUnsafe<void>();
    const lockGate1 = Deferred.makeUnsafe<void>();

    const platform = Context.add(
      Context.make(
        Host,
        Host.of({
          hidden: () => false,
          onHidden: () => () => undefined,
          sessionSeed: "4".padStart(32, "0"),
          digestKey: new Uint8Array(32),
          freezeValues: true,
          workClock: Option.none(),
          report: () => undefined,
        }),
      ),
      ScopeLock,
      {
        claim: () =>
          Effect.acquireRelease(
            Ref.getAndUpdate(heldLocks, (held) => held + 1).pipe(
              Effect.map((held) => (held > 0 ? ("Second" as const) : ("Owner" as const))),
              Effect.tap((ownership) => Effect.sync(() => void ownerships.push(ownership))),
            ),
            () =>
              Deferred.succeed(lockReleasing, undefined).pipe(
                Effect.andThen(Deferred.await(lockGate1)),
                Effect.andThen(Ref.update(heldLocks, (held) => held - 1)),
              ),
          ),
      },
    );

    const storeLayer = Layer.succeed(
      Store,
      Store.of({ load: Effect.succeed(new Map()), write: () => Effect.void, clear: Effect.void }),
    );

    const makeEntry = (key: string) => {
      const built = buildRuntime(
        {
          app: app({ id: "pool-lock-race", machines: { m: MMachine } }),
          scope: "same",
          persistence: {},
          services: Layer.merge(Layer.succeed(Svc, { ok: true }), storeLayer),
        },
        platform,
        () => undefined,
        Option.none(),
      );

      const listeners = new Set<() => void>();

      const entry: ProviderEntry = {
        mode: "setup",
        key,
        token: built.runtime,
        ready: built.runtime.ready,
        internals: internalsOf(built.runtime),
        freeGraceMs: 0,
        listeners,
        notifyReady: () => {
          for (const l of Array.from(listeners)) l();
        },
        subscribeReady: (l) => {
          listeners.add(l);

          return () => void listeners.delete(l);
        },
      };

      return { entry, built };
    };

    const key = "pool-lock-race\0same";
    const first = makeEntry(key);
    const second = makeEntry(key);

    const firstReady = Deferred.makeUnsafe<void>();

    const stopFirst = first.entry.subscribeReady(
      () => void Deferred.doneUnsafe(firstReady, Exit.void),
    );

    commitSetupEntry(first.entry);
    await Effect.runPromise(
      Deferred.await(firstReady).pipe(
        Effect.timeout("200 millis"),
        Effect.catch((err) =>
          Effect.die(
            new Error(
              `firstReady timeout (${String(err)}), ownerships=${ownerships.join(",")}, life=${first.built.driver.world().life._tag}, fail=${String(Option.map(readyFailureOf(first.entry), (f) => f.thrown))}`,
            ),
          ),
        ),
      ),
    );
    stopFirst();

    releaseProviderEntry(first.entry);
    await Effect.runPromise(Deferred.await(lockReleasing).pipe(Effect.timeout("200 millis")));

    const secondReady = Deferred.makeUnsafe<void>();

    const stopSecond = second.entry.subscribeReady(
      () => void Deferred.doneUnsafe(secondReady, Exit.void),
    );

    commitSetupEntry(second.entry);

    for (let i = 0; i < 8; i++) await Effect.runPromise(Effect.yieldNow);

    // While lockGate1 keeps first entry Closing, second entry must NOT acquire "Second".
    expect(ownerships).toEqual(["Owner"]);

    await Effect.runPromise(Deferred.succeed(lockGate1, undefined));
    await Effect.runPromise(
      Deferred.await(secondReady).pipe(
        Effect.timeout("200 millis"),
        Effect.catch((err) =>
          Effect.die(
            new Error(`secondReady timeout (${String(err)}), ownerships=${ownerships.join(",")}`),
          ),
        ),
      ),
    );
    stopSecond();
    expect(ownerships).toEqual(["Owner", "Owner"]);

    releaseProviderEntry(second.entry);
    await Effect.runPromiseExit(
      second.entry.internals
        .joinClose(() => true)
        .pipe(
          Effect.timeout("200 millis"),
          Effect.catch((err) => Effect.die(new Error(`joinClose timeout (${String(err)})`))),
        ),
    );
  });

  it("React O1: immediate remount after BootFailed waits for Closing ScopeLock release while notifyReady does not stall ErrorBoundary", async () => {
    class Svc extends Context.Service<Svc, { readonly ok: boolean }>()("pool/BootFailSvc") {}

    const op = transaction({
      id: "Pool/BootFailOp",
      input: {},
      key: [],
      concurrency: "reject",
      services: [Svc],
      commit: () => Svc.use(() => Effect.void),
    });

    const M = definition({
      id: "PoolBootFailRace/M",
      states: ["IDLE"],
      events: {},
      internalEvents: { Done: {}, Unsure: Flow.uncertain({}) },
      operations: ({ E }) => ({
        op: op.outcomes({ success: E.Done, failure: {}, unknown: E.Unsure }),
      }),
    });

    const MMachine = machine(M, ({ S }) => ({ default: S.IDLE }));
    const ownerships: Array<Ownership> = [];
    const heldLocks = Ref.makeUnsafe(0);
    const firstReleasing = Deferred.makeUnsafe<void>();
    const failReleaseGate = Deferred.makeUnsafe<void>();

    const platform = Context.add(
      Context.make(
        Host,
        Host.of({
          hidden: () => false,
          onHidden: () => () => undefined,
          sessionSeed: "5".padStart(32, "0"),
          digestKey: new Uint8Array(32),
          freezeValues: true,
          workClock: Option.none(),
          report: () => undefined,
        }),
      ),
      ScopeLock,
      {
        claim: () =>
          Effect.acquireRelease(
            Ref.getAndUpdate(heldLocks, (held) => held + 1).pipe(
              Effect.map((held) => (held > 0 ? ("Second" as const) : ("Owner" as const))),
              Effect.tap((ownership) => Effect.sync(() => void ownerships.push(ownership))),
            ),
            (ownership) =>
              ownership === "Owner" && ownerships.length === 1
                ? Deferred.succeed(firstReleasing, undefined).pipe(
                    Effect.andThen(Deferred.await(failReleaseGate)),
                    Effect.andThen(Ref.update(heldLocks, (held) => held - 1)),
                  )
                : Ref.update(heldLocks, (held) => held - 1),
          ),
      },
    );

    const storeLayer = Layer.succeed(
      Store,
      Store.of({ load: Effect.succeed(new Map()), write: () => Effect.void, clear: Effect.void }),
    );

    const makeEntry = (key: string, failStore: boolean) => {
      const brokenMap = new Map<string, string>([["actor/x", "{}"]]);
      brokenMap[Symbol.iterator] = () => {
        // oxlint-disable-next-line lint-bomb/no-throw-in-core -- triggers BootFailed after ScopeLock claim
        throw new Error("boot-fail-with-lock-held");
      };

      const built = buildRuntime(
        {
          app: app({ id: "pool-boot-fail-lock-race", machines: { m: MMachine } }),
          scope: "same",
          persistence: {},
          services: Layer.merge(
            Layer.succeed(Svc, { ok: true }),
            failStore
              ? Layer.succeed(
                  Store,
                  Store.of({
                    load: Effect.succeed(brokenMap),
                    write: () => Effect.void,
                    clear: Effect.void,
                  }),
                )
              : storeLayer,
          ),
        },
        platform,
        () => undefined,
        Option.none(),
      );

      const listeners = new Set<() => void>();

      const entry: ProviderEntry = {
        mode: "setup",
        key,
        token: built.runtime,
        ready: built.runtime.ready,
        internals: internalsOf(built.runtime),
        freeGraceMs: 0,
        listeners,
        notifyReady: () => {
          for (const l of Array.from(listeners)) l();
        },
        subscribeReady: (l) => {
          listeners.add(l);

          return () => void listeners.delete(l);
        },
      };

      return entry;
    };

    const key = "pool-boot-fail-lock-race\0same";
    const first = makeEntry(key, true);
    const second = makeEntry(key, false);

    const firstDone = Deferred.makeUnsafe<void>();
    const stopFirst = first.subscribeReady(() => void Deferred.doneUnsafe(firstDone, Exit.void));
    commitSetupEntry(first);
    // notifyReady fires at once even while failReleaseGate holds ScopeLock open!
    await Effect.runPromise(Deferred.await(firstDone).pipe(Effect.timeout("200 millis")));
    stopFirst();
    expect(Option.isSome(readyFailureOf(first))).toBe(true);

    const secondDone = Deferred.makeUnsafe<void>();
    const stopSecond = second.subscribeReady(() => void Deferred.doneUnsafe(secondDone, Exit.void));
    await Effect.runPromise(Deferred.await(firstReleasing).pipe(Effect.timeout("200 millis")));
    commitSetupEntry(second);

    for (let i = 0; i < 8; i++) await Effect.runPromise(Effect.yieldNow);

    expect(ownerships).toEqual(["Owner"]);

    await Effect.runPromise(Deferred.succeed(failReleaseGate, undefined));
    await Effect.runPromise(Deferred.await(secondDone).pipe(Effect.timeout("200 millis")));
    stopSecond();
    expect(ownerships).toEqual(["Owner", "Owner"]);

    releaseProviderEntry(second);
    await Effect.runPromiseExit(second.internals.joinClose(() => true));
  });

  it("React O1: commitSetupEntry never re-registers a non-acquirable peekSetupEntry candidate", async () => {
    const M = definition({ id: "PoolStaleCandidate/M", states: ["IDLE"], events: {} });
    const MMachine = machine(M, ({ S }) => ({ default: S.IDLE }));

    const staleSetup = runtimeSetup({
      app: app({ id: "pool-stale-candidate", machines: { m: MMachine } }),
    });

    const staleCandidate = peekSetupEntry(staleSetup);
    await Effect.runPromiseExit(staleCandidate.internals.dispose());

    const committed = commitSetupEntry(staleCandidate);
    expect(committed).not.toBe(staleCandidate);

    const readyDone = Deferred.makeUnsafe<void>();

    const stopReady = committed.subscribeReady(
      () => void Deferred.doneUnsafe(readyDone, Exit.void),
    );

    if (!isEntryOpen(committed))
      await Effect.runPromise(Deferred.await(readyDone).pipe(Effect.timeout("500 millis")));

    stopReady();
    expect(isEntryOpen(committed)).toBe(true);
    releaseProviderEntry(committed);
    await Effect.runPromiseExit(committed.internals.dispose());
  });
});
