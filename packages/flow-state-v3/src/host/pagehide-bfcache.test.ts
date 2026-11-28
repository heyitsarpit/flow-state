import {
  Cause,
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Ref,
  Schema,
} from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vite-plus/test";
import { RuntimeDefaults } from "../core/defaults.ts";
import { actorRef, app, definition, Flow, machine, transaction } from "../index.ts";
import { Host, PageResume } from "./host.ts";
import { onEvidence } from "./internals.ts";
import * as Internals from "./internals.ts";
import { buildRuntime } from "./runtime.ts";
import { tabClock } from "./testing/clock.ts";

class BfSvc extends Context.Service<BfSvc, { readonly run: () => Effect.Effect<void> }>()(
  "host/BfSvc",
) {}

const op = transaction({
  id: "Host/BfOp",
  input: {},
  key: [],
  concurrency: "reject",
  services: [BfSvc],
  commit: () => BfSvc.use((s) => s.run()),
});

const Worker = definition({
  id: "Host/BfWorker",
  states: ["IDLE", "RUNNING", "DONE"],
  events: { Start: {} },
  internalEvents: {
    Finished: {},
    NotSent: { why: Schema.String },
    Unsure: Flow.uncertain({}),
  },
  operations: ({ E }) => ({
    run: op.outcomes({
      success: E.Finished,
      failure: {},
      notSent: E.NotSent.from((e) => ({ why: e._tag })),
      unknown: E.Unsure,
    }),
  }),
});

const WorkerMachine = machine(Worker, ({ S, O }) => ({
  default: S.IDLE,
  states: {
    IDLE: { on: { Start: { target: S.RUNNING, actions: [O.run.commit(() => ({}))] } } },
    RUNNING: { on: { Finished: S.DONE, Unsure: S.IDLE } },
    DONE: {},
  },
}));

const makeTabHost = () => {
  const listeners = new Set<(why: "hidden" | "pagehide") => void>();
  const resumeListeners = new Set<() => void>();
  const reports: Array<string> = [];

  const tab = tabClock(
    Host.of({
      hidden: () => false,
      onHidden: (listener) => {
        listeners.add(listener);

        return () => void listeners.delete(listener);
      },
      sessionSeed: "3".padStart(32, "0"),
      digestKey: new Uint8Array(32),
      freezeValues: true,
      workClock: Option.none(),
      report: (cause) => void reports.push(Cause.pretty(cause)),
    }),
    0,
    () => {
      // oxlint-disable-next-line lint-bomb/no-throw-in-core -- fails test cleanly if TestClock drain loops
      throw new Error("bfcache test loop did not settle");
    },
  );

  const platform = Context.add(tab.platform, PageResume, (listener) => {
    resumeListeners.add(listener);

    return () => void resumeListeners.delete(listener);
  });

  const fireHide = (why: "hidden" | "pagehide") => {
    for (const listener of Array.from(listeners)) listener(why);
    tab.settle();
  };

  const fireShow = () => {
    for (const listener of Array.from(resumeListeners)) listener();
    tab.settle();
  };

  return { tab, platform, fireHide, fireShow, reports };
};

