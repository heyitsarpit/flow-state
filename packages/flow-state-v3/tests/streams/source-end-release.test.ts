import { Context, Deferred, Duration, Effect, Exit, Layer, Option, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vite-plus/test";
import { onEvidence } from "../../src/host/internals.ts";
import { buildRuntime, Host, PageResume, tabClock, Evidence } from "../../src/host/internals.ts";
import { app, definition, Feed, Flow, machine, RuntimeDefaults, stream } from "../../src/index.ts";

const RowItem = Schema.Struct({ seq: Schema.Number, text: Schema.String });

class HangErr extends Schema.TaggedError<HangErr>()("HangErr", {}) {}

class HangPort extends Context.Service<
  HangPort,
  {
    readonly open: (
      attempt: number,
    ) => Stream.Stream<typeof RowItem.Type | ReturnType<typeof Feed.live<never>>, HangErr>;
  }
>()("test/Streams/SourceEnd/HangPort") {}

const contract = stream({
  id: "SourceEnd/HangCleanupStream",
  input: { room: Schema.String },
  output: RowItem,
  key: ["room"],
  services: [HangPort],
  delivers: "every",
  position: "seq",
  reconnect: {
    schedule: { base: Duration.millis(20), factor: 1, max: Duration.millis(20), attempts: 3 },
  },
  idleTime: Duration.seconds(60),
  subscribe: (_input, { attempt }) => Stream.unwrap(Effect.map(HangPort, (p) => p.open(attempt))),
});

const Def = definition({
  id: "SourceEnd/HangCleanup",
  states: ["READY"],
  events: {},
  internalEvents: { Got: { seq: Schema.Number }, Gap: {}, Err: { tag: Schema.String } },
  memory: { errors: Flow.initial(Schema.Array(Schema.String), []) },
  operations: ({ E }) => ({
    feed: contract.outcomes({
      fills: false,
      value: E.Got.from((v) => ({ seq: v.seq })),
      missed: { Unproven: E.Gap, Lost: E.Gap, Reset: E.Gap },
      failure: {
        HangErr: E.Err.from(() => ({ tag: "HangErr" })),
        Closed: E.Err.from(() => ({ tag: "Closed" })),
        Silent: E.Err.from(() => ({ tag: "Silent" })),
        Flapping: E.Err.from(() => ({ tag: "Flapping" })),
        Defect: E.Err.from(() => ({ tag: "Defect" })),
        Interrupted: E.Err.from(() => ({ tag: "Interrupted" })),
      },
    }),
  }),
});

const M = machine(Def, ({ S, O }) => ({
  default: S.READY,
  states: { READY: { activities: [O.feed.subscribe(() => ({ room: "r1" }))] } },
  on: {
    Got: {},
    Gap: {},
    Err: { updateMemory: ({ event, memory }) => ({ errors: [...memory.errors, event.tag] }) },
  },
}));

// The first connection opens, then fails when `failNow` opens; its cleanup waits on `cleanupGate`.
const hangingCleanup = () => {
  const openedAttempts: Array<number> = [];
  const overdue: Array<string> = [];
  const failNow = Deferred.makeUnsafe<void>();
  const cleanupGate = Deferred.makeUnsafe<void>();
  const hideListeners = new Set<(why: "hidden" | "pagehide") => void>();
  const resumeListeners = new Set<() => void>();

  const hangLayer = Layer.succeed(HangPort, {
    open: (attempt) => {
      openedAttempts.push(attempt);

      if (attempt > 0)
        return Stream.concat(Stream.succeed(Feed.live({ proof: "ok" })), Stream.never);

      return Stream.unwrap(
        Effect.acquireRelease(
          Effect.succeed(
            Stream.concat(
              Stream.succeed(Feed.live({ proof: "ok" })),
              Stream.unwrap(Effect.as(Deferred.await(failNow), Stream.fail(new HangErr()))),
            ),
          ),
          () => Effect.uninterruptible(Deferred.await(cleanupGate)),
        ),
      );
    },
  });

  const tab = tabClock(
    Host.of({
      hidden: () => false,
      onHidden: (listener) => {
        hideListeners.add(listener);

        return () => void hideListeners.delete(listener);
      },
      sessionSeed: "4".padStart(32, "0"),
      digestKey: new Uint8Array(32),
      freezeValues: true,
      workClock: Option.none(),
      report: () => undefined,
    }),
    0,
    () => {
      throw new Error("hang test loop did not settle");
    },
  );

  const platform = Context.add(tab.platform, PageResume, (listener) => {
    resumeListeners.add(listener);

    return () => void resumeListeners.delete(listener);
  });

  const { runtime } = buildRuntime(
    { app: app({ id: "hang-cleanup", machines: { m: M } }), services: hangLayer },
    platform,
    () => undefined,
    Option.none(),
  );

  const inspector = onEvidence(runtime, (ev) => {
    if (Evidence.$is("Issue")(ev) && ev.code === "ReleaseOverdue") overdue.push(ev.code);
  });

  tab.perform(runtime.ready());
  const actor = runtime.createActor(M, { input: {} });
  tab.settle();

  return {
    tab,
    actor,
    openedAttempts,
    overdue,
    connection: () =>
      Option.flatMap(actor.getSnapshot(), (s) =>
        Option.map(Def.O.feed.get(s.operations, { room: "r1" }), (row) => row.connection),
      ),
    fail: () => {
      Deferred.doneUnsafe(failNow, Exit.void);
      tab.settle();
    },
    finishCleanup: () => {
      Deferred.doneUnsafe(cleanupGate, Exit.void);
      tab.settle();
    },
    pagehide: () => {
      for (const listener of Array.from(hideListeners)) listener("pagehide");
      tab.settle();
    },
    pageshow: () => {
      for (const listener of Array.from(resumeListeners)) listener();
      tab.settle();
    },
    dispose: () => {
      Deferred.doneUnsafe(failNow, Exit.void);
      Deferred.doneUnsafe(cleanupGate, Exit.void);
      inspector.dispose();
      tab.perform(runtime.dispose());
    },
  };
};

describe("Streams R7, R8: a source's own end releases its call before its cleanup finishes", () => {
  it("Streams R7, R8: a source that fails while its cleanup hangs leaves Live at once, waits in Waiting for the cleanup and surfaces ReleaseOverdue at the bound", () => {
    const run = hangingCleanup();

    try {
      expect(run.connection()).toEqual(Option.some("Live"));

      run.fail();
      expect(run.connection()).toEqual(Option.some("Reconnecting"));

      run.tab.perform(TestClock.adjust(Duration.millis(50)));
      expect(run.connection()).toEqual(Option.some("Waiting"));
      expect(run.openedAttempts).toEqual([0]);
      expect(run.overdue).toEqual([]);

      run.tab.perform(TestClock.adjust(RuntimeDefaults.disposalBound));
      expect(run.overdue).toEqual(["ReleaseOverdue"]);
      expect(run.openedAttempts).toEqual([0]);

      run.finishCleanup();
      expect(run.openedAttempts).toEqual([0, 1]);
      expect(run.connection()).toEqual(Option.some("Live"));
      expect(Option.getOrThrow(run.actor.getSnapshot()).memory.errors).toEqual([]);
    } finally {
      run.dispose();
    }
  });

  it("Streams I2, R7: a pagehide and pageshow during a hanging cleanup keep the call releasing, so no second connection opens beside it", () => {
    const run = hangingCleanup();

    try {
      run.fail();
      run.pagehide();
      run.pageshow();

      run.tab.perform(TestClock.adjust(Duration.millis(50)));
      expect(run.connection()).toEqual(Option.some("Waiting"));
      expect(run.openedAttempts).toEqual([0]);

      run.tab.perform(TestClock.adjust(RuntimeDefaults.disposalBound));
      expect(run.overdue).toEqual(["ReleaseOverdue"]);
      expect(run.openedAttempts).toEqual([0]);

      run.finishCleanup();
      expect(run.openedAttempts).toEqual([0, 1]);
      expect(Option.getOrThrow(run.actor.getSnapshot()).memory.errors).toEqual([]);
    } finally {
      run.dispose();
    }
  });
});
