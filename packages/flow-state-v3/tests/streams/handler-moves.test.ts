import { Context, Deferred, Duration, Effect, Exit, Layer, Option, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vite-plus/test";
import { buildRuntime, Host, tabClock, Evidence } from "../../src/host/internals.ts";
import { Fake } from "../../src/host/testing/index.ts";
import { actorRef, app, definition, Feed, Flow, machine, stream } from "../../src/index.ts";

const RowItem = Schema.Struct({ seq: Schema.Number, text: Schema.String });

class MovePort extends Context.Service<
  MovePort,
  {
    readonly open: (
      from: Option.Option<number>,
    ) => Stream.Stream<typeof RowItem.Type | ReturnType<typeof Feed.live<number>>>;
    readonly catchUp: (
      from: Option.Option<number>,
    ) => Effect.Effect<ReturnType<typeof Feed.done<typeof RowItem.Type, number>>>;
  }
>()("test/Streams/HandlerMoves/Port") {}

const contract = stream({
  id: "HandlerMoves/Feed",
  input: { room: Schema.String },
  output: RowItem,
  key: ["room"],
  services: [MovePort],
  delivers: "every",
  position: "seq",
  subscribe: (_input, { from }) =>
    Stream.unwrap(Effect.map(MovePort, (p) => p.open(Option.fromUndefinedOr(from)))),
  catchUp: (_input, { from }) => MovePort.use((p) => p.catchUp(Option.fromUndefinedOr(from))),
});

const Def = definition({
  id: "HandlerMoves/Room",
  persist: true,
  states: [{ ON: ["P1", "P2", "P3", "AFTER"] }, "OFF"],
  events: { Back: {} },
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

type Move = "refetch" | "unplace";

// Each of P1..P3 takes one item; the item at `at` makes the move: a refetch, or leaving ON (an
// unplace) until a public Back places the stream again.
const refetchMachine = (at: 1 | 2 | 3) =>
  machine(Def, ({ S, O }) => ({
    default: S.ON,
    states: {
      ON: {
        default: S.ON.P1,
        activities: [O.feed.subscribe(() => ({ room: "r1" }))],
        states: {
          P1: {
            on: {
              Got:
                at === 1
                  ? {
                      target: S.ON.AFTER,
                      updateMemory: ({ event, memory }) => ({ seqs: [...memory.seqs, event.seq] }),
                      actions: [O.feed.refetch(() => ({ room: "r1" }))],
                    }
                  : {
                      target: S.ON.P2,
                      updateMemory: ({ event, memory }) => ({ seqs: [...memory.seqs, event.seq] }),
                    },
            },
          },
          P2: {
            on: {
              Got:
                at === 2
                  ? {
                      target: S.ON.AFTER,
                      updateMemory: ({ event, memory }) => ({ seqs: [...memory.seqs, event.seq] }),
                      actions: [O.feed.refetch(() => ({ room: "r1" }))],
                    }
                  : {
                      target: S.ON.P3,
                      updateMemory: ({ event, memory }) => ({ seqs: [...memory.seqs, event.seq] }),
                    },
            },
          },
          P3: {
            on: {
              Got:
                at === 3
                  ? {
                      target: S.ON.AFTER,
                      updateMemory: ({ event, memory }) => ({ seqs: [...memory.seqs, event.seq] }),
                      actions: [O.feed.refetch(() => ({ room: "r1" }))],
                    }
                  : {
                      target: S.ON.AFTER,
                      updateMemory: ({ event, memory }) => ({ seqs: [...memory.seqs, event.seq] }),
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
      OFF: { on: { Back: { target: S.ON.AFTER } } },
    },
    on: { Gap: {}, Err: {} },
  }));

const unplaceMachine = (at: 1 | 2 | 3) =>
  machine(Def, ({ S, O }) => ({
    default: S.ON,
    states: {
      ON: {
        default: S.ON.P1,
        activities: [O.feed.subscribe(() => ({ room: "r1" }))],
        states: {
          P1: {
            on: {
              Got:
                at === 1
                  ? {
                      target: S.OFF,
                      updateMemory: ({ event, memory }) => ({ seqs: [...memory.seqs, event.seq] }),
                    }
                  : {
                      target: S.ON.P2,
                      updateMemory: ({ event, memory }) => ({ seqs: [...memory.seqs, event.seq] }),
                    },
            },
          },
          P2: {
            on: {
              Got:
                at === 2
                  ? {
                      target: S.OFF,
                      updateMemory: ({ event, memory }) => ({ seqs: [...memory.seqs, event.seq] }),
                    }
                  : {
                      target: S.ON.P3,
                      updateMemory: ({ event, memory }) => ({ seqs: [...memory.seqs, event.seq] }),
                    },
            },
          },
          P3: {
            on: {
              Got:
                at === 3
                  ? {
                      target: S.OFF,
                      updateMemory: ({ event, memory }) => ({ seqs: [...memory.seqs, event.seq] }),
                    }
                  : {
                      target: S.ON.AFTER,
                      updateMemory: ({ event, memory }) => ({ seqs: [...memory.seqs, event.seq] }),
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
      OFF: { on: { Back: { target: S.ON.AFTER } } },
    },
    on: { Gap: {}, Err: {} },
  }));

const roomMachine = (move: Move, at: 1 | 2 | 3) =>
  move === "refetch" ? refetchMachine(at) : unplaceMachine(at);

const ITEMS = [1, 2, 3];

const after = (from: Option.Option<number>) =>
  ITEMS.filter((seq) => Option.match(from, { onNone: () => true, onSome: (at) => seq > at })).map(
    (seq) => ({ seq, text: "x" }),
  );

// Live: each connection proves at once and sends the items past its bookmark in one batch.
// Catch-up: each connection asks for repair, and the catch-up returns the items past `from`.
const runMove = (source: "live" | "catchUp", move: Move, at: 1 | 2 | 3, seed: string) => {
  const counts = { opens: 0, catchUps: 0 };

  const layer = Layer.succeed(MovePort, {
    open: (from) =>
      Stream.sync(() => {
        counts.opens += 1;

        return source === "live" ? Feed.live({ proof: "ok" }) : Feed.live({ head: 3 });
      }).pipe(
        Stream.concat(source === "live" ? Stream.fromIterable(after(from)) : Stream.empty),
        Stream.concat(Stream.never),
      ),
    catchUp: (from) =>
      Effect.sync(() => {
        counts.catchUps += 1;

        return Feed.done({ items: after(from), proof: "ok", through: 3 });
      }),
  });

  const M = roomMachine(move, at);

  const tab = tabClock(
    Host.of({
      hidden: () => false,
      onHidden: () => () => undefined,
      sessionSeed: seed.padStart(32, "0"),
      digestKey: new Uint8Array(32),
      freezeValues: true,
      workClock: Option.none(),
      report: () => undefined,
    }),
    0,
    () => {
      throw new Error("handler move loop did not settle");
    },
  );

  const { runtime } = buildRuntime(
    { app: app({ id: `handler-moves-${seed}`, machines: { m: M } }), services: layer },
    tab.platform,
    () => undefined,
    Option.none(),
  );

  tab.perform(runtime.ready());
  const actor = runtime.createActor(M, { input: {} });
  tab.settle();
  tab.perform(TestClock.adjust(Duration.millis(50)));

  if (move === "unplace") {
    actor.send(Def.E.Back());
    tab.settle();
    tab.perform(TestClock.adjust(Duration.millis(50)));
  }

  const seqs = Option.getOrThrow(actor.getSnapshot()).memory.seqs;
  tab.perform(runtime.dispose());

  return { counts, seqs };
};

const POSITIONS = [1, 2, 3] as const;
const delivered = (at: number) => ITEMS.filter((seq) => seq <= at);

describe("Streams R6, I4: a handler's move during one delivery step", () => {
  for (const source of ["live", "catchUp"] as const)
    for (const at of POSITIONS) {
      it(`Streams R6, I4: a refetch at item ${String(at)} of a ${source} batch delivers items 1..${String(at)} once on the old call, then the reopened stream delivers all three`, () => {
        const { counts, seqs } = runMove(source, "refetch", at, `r${source[0] ?? ""}${String(at)}`);

        expect(seqs).toEqual([...delivered(at), ...ITEMS]);
        expect(counts.opens).toBe(2);

        if (source === "catchUp") expect(counts.catchUps).toBe(2);
      });

      it(`Streams R6, I4, R11: an unplace at item ${String(at)} of a ${source} batch keeps that item's bookmark, so placing again delivers each item once`, () => {
        const { counts, seqs } = runMove(source, "unplace", at, `u${source[0] ?? ""}${String(at)}`);

        expect(seqs).toEqual(ITEMS);
        expect(counts.opens).toBe(2);
      });
    }

  it("Streams R6, I2: in a buffered replay, b1's handler refetches and b2 is never delivered on the old call", () => {
    const counts = { opens: 0 };
    const catchUpGate = Deferred.makeUnsafe<void>();

    const layer = Layer.succeed(MovePort, {
      open: () =>
        Stream.sync(() => {
          counts.opens += 1;

          return Feed.live({ head: 0 });
        }).pipe(
          Stream.concat(
            counts.opens === 0
              ? Stream.make({ seq: 1, text: "a" }, { seq: 2, text: "b" })
              : Stream.empty,
          ),
          Stream.concat(Stream.never),
        ),
      catchUp: () =>
        Effect.andThen(
          Deferred.await(catchUpGate),
          Effect.succeed(Feed.done({ items: [], proof: "ok", through: 0 })),
        ),
    });

    const M = roomMachine("refetch", 1);

    const tab = tabClock(
      Host.of({
        hidden: () => false,
        onHidden: () => () => undefined,
        sessionSeed: "f1".padStart(32, "0"),
        digestKey: new Uint8Array(32),
        freezeValues: true,
        workClock: Option.none(),
        report: () => undefined,
      }),
      0,
      () => {
        throw new Error("buffered replay loop did not settle");
      },
    );

    const { runtime } = buildRuntime(
      { app: app({ id: "handler-moves-buffered", machines: { m: M } }), services: layer },
      tab.platform,
      () => undefined,
      Option.none(),
    );

    tab.perform(runtime.ready());
    const actor = runtime.createActor(M, { input: {} });
    tab.settle();
    Deferred.doneUnsafe(catchUpGate, Exit.void);
    tab.settle();
    tab.perform(TestClock.adjust(Duration.millis(200)));

    const seqs = Option.getOrThrow(actor.getSnapshot()).memory.seqs;
    tab.perform(runtime.dispose());

    expect(counts.opens).toBe(2);
    expect(seqs).toEqual([1]);
  });

  it("Streams R6, R11: a handler's refetch, then a reload: the saved bookmark is the reopened stream's, so the reload delivers nothing twice", () => {
    const froms: Array<Option.Option<number>> = [];
    const store = Fake.storage.layer();
    const M = roomMachine("refetch", 2);
    const ref = actorRef(M, "room");

    const port = Layer.succeed(MovePort, {
      open: (from) =>
        Stream.sync(() => {
          froms.push(from);

          return Feed.live({ proof: "ok" });
        }).pipe(Stream.concat(Stream.fromIterable(after(from))), Stream.concat(Stream.never)),
      catchUp: () => Effect.succeed(Feed.done({ items: [], proof: "ok", through: 0 })),
    });

    const boot = () => {
      const tab = tabClock(
        Host.of({
          hidden: () => false,
          onHidden: () => () => undefined,
          sessionSeed: "rl".padStart(32, "0"),
          digestKey: new Uint8Array(32),
          freezeValues: true,
          workClock: Option.none(),
          report: () => undefined,
        }),
        0,
        () => {
          throw new Error("reload loop did not settle");
        },
      );

      const { runtime } = buildRuntime(
        {
          app: app({ id: "handler-moves-reload", machines: { m: M } }),
          services: Layer.merge(port, store),
          scope: "reload",
          persistence: { captureMs: 0 },
        },
        tab.platform,
        () => undefined,
        Option.none(),
      );

      tab.perform(runtime.ready());
      const actor = runtime.ensureActor(ref);
      tab.settle();
      tab.perform(TestClock.adjust(Duration.millis(50)));
      const seqs = Option.getOrThrow(actor.getSnapshot()).memory.seqs;
      tab.perform(runtime.dispose());

      return seqs;
    };

    expect(boot()).toEqual([1, 2, 1, 2, 3]);
    expect(boot()).toEqual([1, 2, 1, 2, 3]);
    expect(froms).toEqual([Option.none(), Option.none(), Option.some(3)]);
  });

  it("Streams I8, R11: a latest value whose turn is refused leaves no heard bookmark, so placing again delivers that value", () => {
    const opens = { count: 0 };

    class LatestPort extends Context.Service<
      LatestPort,
      { readonly open: () => Stream.Stream<{ readonly v: string } | Feed.Signal> }
    >()("test/Streams/HandlerMoves/LatestPort") {}

    const latest = stream({
      id: "HandlerMoves/Latest",
      input: { room: Schema.String },
      output: { v: Schema.String },
      key: ["room"],
      services: [LatestPort],
      delivers: "latest",
      subscribe: () => Stream.unwrap(Effect.map(LatestPort, (p) => p.open())),
    });

    const LatestDef = definition({
      id: "HandlerMoves/LatestRoom",
      states: ["ON", "OFF"],
      events: { Leave: {}, Back: {} },
      internalEvents: { Got: { v: Schema.String }, Err: {} },
      memory: {
        round: Flow.initial(Schema.Number, 0),
        seen: Flow.initial(Schema.Array(Schema.String), []),
      },
      operations: ({ E }) => ({
        feed: latest.outcomes({
          value: E.Got.from((x) => ({ v: x.v })),
          failure: {
            Closed: E.Err,
            Silent: E.Err,
            Flapping: E.Err,
            Defect: E.Err,
            Interrupted: E.Err,
          },
        }),
      }),
    });

    const M = machine(LatestDef, ({ S, O }) => ({
      default: S.ON,
      states: {
        ON: {
          activities: [O.feed.subscribe(() => ({ room: "r1" }))],
          on: { Leave: { target: S.OFF } },
        },
        OFF: {
          on: {
            Back: { target: S.ON, updateMemory: ({ memory }) => ({ round: memory.round + 1 }) },
          },
        },
      },
      on: {
        Got: {
          updateMemory: ({ event, memory }) => {
            // oxlint-disable-next-line lint-bomb/no-throw-in-core -- the app's handler refuses the first round's value
            if (memory.round === 0) throw new Error("poison");

            return { seen: [...memory.seen, event.v] };
          },
        },
        Err: {},
      },
    }));

    const layer = Layer.succeed(LatestPort, {
      open: () =>
        Stream.sync(() => {
          opens.count += 1;

          return Feed.live({ proof: "ok" });
        }).pipe(Stream.concat(Stream.make({ v: "a" })), Stream.concat(Stream.never)),
    });

    const tab = tabClock(
      Host.of({
        hidden: () => false,
        onHidden: () => () => undefined,
        sessionSeed: "lt".padStart(32, "0"),
        digestKey: new Uint8Array(32),
        freezeValues: true,
        workClock: Option.none(),
        report: () => undefined,
      }),
      0,
      () => {
        throw new Error("latest refusal loop did not settle");
      },
    );

    const { runtime } = buildRuntime(
      { app: app({ id: "handler-moves-latest", machines: { m: M } }), services: layer },
      tab.platform,
      () => undefined,
      Option.none(),
    );

    tab.perform(runtime.ready());
    const actor = runtime.createActor(M, { input: {} });
    tab.settle();
    actor.send(LatestDef.E.Leave());
    tab.settle();
    actor.send(LatestDef.E.Back());
    tab.settle();
    tab.perform(TestClock.adjust(Duration.seconds(6)));

    const seen = Option.getOrThrow(actor.getSnapshot()).memory.seen;
    tab.perform(runtime.dispose());

    expect(opens.count).toBe(2);
    expect(seen).toEqual(["a"]);
  });

  it("Streams I8, R6: a context consumer refusing its follow-up turn leaves the feed's accepted item accepted, so Off/On delivers each item once", () => {
    const froms: Array<Option.Option<number>> = [];

    const FeedDef = definition({
      id: "HandlerMoves/FollowFeed",
      states: ["ON", "OFF"],
      events: { Off: {}, On: {} },
      internalEvents: { Got: { seq: Schema.Number }, Gap: {}, Err: { tag: Schema.String } },
      memory: {
        last: Flow.initial(Schema.Number, 0),
        seqs: Flow.initial(Schema.Array(Schema.Number), []),
        errs: Flow.initial(Schema.Array(Schema.String), []),
      },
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

    const FeedM = machine(FeedDef, ({ S, O }) => ({
      default: S.ON,
      states: {
        ON: {
          activities: [O.feed.subscribe(() => ({ room: "r1" }))],
          on: { Off: { target: S.OFF } },
        },
        OFF: { on: { On: { target: S.ON } } },
      },
      on: {
        Got: {
          updateMemory: ({ event, memory }) => ({
            ...memory,
            last: event.seq,
            seqs: [...memory.seqs, event.seq],
          }),
        },
        Gap: {},
        Err: {
          updateMemory: ({ event, memory }) => ({ ...memory, errs: [...memory.errs, event.tag] }),
        },
      },
    }));

    const feedRef = actorRef(FeedM, "feed");

    const ConsDef = definition({
      id: "HandlerMoves/FollowConsumer",
      states: ["ON"],
      events: {},
      internalEvents: { Copy: { n: Schema.Number } },
      memory: { n: Flow.initial(Schema.Number, 0) },
      context: { up: Flow.context(FeedDef.M.last) },
    });

    const ConsM = machine(ConsDef, ({ S, E, C }) => ({
      default: S.ON,
      onContext: [C.up.change({ event: E.Copy.from((n) => ({ n })) })],
      on: {
        Copy: {
          updateMemory: ({ event }) => {
            // oxlint-disable-next-line lint-bomb/no-throw-in-core -- the consumer's handler refuses seq 2
            if (event.n === 2) throw new Error("consumer refuses 2");

            return { n: event.n };
          },
        },
      },
    }));

    const layer = Layer.succeed(MovePort, {
      open: (from) =>
        Stream.sync(() => {
          froms.push(from);

          return Feed.live({ proof: "ok" });
        }).pipe(Stream.concat(Stream.fromIterable(after(from))), Stream.concat(Stream.never)),
      catchUp: () => Effect.succeed(Feed.done({ items: [], proof: "ok", through: 0 })),
    });

    const tab = tabClock(
      Host.of({
        hidden: () => false,
        onHidden: () => () => undefined,
        sessionSeed: "fu".padStart(32, "0"),
        digestKey: new Uint8Array(32),
        freezeValues: true,
        workClock: Option.none(),
        report: () => undefined,
      }),
      0,
      () => {
        throw new Error("follow-up refusal loop did not settle");
      },
    );

    const { runtime } = buildRuntime(
      {
        app: app({
          id: "handler-moves-follow-up",
          machines: { feed: FeedM, cons: { machine: ConsM, context: { up: feedRef } } },
        }),
        services: layer,
      },
      tab.platform,
      () => undefined,
      Option.none(),
    );

    tab.perform(runtime.ready());
    runtime.ensureActor(actorRef(ConsM, "cons"));
    const feed = runtime.ensureActor(feedRef);
    tab.settle();
    tab.perform(TestClock.adjust(Duration.millis(50)));
    const mid = Option.getOrThrow(feed.getSnapshot()).memory;
    feed.send(FeedDef.E.Off());
    tab.settle();
    feed.send(FeedDef.E.On());
    tab.settle();
    tab.perform(TestClock.adjust(Duration.millis(50)));
    const end = Option.getOrThrow(feed.getSnapshot()).memory;
    tab.perform(runtime.dispose());

    expect(mid.errs).toEqual([]);
    expect(mid.seqs).toEqual(ITEMS);
    expect(end.seqs).toEqual(ITEMS);
    expect(froms).toEqual([Option.none(), Option.some(3)]);
  });

  it("Streams I6, R6: a proof mid-repair delivers the buffered items past the bookmark in order, drops the rest, then is Live", () => {
    const ProofDef = definition({
      id: "HandlerMoves/ProofRoom",
      states: ["ON"],
      events: {},
      internalEvents: { Got: { seq: Schema.Number }, Gap: {}, Err: {} },
      memory: { seqs: Flow.initial(Schema.Array(Schema.Number), []) },
      operations: ({ E }) => ({
        feed: contract.outcomes({
          fills: false,
          value: E.Got.from((v) => ({ seq: v.seq })),
          missed: { Unproven: E.Gap, Lost: E.Gap, Reset: E.Gap },
          failure: {
            Closed: E.Err,
            Silent: E.Err,
            Flapping: E.Err,
            Defect: E.Err,
            Interrupted: E.Err,
          },
        }),
      }),
    });

    const M = machine(ProofDef, ({ S, O }) => ({
      default: S.ON,
      states: { ON: { activities: [O.feed.subscribe(() => ({ room: "r1" }))] } },
      on: {
        Got: { updateMemory: ({ event, memory }) => ({ seqs: [...memory.seqs, event.seq] }) },
        Gap: {},
        Err: {},
      },
    }));

    const row = (seq: number) => ({ seq, text: "x" });

    const layer = Layer.succeed(MovePort, {
      open: () =>
        Stream.make<ReadonlyArray<typeof RowItem.Type | ReturnType<typeof Feed.live<number>>>>(
          Feed.live({ proof: "ok" }),
          row(6),
          Feed.live({ head: 9 }),
          row(6),
          row(7),
          row(8),
          Feed.live({ proof: "ok" }),
        ).pipe(Stream.concat(Stream.never)),
      catchUp: () => Effect.never,
    });

    const tab = tabClock(
      Host.of({
        hidden: () => false,
        onHidden: () => () => undefined,
        sessionSeed: "pm".padStart(32, "0"),
        digestKey: new Uint8Array(32),
        freezeValues: true,
        workClock: Option.none(),
        report: () => undefined,
      }),
      0,
      () => {
        throw new Error("proof mid-repair loop did not settle");
      },
    );

    const { runtime } = buildRuntime(
      { app: app({ id: "handler-moves-proof", machines: { m: M } }), services: layer },
      tab.platform,
      () => undefined,
      Option.none(),
    );

    tab.perform(runtime.ready());
    const actor = runtime.createActor(M, { input: {} });
    tab.settle();
    tab.perform(TestClock.adjust(Duration.millis(50)));
    const snap = Option.getOrThrow(actor.getSnapshot());

    const connection = Option.map(
      ProofDef.O.feed.get(snap.operations, { room: "r1" }),
      (c) => c.connection,
    );

    tab.perform(runtime.dispose());

    expect(snap.memory.seqs).toEqual([6, 7, 8]);
    expect(connection).toEqual(Option.some("Live"));
  });

  const runRepairSignals = (
    seed: string,
    open: () => Stream.Stream<typeof RowItem.Type | ReturnType<typeof Feed.live<number>>>,
    catchUp: (
      from: Option.Option<number>,
    ) => Effect.Effect<ReturnType<typeof Feed.done<typeof RowItem.Type, number>>>,
  ) => {
    const SignalDef = definition({
      id: "HandlerMoves/SignalRoom",
      states: ["ON"],
      events: {},
      internalEvents: { Got: { seq: Schema.Number }, Gap: {}, Err: {} },
      memory: { seqs: Flow.initial(Schema.Array(Schema.Number), []) },
      operations: ({ E }) => ({
        feed: contract.outcomes({
          fills: false,
          value: E.Got.from((v) => ({ seq: v.seq })),
          missed: { Unproven: E.Gap, Lost: E.Gap, Reset: E.Gap },
          failure: {
            Closed: E.Err,
            Silent: E.Err,
            Flapping: E.Err,
            Defect: E.Err,
            Interrupted: E.Err,
          },
        }),
      }),
    });

    const M = machine(SignalDef, ({ S, O }) => ({
      default: S.ON,
      states: { ON: { activities: [O.feed.subscribe(() => ({ room: "r1" }))] } },
      on: {
        Got: { updateMemory: ({ event, memory }) => ({ seqs: [...memory.seqs, event.seq] }) },
        Gap: {},
        Err: {},
      },
    }));

    const tab = tabClock(
      Host.of({
        hidden: () => false,
        onHidden: () => () => undefined,
        sessionSeed: seed.padStart(32, "0"),
        digestKey: new Uint8Array(32),
        freezeValues: true,
        workClock: Option.none(),
        report: () => undefined,
      }),
      0,
      () => {
        throw new Error("repair signal loop did not settle");
      },
    );

    const { runtime } = buildRuntime(
      {
        app: app({ id: `handler-moves-${seed}`, machines: { m: M } }),
        services: Layer.succeed(MovePort, { open: () => open(), catchUp }),
      },
      tab.platform,
      () => undefined,
      Option.none(),
    );

    tab.perform(runtime.ready());
    const actor = runtime.createActor(M, { input: {} });
    tab.settle();
    tab.perform(TestClock.adjust(Duration.millis(50)));
    const snap = Option.getOrThrow(actor.getSnapshot());

    const connection = Option.map(
      SignalDef.O.feed.get(snap.operations, { room: "r1" }),
      (c) => c.connection,
    );

    tab.perform(runtime.dispose());

    return { seqs: snap.memory.seqs, connection };
  };

  it("Streams I6, R6: a restartAt mid-repair delivers the buffered items past the restart position, then is Live", () => {
    const row = (seq: number) => ({ seq, text: "x" });

    const { seqs, connection } = runRepairSignals(
      "ra",
      () =>
        Stream.make<ReadonlyArray<typeof RowItem.Type | ReturnType<typeof Feed.live<number>>>>(
          Feed.live({ proof: "ok" }),
          row(4),
          Feed.live({ head: 9 }),
          row(5),
          row(6),
          row(7),
          Feed.live({ restartAt: 6 }),
        ).pipe(Stream.concat(Stream.never)),
      () => Effect.never,
    );

    expect(seqs).toEqual([4, 7]);
    expect(connection).toEqual(Option.some("Live"));
  });

  it("Streams I6, R6: a proof mid-repair over an overflowed buffer repairs again, so every item is delivered once", () => {
    const total = 1030;
    const all = Array.from({ length: total }, (_, i) => i + 1);
    const row = (seq: number) => ({ seq, text: "x" });
    const catchUps = { count: 0 };

    const { seqs, connection } = runRepairSignals(
      "ov",
      () =>
        Stream.make<ReadonlyArray<typeof RowItem.Type | ReturnType<typeof Feed.live<number>>>>(
          Feed.live({ head: total }),
        ).pipe(
          Stream.concat(Stream.fromIterable(all.map(row))),
          Stream.concat(Stream.make(Feed.live({ proof: "ok" }))),
          Stream.concat(Stream.never),
        ),
      (from) =>
        Effect.suspend(() => {
          catchUps.count += 1;

          return catchUps.count === 1
            ? Effect.never
            : Effect.succeed(
                Feed.done({
                  items: all
                    .filter((seq) =>
                      Option.match(from, { onNone: () => true, onSome: (at) => seq > at }),
                    )
                    .map(row),
                  proof: "ok",
                  through: total,
                }),
              );
        }),
    );

    expect(seqs).toEqual(all);
    expect(connection).toEqual(Option.some("Live"));
  });

  it("Streams I6, R6: a restartAt mid-repair over an overflowed buffer repairs from the old bookmark, so every item is delivered once", () => {
    const total = 1030;
    const all = Array.from({ length: total }, (_, i) => i + 1);
    const row = (seq: number) => ({ seq, text: "x" });
    const catchUps = { count: 0 };

    const { seqs, connection } = runRepairSignals(
      "or",
      () =>
        Stream.make<ReadonlyArray<typeof RowItem.Type | ReturnType<typeof Feed.live<number>>>>(
          Feed.live({ head: total }),
        ).pipe(
          Stream.concat(Stream.fromIterable(all.map(row))),
          Stream.concat(Stream.make(Feed.live({ restartAt: 1025 }))),
          Stream.concat(Stream.never),
        ),
      (from) =>
        Effect.suspend(() => {
          catchUps.count += 1;

          return catchUps.count === 1
            ? Effect.never
            : Effect.succeed(
                Feed.done({
                  items: all
                    .filter((seq) =>
                      Option.match(from, { onNone: () => true, onSome: (at) => seq > at }),
                    )
                    .map(row),
                  proof: "ok",
                  through: total,
                }),
              );
        }),
    );

    expect(seqs).toEqual(all);
    expect(connection).toEqual(Option.some("Live"));
  });

  it.fails("Streams I4, R6: a handler's refetch that cuts a catch-up page short records the buffered live items as discarded too", () => {
    const discarded: Array<number> = [];
    const opens = { count: 0 };
    const catchUpGate = Deferred.makeUnsafe<void>();

    const layer = Layer.succeed(MovePort, {
      open: () =>
        Stream.sync(() => {
          opens.count += 1;

          return Feed.live({ head: 3 });
        }).pipe(
          Stream.concat(
            opens.count === 0
              ? Stream.make({ seq: 4, text: "d" }, { seq: 5, text: "e" })
              : Stream.empty,
          ),
          Stream.concat(Stream.never),
        ),
      catchUp: (from) =>
        Effect.andThen(
          Deferred.await(catchUpGate),
          Effect.succeed(Feed.done({ items: after(from), proof: "ok", through: 3 })),
        ),
    });

    const M = roomMachine("refetch", 1);

    const tab = tabClock(
      Host.of({
        hidden: () => false,
        onHidden: () => () => undefined,
        sessionSeed: "cp".padStart(32, "0"),
        digestKey: new Uint8Array(32),
        freezeValues: true,
        workClock: Option.none(),
        report: () => undefined,
      }),
      0,
      () => {
        throw new Error("cut page loop did not settle");
      },
    );

    const { runtime } = buildRuntime(
      { app: app({ id: "handler-moves-cut-page", machines: { m: M } }), services: layer },
      tab.platform,
      (evidence) => {
        for (const e of evidence)
          if (Evidence.$is("DiscardedOnRelease")(e)) discarded.push(e.count);
      },
      Option.none(),
    );

    tab.perform(runtime.ready());
    runtime.createActor(M, { input: {} });
    tab.settle();
    Deferred.doneUnsafe(catchUpGate, Exit.void);
    tab.settle();
    tab.perform(TestClock.adjust(Duration.millis(200)));
    tab.perform(runtime.dispose());

    expect(discarded.reduce((sum, n) => sum + n, 0)).toBe(4);
  });
});