describe("Actors R23: post-pagehide dispose timing, single-report, and bfcache ops", () => {
  it("Actors R23: post-pagehide dispose settles immediately without waiting disposalBound or double-reporting", () => {
    const { tab, fireHide } = makeTabHost();
    const cleanupStarted = Deferred.makeUnsafe<void>();

    const failingLayer = Layer.succeed(
      BfSvc,
      BfSvc.of({
        run: () =>
          Effect.acquireUseRelease(
            Effect.void,
            () => Effect.never,
            () =>
              Deferred.succeed(cleanupStarted, undefined).pipe(
                Effect.andThen(Effect.die(new Error("pagehide-once-boom"))),
              ),
          ),
      }),
    );

    const { runtime } = buildRuntime(
      {
        app: app({ id: "pagehide-dispose-fast", machines: { w: WorkerMachine } }),
        services: failingLayer,
      },
      tab.platform,
      () => undefined,
      Option.none(),
    );

    const reports: Array<string> = [];
    const stopReport = Internals.onReport(runtime, (c) => void reports.push(Cause.pretty(c)));

    try {
      expect(Option.map(tab.perform(runtime.ready()), Exit.isSuccess)).toEqual(Option.some(true));
      const w1 = runtime.ensureActor(actorRef(WorkerMachine, "w1"));
      w1.send(Worker.E.Start());
      tab.settle();

      fireHide("pagehide");
      expect(Option.isSome(tab.perform(Deferred.await(cleanupStarted)))).toBe(true);
      expect(reports).toHaveLength(1);

      const disposeExit = tab.perform(runtime.dispose());
      expect(Option.isSome(disposeExit)).toBe(true);
      expect(Option.map(disposeExit, Exit.isFailure)).toEqual(Option.some(true));
      expect(tab.now()).toBe(0);
      expect(reports).toHaveLength(1);
    } finally {
      stopReport();
    }
  });

  it("Actors R23: post-pagehide dispose of a fresh failing cleanup does not double-report to host.report", () => {
    const { tab, fireHide } = makeTabHost();

    const postLayer = Layer.succeed(
      BfSvc,
      BfSvc.of({
        run: () =>
          Effect.acquireUseRelease(
            Effect.void,
            () => Effect.never,
            () => Effect.die(new Error("dispose-only-boom")),
          ),
      }),
    );

    const { runtime } = buildRuntime(
      {
        app: app({ id: "pagehide-no-double-report", machines: { w: WorkerMachine } }),
        services: postLayer,
      },
      tab.platform,
      () => undefined,
      Option.none(),
    );

    const reports: Array<string> = [];
    const stopReport = Internals.onReport(runtime, (c) => void reports.push(Cause.pretty(c)));

    try {
      expect(Option.map(tab.perform(runtime.ready()), Exit.isSuccess)).toEqual(Option.some(true));
      // Earlier pagehide when nothing was in flight must NOT latch future dispose() cleanups onto host.report.
      fireHide("pagehide");

      const w = runtime.ensureActor(actorRef(WorkerMachine, "w"));
      w.send(Worker.E.Start());
      tab.settle();

      const disposed = tab.perform(
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(Effect.exit(runtime.dispose()));
          yield* Effect.yieldNow;
          yield* TestClock.adjust(Duration.sum(RuntimeDefaults.disposalBound, Duration.millis(50)));

          return Exit.isFailure(yield* Fiber.join(fiber));
        }),
      );

      expect(disposed).toEqual(Option.some(Exit.succeed(true)));
      expect(reports).toEqual([]);
    } finally {
      stopReport();
    }
  });

  it("Actors R23: post-pagehide bfcache resumption settles both cancelled op on pageshow and subsequent operations cleanly", () => {
    const { tab, platform, fireHide, fireShow } = makeTabHost();
    const resolveBf = Ref.makeUnsafe(false);

    const bfLayer = Layer.succeed(
      BfSvc,
      BfSvc.of({
        run: () =>
          Ref.get(resolveBf).pipe(Effect.flatMap((ok) => (ok ? Effect.void : Effect.never))),
      }),
    );

    const { runtime } = buildRuntime(
      {
        app: app({ id: "pagehide-bfcache-resumes", machines: { w: WorkerMachine } }),
        services: bfLayer,
      },
      platform,
      () => undefined,
      Option.none(),
    );

    try {
      expect(Option.map(tab.perform(runtime.ready()), Exit.isSuccess)).toEqual(Option.some(true));
      const w2a = runtime.ensureActor(actorRef(WorkerMachine, "w2a"));
      const w2b = runtime.ensureActor(actorRef(WorkerMachine, "w2b"));
      w2a.send(Worker.E.Start());
      tab.settle();
      expect(Option.exists(w2a.getSnapshot(), (s) => s.operations.has("run"))).toBe(true);

      fireHide("pagehide");
      fireShow();
      // pageshow alone (with no later send, offer, or dispose) must settle w2a out of InFlight.
      expect(
        Option.exists(w2a.getSnapshot(), (s) => {
          const [row] = s.operations.get("run")?.values() ?? [];

          return (
            s.state === "IDLE" &&
            row !== undefined &&
            !("_tag" in row) &&
            !("kind" in row) &&
            !row.pending &&
            "uncertain" in row &&
            row.uncertain === true
          );
        }),
      ).toBe(true);

      // Subsequent operation after bfcache settles normally.
      tab.perform(Ref.set(resolveBf, true));
      w2b.send(Worker.E.Start());
      tab.settle();
      expect(Option.map(w2b.getSnapshot(), (s) => s.state)).toEqual(Option.some("DONE"));
    } finally {
      tab.perform(runtime.dispose());
    }
  });

  it("Actors R23: uninterruptible operation running across pagehide and dispose does not emit pre-dispose turns or double-settle", () => {
    const { tab, fireHide } = makeTabHost();
    const unblock = Deferred.makeUnsafe<void>();

    const uninterruptibleLayer = Layer.succeed(
      BfSvc,
      BfSvc.of({
        run: () => Effect.uninterruptible(Deferred.await(unblock)),
      }),
    );

    const { runtime } = buildRuntime(
      {
        app: app({ id: "pagehide-uninterruptible-dispose", machines: { w: WorkerMachine } }),
        services: uninterruptibleLayer,
      },
      tab.platform,
      () => undefined,
      Option.none(),
    );

    const evidenceTags: Array<string> = [];

    const inspector = onEvidence(runtime, (item) => {
      evidenceTags.push(item._tag);
    });

    try {
      expect(Option.map(tab.perform(runtime.ready()), Exit.isSuccess)).toEqual(Option.some(true));
      const w = runtime.ensureActor(actorRef(WorkerMachine, "u1"));
      w.send(Worker.E.Start());
      tab.settle();

      const beforePagehide = evidenceTags.length;
      fireHide("pagehide");

      // While uninterruptible call is still live, dispose() must not forge Settled(Interrupted)
      // while Open or trigger another Turn before the fiber actually exits.
      const disposePending = tab.perform(
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(runtime.dispose());
          yield* Effect.yieldNow;
          const polledBefore = fiber.pollUnsafe();
          const turnsAfterStart = evidenceTags.slice(beforePagehide);
          yield* Deferred.succeed(unblock, undefined);
          const exit = yield* Fiber.await(fiber);

          return {
            settledEarly: polledBefore !== undefined,
            hadOpenSettledTurn: turnsAfterStart.some((tag) => tag === "Turn"),
            disposedOk: Exit.isSuccess(exit),
          };
        }),
      );

      expect(disposePending).toEqual(
        Option.some(
          Exit.succeed({
            settledEarly: false,
            hadOpenSettledTurn: false,
            disposedOk: true,
          }),
        ),
      );
    } finally {
      inspector.dispose();
    }
  });

  it("Actors R23: Hearing.Late past disposalBound does not re-deliver pagehide immediate cleanup to host.report", () => {
    const { tab, fireHide, reports } = makeTabHost();
    const slowUnblock = Deferred.makeUnsafe<void>();
    let calls = 0;

    const mixedLayer = Layer.succeed(
      BfSvc,
      BfSvc.of({
        run: () => {
          calls += 1;

          return calls === 1
            ? Effect.acquireUseRelease(
                Effect.void,
                () => Effect.never,
                () => Effect.die(new Error("pagehide-already-reported-once")),
              )
            : Effect.uninterruptible(Deferred.await(slowUnblock));
        },
      }),
    );

    const { runtime } = buildRuntime(
      {
        app: app({ id: "pagehide-late-no-double", machines: { w: WorkerMachine } }),
        services: mixedLayer,
      },
      tab.platform,
      () => undefined,
      Option.none(),
    );

    try {
      expect(Option.map(tab.perform(runtime.ready()), Exit.isSuccess)).toEqual(Option.some(true));
      const wFast = runtime.ensureActor(actorRef(WorkerMachine, "fast-hide"));
      const wSlow = runtime.ensureActor(actorRef(WorkerMachine, "slow-dispose"));

      wFast.send(Worker.E.Start());
      tab.settle();
      fireHide("pagehide");
      expect(reports).toHaveLength(1);

      wSlow.send(Worker.E.Start());
      tab.settle();

      tab.perform(
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(Effect.exit(runtime.dispose()));
          yield* Effect.yieldNow;
          yield* TestClock.adjust(Duration.sum(RuntimeDefaults.disposalBound, Duration.millis(50)));
          yield* Effect.yieldNow;
          yield* TestClock.adjust(Duration.sum(RuntimeDefaults.disposalBound, Duration.millis(50)));
          yield* Deferred.succeed(slowUnblock, undefined);

          return yield* Fiber.join(fiber);
        }),
      );

      expect(reports).toHaveLength(1);
    } finally {
      tab.perform(Deferred.succeed(slowUnblock, undefined));
      tab.perform(runtime.dispose());
    }
  });

  it("Actors R23: pageshow clears pending pagehide cleanup markers so post-pageshow Open cleanup does not report to host.report", () => {
    const { tab, platform, fireHide, fireShow, reports } = makeTabHost();
    const holdDuringHide = Deferred.makeUnsafe<void>();

    const postShowLayer = Layer.succeed(
      BfSvc,
      BfSvc.of({
        run: () =>
          Effect.acquireUseRelease(
            Effect.void,
            () => Effect.uninterruptible(Deferred.await(holdDuringHide)),
            () => Effect.die(new Error("post-pageshow-open-boom")),
          ),
      }),
    );

    const { runtime } = buildRuntime(
      {
        app: app({ id: "pagehide-clears-pending-on-pageshow", machines: { w: WorkerMachine } }),
        services: postShowLayer,
      },
      platform,
      () => undefined,
      Option.none(),
    );

    try {
      expect(Option.map(tab.perform(runtime.ready()), Exit.isSuccess)).toEqual(Option.some(true));
      const w = runtime.ensureActor(actorRef(WorkerMachine, "u-show"));
      w.send(Worker.E.Start());
      tab.settle();

      fireHide("pagehide");
      fireShow();

      // Now back Open after pageshow; unblocking cleanup failure must NOT trigger pagehide hearImmediate.
      tab.perform(Deferred.succeed(holdDuringHide, undefined));
      tab.settle();
      expect(reports).toEqual([]);
    } finally {
      tab.perform(Deferred.succeed(holdDuringHide, undefined));
      tab.perform(runtime.dispose());
    }
  });
});
