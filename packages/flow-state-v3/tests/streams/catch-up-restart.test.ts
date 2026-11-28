import { Context, Deferred, Duration, Effect, Exit, Layer, Option, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vite-plus/test";
import { onEvidence } from "../../src/host/internals.ts";
import { buildRuntime, Host, tabClock, Evidence } from "../../src/host/internals.ts";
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
        digestKey: new Uint8Array(32),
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

  it("Streams I3, I8: a catch-up page whose delivery is refused ends the session Down once and leaves no settled call releasing", () => {
    const tab = tabClock(
      Host.of({
        hidden: () => false,
        onHidden: () => () => undefined,
        sessionSeed: "9".padStart(32, "0"),
        digestKey: new Uint8Array(32),
        freezeValues: true,
        workClock: Option.none(),
        report: () => undefined,
      }),
      0,
      () => {
        throw new Error("refused page loop did not settle");
      },
    );

    const PoisonDef = definition({
      id: "CatchUpRestart/Poison",
      states: ["READY"],
      events: {},
      internalEvents: { Got: { seq: Schema.Number }, Gap: {}, Err: { tag: Schema.String } },
      memory: { errs: Flow.initial(Schema.Array(Schema.String), []) },
      operations: ({ E }) => ({
        feed: contract.outcomes({
          fills: false,
          value: E.Got.from((v) => ({ seq: v.seq })),
          missed: { Unproven: E.Gap, Lost: E.Gap, Reset: E.Gap },
          failure: {
            Closed: E.Err.from(() => ({ tag: "Closed" })),
            Silent: E.Err.from(() => ({ tag: "Silent" })),
            Flapping: E.Err.from(() => ({ tag: "Flapping" })),
            Defect: E.Err.from(() => ({ tag: "Defect" })),
            Interrupted: E.Err.from(() => ({ tag: "Interrupted" })),
          },
        }),
      }),
    });

    const Poison = machine(PoisonDef, ({ S, O }) => ({
      default: S.READY,
      states: { READY: { activities: [O.feed.subscribe(() => ({ room: "r1" }))] } },
      on: {
        Got: {
          updateMemory: ({ event, memory }) => {
            // oxlint-disable-next-line lint-bomb/no-throw-in-core -- the app's handler refuses the page's item
            if (event.seq === 1) throw new Error("poison");

            return memory;
          },
        },
        Gap: {},
        Err: { updateMemory: ({ event, memory }) => ({ errs: [...memory.errs, event.tag] }) },
      },
    }));

    const layer = Layer.succeed(CatchPort, {
      open: () => Stream.succeed(Feed.live({ head: 1 })).pipe(Stream.concat(Stream.never)),
      catchUp: () =>
        Effect.succeed(Feed.done({ items: [{ seq: 1, text: "x" }], proof: "ok", through: 1 })),
    });

    const { runtime } = buildRuntime(
      { app: app({ id: "catch-up-poison", machines: { m: Poison } }), services: layer },
      tab.platform,
      () => undefined,
      Option.none(),
    );

    const overdue: Array<string> = [];

    const inspector = onEvidence(runtime, (ev) => {
      if (Evidence.$is("Issue")(ev) && ev.code === "ReleaseOverdue") overdue.push(ev.code);
    });

    try {
      tab.perform(runtime.ready());
      const actor = runtime.createActor(Poison, { input: {} });
      tab.settle();
      tab.perform(TestClock.adjust(Duration.seconds(6)));

      expect(Option.getOrThrow(actor.getSnapshot()).memory.errs).toEqual(["Defect"]);
      expect(overdue).toEqual([]);
    } finally {
      inspector.dispose();
      tab.perform(runtime.dispose());
    }
  });
});
