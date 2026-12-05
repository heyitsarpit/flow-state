import { Context, Duration, Effect, Layer, Option, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vite-plus/test";
import { buildRuntime, Host, tabClock } from "../../src/host/internals.ts";
import { app, definition, Feed, Flow, machine, stream } from "../../src/index.ts";

const RowItem = Schema.Struct({ seq: Schema.Number, text: Schema.String });

class FeedPort extends Context.Service<
  FeedPort,
  {
    readonly open: () => Stream.Stream<typeof RowItem.Type | ReturnType<typeof Feed.live<number>>>;
    readonly catchUp: () => Effect.Effect<
      ReturnType<typeof Feed.done<typeof RowItem.Type, number>>
    >;
  }
>()("test/Streams/RefetchInHandler/Port") {}

const contract = stream({
  id: "RefetchInHandler/Feed",
  input: { room: Schema.String },
  output: RowItem,
  key: ["room"],
  services: [FeedPort],
  delivers: "every",
  position: "seq",
  reconnect: {
    schedule: { base: Duration.millis(20), factor: 1, max: Duration.millis(50), attempts: 2 },
  },
  idleTime: Duration.seconds(10),
  subscribe: () => Stream.unwrap(Effect.map(FeedPort, (p) => p.open())),
  catchUp: () => FeedPort.use((p) => p.catchUp()),
});

const Def = definition({
  id: "RefetchInHandler/Room",
  states: [{ ON: ["FIRST", "AFTER"] }],
  events: {},
  internalEvents: { Got: { seq: Schema.Number }, Gap: {}, Err: {} },
  memory: { seqs: Flow.initial(Schema.Array(Schema.Number), []) },
  operations: ({ E }) => ({
    feed: contract.outcomes({
      fills: false,
      value: E.Got.from((v) => ({ seq: v.seq })),
      missed: { Unproven: E.Gap, Lost: E.Gap, Reset: E.Gap },
      failure: { Closed: E.Err, Silent: E.Err, Flapping: E.Err, Defect: E.Err, Interrupted: E.Err },
    }),
  }),
});

// The first item refetches once; every item is recorded.
const M = machine(Def, ({ S, O }) => ({
  default: S.ON,
  states: {
    ON: {
      default: S.ON.FIRST,
      activities: [O.feed.subscribe(() => ({ room: "r1" }))],
      states: {
        FIRST: {
          on: {
            Got: {
              target: S.ON.AFTER,
              updateMemory: ({ event, memory }) => ({ seqs: [...memory.seqs, event.seq] }),
              actions: [O.feed.refetch(() => ({ room: "r1" }))],
            },
          },
        },
        AFTER: {
          on: {
            Got: { updateMemory: ({ event, memory }) => ({ seqs: [...memory.seqs, event.seq] }) },
          },
        },
      },
    },
  },
  on: { Gap: {}, Err: {} },
}));

const run = (head: boolean) => {
  const counts = { opens: 0, catchUps: 0 };

  const layer = Layer.succeed(FeedPort, {
    open: () =>
      Stream.sync(() => {
        counts.opens += 1;

        return head ? Feed.live({ head: 2 }) : Feed.live({ proof: "ok" });
      }).pipe(
        Stream.concat(
          head ? Stream.empty : Stream.make({ seq: 1, text: "x" }, { seq: 2, text: "y" }),
        ),
        Stream.concat(Stream.never),
      ),
    catchUp: () =>
      Effect.sync(() => {
        counts.catchUps += 1;

        return Feed.done({
          items: [
            { seq: 1, text: "x" },
            { seq: 2, text: "y" },
          ],
          proof: "ok",
          through: 2,
        });
      }),
  });

  const tab = tabClock(
    Host.of({
      hidden: () => false,
      onHidden: () => () => undefined,
      sessionSeed: (head ? "d" : "e").padStart(32, "0"),
      digestKey: new Uint8Array(32),
      freezeValues: true,
      workClock: Option.none(),
      report: () => undefined,
    }),
    0,
    () => {
      throw new Error("refetch loop did not settle");
    },
  );

  const { runtime } = buildRuntime(
    { app: app({ id: "refetch-in-handler", machines: { m: M } }), services: layer },
    tab.platform,
    () => undefined,
    Option.none(),
  );

  tab.perform(runtime.ready());
  const actor = runtime.createActor(M, { input: {} });
  tab.settle();
  tab.perform(TestClock.adjust(Duration.millis(200)));

  const snap = Option.getOrThrow(actor.getSnapshot());
  tab.perform(runtime.dispose());

  return { counts, seqs: snap.memory.seqs };
};

describe("Streams R6: O.x.refetch from an outcome handler", () => {
  it("Streams R6: a refetch in a live item's handler reopens the stream, and the reopened stream delivers again", () => {
    const { counts, seqs } = run(false);

    expect(counts.opens).toBe(2);
    expect(seqs).toEqual([1, 1, 2]);
  });

  it("Streams R6, I2: a refetch in a catch-up item's handler reopens the stream and runs a fresh catch-up", () => {
    const { counts, seqs } = run(true);

    expect(counts.opens).toBe(2);
    expect(counts.catchUps).toBe(2);
    expect(seqs).toEqual([1, 1, 2]);
  });
});
