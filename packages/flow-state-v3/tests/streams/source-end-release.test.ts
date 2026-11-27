import { Context, Deferred, Duration, Effect, Exit, Layer, Option, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vite-plus/test";
import { attachInspector } from "../../src/host/inspect.ts";
import { app, definition, Flow, machine, RuntimeDefaults } from "../../src/index.ts";

const RowItem = Schema.Struct({ seq: Schema.Number, text: Schema.String });

describe("Streams R7, R8: a source's own end releases its call before its cleanup finishes", () => {
  it("Streams R7, R8: a source that fails while its cleanup hangs leaves Live at once, waits in Waiting for the cleanup and surfaces ReleaseOverdue at the bound", async () => {
    const { Feed, stream } = await import("../../src/index.ts");
    const { buildRuntime, Host, tabClock } = await import("../../src/host/internals.ts");

    class HangErr extends Schema.TaggedError<HangErr>()("HangErr", {}) {}

    class HangPort extends Context.Service<
      HangPort,
      {
        readonly open: (
          attempt: number,
        ) => Stream.Stream<typeof RowItem.Type | ReturnType<typeof Feed.live<never>>, HangErr>;
      }
    >()("test/Streams/Fsm/HangPort") {}

    const contract = stream({
      id: "Fsm/HangCleanupStream",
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
      subscribe: (_input, { attempt }) =>
        Stream.unwrap(Effect.map(HangPort, (p) => p.open(attempt))),
    });

    const Def = definition({
      id: "Fsm/HangCleanup",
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

    const openedAttempts: Array<number> = [];
    const failNow = Deferred.makeUnsafe<void>();
    const cleanupGate = Deferred.makeUnsafe<void>();

    const hangLayer = Layer.succeed(HangPort, {
      open: (attempt) => {
        openedAttempts.push(attempt);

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
        onHidden: () => () => undefined,
        sessionSeed: "4".padStart(32, "0"),
        freezeValues: true,
        workClock: Option.none(),
        report: () => undefined,
      }),
      0,
      () => {
        // oxlint-disable-next-line lint-bomb/no-throw-in-core -- fails test cleanly if TestClock drain loops
        throw new Error("hang test loop did not settle");
      },
    );

    const { runtime } = buildRuntime(
      { app: app({ id: "hang-cleanup", machines: { m: M } }), services: hangLayer },
      tab.platform,
      () => undefined,
      Option.none(),
    );

    const overdue: Array<string> = [];

    const inspector = attachInspector(runtime, (ev) => {
      if (ev._tag === "Issue" && ev.code === "ReleaseOverdue") overdue.push(ev.code);
    });

    const connection = () =>
      Option.flatMap(actor.getSnapshot(), (s) =>
        Option.map(Def.O.feed.get(s.operations, { room: "r1" }), (row) => row.connection),
      );

    tab.perform(runtime.ready());
    const actor = runtime.createActor(M, { input: {} });

    try {
      tab.settle();
      expect(connection()).toEqual(Option.some("Live"));

      Deferred.doneUnsafe(failNow, Exit.void);
      tab.settle();
      expect(connection()).toEqual(Option.some("Reconnecting"));

      tab.perform(TestClock.adjust(Duration.millis(50)));
      expect(connection()).toEqual(Option.some("Waiting"));
      expect(openedAttempts).toEqual([0]);
      expect(overdue).toEqual([]);

      tab.perform(TestClock.adjust(RuntimeDefaults.disposalBound));
      expect(overdue).toEqual(["ReleaseOverdue"]);
      expect(openedAttempts).toEqual([0]);

      Deferred.doneUnsafe(cleanupGate, Exit.void);
      tab.settle();
      expect(openedAttempts).toEqual([0, 1]);
      expect(Option.getOrThrow(actor.getSnapshot()).memory.errors).not.toContain("Interrupted");
    } finally {
      Deferred.doneUnsafe(failNow, Exit.void);
      Deferred.doneUnsafe(cleanupGate, Exit.void);
      inspector.dispose();
      tab.perform(runtime.dispose());
    }
  });
});
