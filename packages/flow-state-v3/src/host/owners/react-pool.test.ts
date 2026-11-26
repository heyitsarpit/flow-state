import { Cause, Context, Deferred, Duration, Effect, Exit, Layer, Option } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vite-plus/test";
import { RuntimeDefaults } from "../../core/defaults.ts";
import { app, definition, Flow, machine, transaction } from "../../index.ts";
import { Host } from "../host.ts";
import { buildRuntime, internalsOf } from "../runtime.ts";
import { tabClock } from "../testing/clock.ts";
import { commitSetupEntry, type ProviderEntry, releaseProviderEntry } from "./react-pool.ts";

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
    const bootListeners = new Set<() => void>();

    const entry: ProviderEntry = {
      mode: "setup",
      key: "pool-overdue\0",
      token: built.runtime,
      ready: built.runtime.ready,
      internals: internalsOf(built.runtime),
      freeGraceMs: 0,
      listeners,
      bootListeners,
      notifyReady: () => {
        for (const l of Array.from(listeners)) l();

        for (const l of Array.from(bootListeners)) l();
      },
      subscribeBoot: (l) => {
        bootListeners.add(l);

        return () => void bootListeners.delete(l);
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
});
