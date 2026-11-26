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
import { Host } from "./host.ts";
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
      notSent: E.NotSent.from((e) => ({ why: e.why })),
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
  const reports: Array<string> = [];

  const tab = tabClock(
    Host.of({
      hidden: () => false,
      onHidden: (listener) => {
        listeners.add(listener);

        return () => void listeners.delete(listener);
      },
      sessionSeed: "3".padStart(32, "0"),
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

  const fireHide = (why: "hidden" | "pagehide") => {
    for (const listener of Array.from(listeners)) listener(why);
    tab.settle();
  };

  return { tab, fireHide, reports };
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

  it("Actors R23: post-pagehide bfcache resumption settles subsequent operations cleanly", () => {
    const { tab, fireHide } = makeTabHost();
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
      tab.platform,
      () => undefined,
      Option.none(),
    );

    try {
      expect(Option.map(tab.perform(runtime.ready()), Exit.isSuccess)).toEqual(Option.some(true));
      const w2a = runtime.ensureActor(actorRef(WorkerMachine, "w2a"));
      const w2b = runtime.ensureActor(actorRef(WorkerMachine, "w2b"));
      w2a.send(Worker.E.Start());
      tab.settle();

      fireHide("pagehide");

      // Return via bfcache: subsequent operation must not stay trapped by callsPagehid latch.
      tab.perform(Ref.set(resolveBf, true));
      w2b.send(Worker.E.Start());
      tab.settle();
      expect(Option.map(w2b.getSnapshot(), (s) => s.state)).toEqual(Option.some("DONE"));
    } finally {
      tab.perform(runtime.dispose());
    }
  });
});
