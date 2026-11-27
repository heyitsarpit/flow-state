import { Context, Deferred, Duration, Effect, Exit, Layer, Option, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vite-plus/test";
import { buildRuntime, Host, tabClock } from "../../src/host/internals.ts";
import { app, definition, Feed, Flow, machine, stream } from "../../src/index.ts";

const RowItem = Schema.Struct({ seq: Schema.Number, text: Schema.String });

class CatchPort extends Context.Service<
  CatchPort,
  {
    readonly open: () => Stream.Stream<typeof RowItem.Type | ReturnType<typeof Feed.live<number>>>;
    readonly catchUp: () => Effect.Effect<
      ReturnType<typeof Feed.done<typeof RowItem.Type, number>>
    >;
  }
>()("test/Streams/CatchUpRestart/Port") {}

const contract = stream({
  id: "CatchUpRestart/Feed",
  input: { room: Schema.String },
  output: RowItem,
  key: ["room"],
  services: [CatchPort],
  delivers: "every",
  position: "seq",
  reconnect: {
    schedule: { base: Duration.millis(20), factor: 1, max: Duration.millis(50), attempts: 2 },
  },
  idleTime: Duration.seconds(10),
  subscribe: () => Stream.unwrap(Effect.map(CatchPort, (p) => p.open())),
  catchUp: () => CatchPort.use((p) => p.catchUp()),
});

const Def = definition({
  id: "CatchUpRestart/Room",
  states: ["READY"],
  events: {},
  internalEvents: { Got: { seq: Schema.Number }, Gap: {}, Err: {} },
  memory: { seqs: Flow.initial(Schema.Array(Schema.Number), []) },
  operations: ({ E }) => ({
    feed: contract.outcomes({
      fills: "seqs",
      value: E.Got.from((v) => ({ seq: v.seq })),
      missed: { Unproven: E.Gap, Lost: E.Gap, Reset: E.Gap },
      failure: { Closed: E.Err, Silent: E.Err, Flapping: E.Err, Defect: E.Err, Interrupted: E.Err },
    }),
  }),
});

const M = machine(Def, ({ S, O }) => ({
  default: S.READY,
  states: { READY: { activities: [O.feed.subscribe(() => ({ room: "r1" }))] } },
  on: { Got: {}, Gap: {}, Err: {} },
}));

describe("Streams I2, R3: a catch-up replaced in Repairing", () => {
  it("Streams I2, R3: a second Feed.live({ head }) waits for the replaced catch-up to release before the next one starts", () => {
    const secondLive = Deferred.makeUnsafe<void>();
    const firstReleaseGate = Deferred.makeUnsafe<void>();
    const starts = { count: 0 };

    const layer = Layer.succeed(CatchPort, {
      open: () =>
        Stream.concat(
          Stream.succeed(Feed.live({ head: 2 })),
          Stream.unwrap(
            Effect.as(Deferred.await(secondLive), Stream.succeed(Feed.live({ head: 5 }))),
          ),
        ).pipe(Stream.concat(Stream.never)),
      catchUp: () =>
        Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            starts.count += 1;
            const n = starts.count;

            return yield* restore(Effect.never).pipe(
              Effect.onInterrupt(() => (n === 1 ? Deferred.await(firstReleaseGate) : Effect.void)),
              Effect.as(Feed.done({ items: [], proof: "ok", through: 0 })),
            );
          }),
        ),
    });

    const tab = tabClock(
      Host.of({
        hidden: () => false,
        onHidden: () => () => undefined,
        sessionSeed: "8".padStart(32, "0"),
        freezeValues: true,
        workClock: Option.none(),
        report: () => undefined,
      }),
      0,
      () => {
        throw new Error("catch-up restart loop did not settle");
      },
    );

    const { runtime } = buildRuntime(
      { app: app({ id: "catch-up-restart", machines: { m: M } }), services: layer },
      tab.platform,
      () => undefined,
      Option.none(),
    );

    try {
      tab.perform(runtime.ready());
      const actor = runtime.createActor(M, { input: {} });
      tab.settle();
      tab.perform(TestClock.adjust(Duration.millis(10)));
      expect(starts.count).toBe(1);

      Deferred.doneUnsafe(secondLive, Exit.void);
      tab.settle();
      tab.perform(TestClock.adjust(Duration.millis(10)));
      expect(starts.count).toBe(1);
      expect(
        Option.flatMap(actor.getSnapshot(), (s) =>
          Option.map(Def.O.feed.get(s.operations, { room: "r1" }), (row) => row.connection),
        ),
      ).toEqual(Option.some("Repairing"));

      Deferred.doneUnsafe(firstReleaseGate, Exit.void);
      tab.settle();
      expect(starts.count).toBe(2);
    } finally {
      Deferred.doneUnsafe(secondLive, Exit.void);
      Deferred.doneUnsafe(firstReleaseGate, Exit.void);
      tab.perform(runtime.dispose());
    }
  });
});
