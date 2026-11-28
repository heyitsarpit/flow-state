import {
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Predicate,
  Schema,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vite-plus/test";
import { runRules } from "../../fixtures/rules.ts";
import { onEvidence } from "../../src/host/internals.ts";
import { Evidence } from "../../src/host/internals.ts";
import { layerIndexedDb } from "../../src/host/persistence.ts";
import { Fake, Story } from "../../src/host/testing/index.ts";
import {
  actorRef,
  app,
  definition,
  deny,
  Flow,
  machine,
  RuntimeDefaults,
  runtimeSetup,
} from "../../src/index.ts";

const RowItem = Schema.Struct({ seq: Schema.Number, text: Schema.String });

const buildCatchUpFeed = async (idleSeconds: number, reconnect: boolean) => {
  const { Feed, stream } = await import("../../src/index.ts");

  const reconnectPair = reconnect
    ? {
        reconnect: {
          schedule: {
            base: Duration.millis(100),
            factor: 2,
            max: Duration.seconds(1),
            attempts: 2,
          },
        },
        idleTime: Duration.seconds(idleSeconds),
      }
    : {};

  return {
    Feed,
    contract: stream({
      id: "Fsm/Feed",
      input: { room: Schema.String },
      output: RowItem,
      key: ["room"],
      services: [],
      delivers: "every",
      position: "seq",
      ...reconnectPair,
      subscribe: () => {
        throw new Error("Story uses Fake.stream");
      },
      catchUp: () => {
        throw new Error("Story uses Fake.stream");
      },
    }),
  };
};

const buildFeed = async (
  config: {
    readonly id: string;
    readonly withCatchUp: false;
    readonly idleSeconds: number;
    readonly reconnect: boolean;
  } = { id: "Fsm/Feed", withCatchUp: false, idleSeconds: 5, reconnect: true },
) => {
  const { Feed, stream } = await import("../../src/index.ts");

  const reconnectPair = config.reconnect
    ? {
        reconnect: {
          schedule: {
            base: Duration.millis(100),
            factor: 2,
            max: Duration.seconds(1),
            attempts: 2,
          },
        },
        idleTime: Duration.seconds(config.idleSeconds),
      }
    : {};

  return {
    Feed,
    contract: stream({
      id: config.id,
      input: { room: Schema.String },
      output: RowItem,
      key: ["room"],
      services: [],
      delivers: "every",
      position: "seq",
      ...reconnectPair,
      subscribe: () => {
        throw new Error("Story uses Fake.stream");
      },
    }),
  };
};

describe("Streams R3, R6, I1, I2, I6, T1: Connecting -> Live / Repairing / Waiting and bounded-depth FSM oracle", () => {
  it("Streams R3, I6: Repairing buffers live items while catchUp runs More -> Done, delivers through watermark, then drains buffered items > through", async () => {
    const { Feed, contract } = await buildCatchUpFeed(5, true);

    const fake = Fake.stream(contract);

    const Def = definition({
      id: "Fsm/RepairMachine",
      persist: true,
      states: ["READY"],
      events: {},
      internalEvents: {
        Got: { seq: Schema.Number, text: Schema.String },
        Page: { items: Schema.Array(RowItem) },
        Gap: { kind: Schema.String },
        Err: { kind: Schema.String },
      },
      memory: {
        room: Flow.input(Schema.String),
        log: Flow.initial(Schema.Array(Schema.Number), []),
        gaps: Flow.initial(Schema.Array(Schema.String), []),
      },
      operations: ({ E }) => ({
        feed: contract.outcomes({
          fills: "log",
          value: E.Got.from((v) => ({ seq: v.seq, text: v.text })),
          pages: E.Page.from((items) => ({ items })),
          missed: {
            Unproven: E.Gap.from(() => ({ kind: "Unproven" })),
            Lost: E.Gap.from(() => ({ kind: "Lost" })),
            Reset: E.Gap.from(() => ({ kind: "Reset" })),
          },
          failure: {
            Closed: E.Err.from(() => ({ kind: "Closed" })),
            Silent: E.Err.from(() => ({ kind: "Silent" })),
            Flapping: E.Err.from(() => ({ kind: "Flapping" })),
            Defect: E.Err.from(() => ({ kind: "Defect" })),
            Interrupted: E.Err.from(() => ({ kind: "Interrupted" })),
          },
        }),
      }),
    });

    const M = machine(Def, ({ S, O }) => ({
      default: S.READY,
      states: {
        READY: { activities: [O.feed.subscribe(({ memory }) => ({ room: memory.room }))] },
      },
      on: {
        Got: { updateMemory: ({ event, memory }) => ({ log: [...memory.log, event.seq] }) },
        Page: {
          updateMemory: ({ event, memory }) => ({
            log: [...memory.log, ...event.items.map((item) => item.seq)],
          }),
        },
        Gap: { updateMemory: ({ event, memory }) => ({ gaps: [...memory.gaps, event.kind] }) },
        Err: {},
      },
    }));

    const ref = actorRef(M, { room: "r1" });

    const run = await Story.app(
      runtimeSetup({ app: app({ id: "repair-order", machines: { m: M } }) }),
      {
        id: "streams/repairing-buffer-dedupe",
        fixtures: [fake.layer()],
        runRules,
      },
    )
      .ensure(ref)
      .world(fake.live({ room: "r1" }, { head: 4 }))
      .world(fake.emit({ room: "r1" }, { seq: 3, text: "dup" }, { seq: 5, text: "live-after" }))
      .checkpoint("during-repair")
      .world(
        fake.catchUpPage(
          { room: "r1" },
          Feed.more({
            items: [
              { seq: 1, text: "p1" },
              { seq: 2, text: "p2" },
            ],
            next: "c2",
            through: 2,
          }),
        ),
      )
      .world(
        fake.catchUpPage(
          { room: "r1" },
          Feed.done({
            items: [
              { seq: 3, text: "p3" },
              { seq: 4, text: "p4" },
            ],
            proof: "ok",
            through: 4,
          }),
        ),
      )
      .run();

    expect(
      Def.O.feed.get(run.checkpoints["during-repair"].read(ref)!.operations, { room: "r1" }),
    ).toEqual(Option.some(expect.objectContaining({ connection: "Repairing", catchingUp: true })));
    expect(run.end.read(ref)?.memory.log).toEqual([1, 2, 3, 4, 5]);
    expect(run.end.read(ref)?.memory.gaps).toEqual([]);
  });

  it("Streams R3, R6, I2: Waiting waits until ALL predecessor releasingCalls settle across Reconnect and preserves reconnectAttempt into Connecting -> Flapping", async () => {
    const { Feed, stream } = await import("../../src/index.ts");
    const { buildRuntime, Host, tabClock } = await import("../../src/host/internals.ts");

    class WaitingErr extends Schema.TaggedError<WaitingErr>()("WaitingErr", {}) {}

    class WaitingPort extends Context.Service<
      WaitingPort,
      {
        readonly open: (
          attempt: number,
        ) => Stream.Stream<typeof RowItem.Type | ReturnType<typeof Feed.live<number>>, WaitingErr>;
        readonly catchUp: () => Effect.Effect<
          ReturnType<typeof Feed.done<typeof RowItem.Type, number>>,
          WaitingErr
        >;
      }
    >()("test/Streams/Fsm/WaitingPort") {}

    const contract = stream({
      id: "Fsm/WaitingPortStream",
      input: { room: Schema.String },
      output: RowItem,
      key: ["room"],
      services: [WaitingPort],
      delivers: "every",
      position: "seq",
      reconnect: {
        schedule: { base: Duration.millis(20), factor: 1, max: Duration.millis(50), attempts: 2 },
      },
      idleTime: Duration.seconds(10),
      subscribe: (_input, { attempt }) =>
        Stream.unwrap(Effect.map(WaitingPort, (p) => p.open(attempt))),
      catchUp: () => WaitingPort.use((p) => p.catchUp()),
    });

    const Def = definition({
      id: "Fsm/WaitingSet",
      states: ["READY"],
      events: {},
      internalEvents: { Got: { seq: Schema.Number }, Gap: {}, Err: { tag: Schema.String } },
      memory: {
        seqs: Flow.initial(Schema.Array(Schema.Number), []),
        errors: Flow.initial(Schema.Array(Schema.String), []),
      },
      operations: ({ E }) => ({
        feed: contract.outcomes({
          fills: "seqs",
          value: E.Got.from((v) => ({ seq: v.seq })),
          missed: { Unproven: E.Gap, Lost: E.Gap, Reset: E.Gap },
          failure: {
            WaitingErr: E.Err.from(() => ({ tag: "WaitingErr" })),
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
        Got: { updateMemory: ({ event, memory }) => ({ seqs: [...memory.seqs, event.seq] }) },
        Gap: {},
        Err: { updateMemory: ({ event, memory }) => ({ errors: [...memory.errors, event.tag] }) },
      },
    }));

    const triggerCall1Fail = Deferred.makeUnsafe<void>();
    const call1ReleaseGate = Deferred.makeUnsafe<void>();
    const catchUp1Started = Deferred.makeUnsafe<void>();
    const catchUp1ReleaseGate = Deferred.makeUnsafe<void>();
    const openedAttempts: Array<number> = [];

    const waitingLayer = Layer.succeed(WaitingPort, {
      open: (attempt) => {
        openedAttempts.push(attempt);

        if (attempt === 0) {
          return Stream.fail(new WaitingErr());
        }

        if (attempt === 1) {
          return Stream.unwrap(
            Effect.acquireRelease(
              Effect.succeed(
                Stream.concat(
                  Stream.succeed(Feed.live({ head: 2 })),
                  Stream.unwrap(
                    Effect.as(Deferred.await(triggerCall1Fail), Stream.fail(new WaitingErr())),
                  ),
                ),
              ),
              () => Effect.uninterruptible(Deferred.await(call1ReleaseGate)),
            ),
          );
        }

        return Stream.concat(
          Stream.succeed(Feed.live({ proof: "ok" })),
          Stream.fail(new WaitingErr()),
        );
      },
      catchUp: () =>
        Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            Deferred.doneUnsafe(catchUp1Started, Exit.void);

            return yield* restore(Effect.never).pipe(
              Effect.onInterrupt(() => Deferred.await(catchUp1ReleaseGate)),
              Effect.as(Feed.done({ items: [], proof: "ok", through: 0 })),
            );
          }),
        ),
    });

    const tab = tabClock(
      Host.of({
        hidden: () => false,
        onHidden: () => () => undefined,
        sessionSeed: "1".padStart(32, "0"),
        digestKey: new Uint8Array(32),
        freezeValues: true,
        workClock: Option.none(),
        report: () => undefined,
      }),
      0,
      () => {
        // oxlint-disable-next-line lint-bomb/no-throw-in-core -- fails test cleanly if TestClock drain loops
        throw new Error("waiting test loop did not settle");
      },
    );

    const { runtime } = buildRuntime(
      { app: app({ id: "waiting-multi", machines: { m: M } }), services: waitingLayer },
      tab.platform,
      () => undefined,
      Option.none(),
    );

    try {
      tab.perform(runtime.ready());
      const actor = runtime.createActor(M, { input: {} });

      tab.settle();
      expect(openedAttempts).toEqual([0]);

      tab.perform(TestClock.adjust(Duration.millis(50)));
      tab.perform(Deferred.await(catchUp1Started));
      expect(openedAttempts).toEqual([0, 1]);
      expect(
        Option.map(actor.getSnapshot(), (s) => Def.O.feed.get(s.operations, { room: "r1" })),
      ).toEqual(Option.some(Option.some(expect.objectContaining({ connection: "Repairing" }))));

      Deferred.doneUnsafe(triggerCall1Fail, Exit.void);
      tab.settle();
      tab.perform(TestClock.adjust(Duration.millis(50)));

      expect(openedAttempts).toEqual([0, 1]);
      expect(
        Option.map(actor.getSnapshot(), (s) => Def.O.feed.get(s.operations, { room: "r1" })),
      ).toEqual(Option.some(Option.some(expect.objectContaining({ connection: "Waiting" }))));

      Deferred.doneUnsafe(catchUp1ReleaseGate, Exit.void);
      tab.settle();

      expect(openedAttempts).toEqual([0, 1]);
      expect(
        Option.map(actor.getSnapshot(), (s) => Def.O.feed.get(s.operations, { room: "r1" })),
      ).toEqual(Option.some(Option.some(expect.objectContaining({ connection: "Waiting" }))));

      Deferred.doneUnsafe(call1ReleaseGate, Exit.void);
      tab.settle();

      expect(openedAttempts).toEqual([0, 1, 2]);
      const endSnap = Option.getOrThrow(actor.getSnapshot());

      expect(endSnap.memory.errors).toContain("Flapping");
      expect(endSnap.memory.errors).not.toContain("Interrupted");
    } finally {
      Deferred.doneUnsafe(triggerCall1Fail, Exit.void);
      Deferred.doneUnsafe(catchUp1ReleaseGate, Exit.void);
      Deferred.doneUnsafe(call1ReleaseGate, Exit.void);
      tab.perform(runtime.dispose());
    }
  });

  it("Streams R3, I6: Feed.ping keeps Connecting, Feed.live({ restartAt }) resets cursor + emits Unproven, and Repairing Feed.gone recovers to Live with missed.Lost", async () => {
    const { Feed, contract } = await buildCatchUpFeed(5, false);

    const fake = Fake.stream(contract);

    const Def = definition({
      id: "Fsm/PingRestartGone",
      persist: true,
      states: ["READY"],
      events: {},
      internalEvents: { Got: { seq: Schema.Number }, Gap: { kind: Schema.String }, Err: {} },
      memory: {
        seqs: Flow.initial(Schema.Array(Schema.Number), []),
        gaps: Flow.initial(Schema.Array(Schema.String), []),
      },
      operations: ({ E }) => ({
        feed: contract.outcomes({
          fills: "seqs",
          value: E.Got.from((v) => ({ seq: v.seq })),
          missed: {
            Unproven: E.Gap.from(() => ({ kind: "Unproven" })),
            Lost: E.Gap.from(() => ({ kind: "Lost" })),
            Reset: E.Gap.from(() => ({ kind: "Reset" })),
          },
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

    const M = machine(Def, ({ S, O }) => ({
      default: S.READY,
      states: { READY: { activities: [O.feed.subscribe(() => ({ room: "pg" }))] } },
      on: {
        Got: { updateMemory: ({ event, memory }) => ({ seqs: [...memory.seqs, event.seq] }) },
        Gap: { updateMemory: ({ event, memory }) => ({ gaps: [...memory.gaps, event.kind] }) },
        Err: {},
      },
    }));

    const ref = actorRef(M, "pg");

    const run = await Story.app(
      runtimeSetup({ app: app({ id: "ping-restart-gone", machines: { m: M } }) }),
      { id: "streams/ping-restart-gone", fixtures: [fake.layer()], runRules },
    )
      .ensure(ref)
      .world(fake.ping({ room: "pg" }))
      .checkpoint("after-ping-still-connecting")
      .world(fake.live({ room: "pg" }, { head: 5 }))
      .world(fake.emit({ room: "pg" }, { seq: 6, text: "tail" }))
      .world(
        fake.catchUpPage(
          { room: "pg" },
          Feed.gone({ reason: "compacted", items: [{ seq: 5, text: "last-kept" }], through: 5 }),
        ),
      )
      .world(fake.live({ room: "pg" }, { restartAt: 10 }))
      .run();

    expect(
      Def.O.feed.get(run.checkpoints["after-ping-still-connecting"].read(ref)!.operations, {
        room: "pg",
      }),
    ).toEqual(Option.some(expect.objectContaining({ connection: "Connecting" })));
    expect(run.end.read(ref)?.memory.seqs).toEqual([5, 6]);
    expect(run.end.read(ref)?.memory.gaps).toEqual(["Lost", "Unproven"]);
  });
});

describe("Streams R7, R8, I3, I4, I8, I9, I10: Silent, Flapping, Closed, ReleaseOverdue, and Refused", () => {
  it("Streams R8, I9: idleTime triggers silent Reconnecting first; zero-data Live exhausts to Silent with zero alarms in Flapping; network online reopens Flapping via ConnectionRestored; Feed.down w/o reconnect -> Closed", async () => {
    const { contract: reconn } = await buildFeed({
      id: "Fsm/FeedReconn",
      withCatchUp: false,
      idleSeconds: 5,
      reconnect: true,
    });

    const { contract: noReconn } = await buildFeed({
      id: "Fsm/FeedNoR",
      withCatchUp: false,
      idleSeconds: 5,
      reconnect: false,
    });

    const fakeReconn = Fake.stream(reconn);
    const fakeNoReconn = Fake.stream(noReconn);

    const Def = definition({
      id: "Fsm/Errors",
      states: ["READY"],
      events: {},
      internalEvents: { Got: { text: Schema.String }, Gap: {}, Fail: { tag: Schema.String } },
      memory: {
        failures: Flow.initial(Schema.Array(Schema.String), []),
        received: Flow.initial(Schema.Array(Schema.String), []),
      },
      operations: ({ E }) => ({
        sil: reconn.outcomes({
          fills: false,
          value: E.Got.from((i) => ({ text: i.text })),
          missed: { Unproven: E.Gap, Lost: E.Gap, Reset: E.Gap },
          failure: {
            Closed: E.Fail.from(() => ({ tag: "Closed" })),
            Silent: E.Fail.from(() => ({ tag: "Silent" })),
            Flapping: E.Fail.from(() => ({ tag: "Flapping" })),
            Defect: E.Fail.from(() => ({ tag: "Defect" })),
            Interrupted: E.Fail.from(() => ({ tag: "Interrupted" })),
          },
        }),
        noR: noReconn.outcomes({
          fills: false,
          value: E.Got.from((i) => ({ text: i.text })),
          missed: { Unproven: E.Gap, Lost: E.Gap, Reset: E.Gap },
          failure: {
            Closed: E.Fail.from(() => ({ tag: "Closed2" })),
            Silent: E.Fail.from(() => ({ tag: "Silent2" })),
            Flapping: E.Fail.from(() => ({ tag: "Flapping2" })),
            Defect: E.Fail.from(() => ({ tag: "Defect2" })),
            Interrupted: E.Fail.from(() => ({ tag: "Interrupted2" })),
          },
        }),
      }),
    });

    const M = machine(Def, ({ S, O }) => ({
      default: S.READY,
      states: {
        READY: {
          activities: [
            O.sil.subscribe(() => ({ room: "sil" })),
            O.noR.subscribe(() => ({ room: "nor" })),
          ],
        },
      },
      on: {
        Got: {
          updateMemory: ({ event, memory }) => ({ received: [...memory.received, event.text] }),
        },
        Gap: {},
        Fail: {
          updateMemory: ({ event, memory }) => ({ failures: [...memory.failures, event.tag] }),
        },
      },
    }));

    const ref = actorRef(M, "err");

    const run = await Story.app(
      runtimeSetup({ app: app({ id: "silent-and-closed", machines: { m: M } }) }),
      {
        id: "streams/silent-vs-closed",
        fixtures: [fakeReconn.layer(), fakeNoReconn.layer()],
        runRules,
      },
    )
      .ensure(ref)
      .world(fakeReconn.live({ room: "sil" }, { proof: "ok" }))
      .world(fakeNoReconn.down({ room: "nor" }, "server-closed"))
      .advance("6 seconds")
      .checkpoint("first-silent-retry")
      .world(fakeReconn.live({ room: "sil" }, { proof: "ok" }))
      .advance("6 seconds")
      .world(fakeReconn.live({ room: "sil" }, { proof: "ok" }))
      .advance("6 seconds")
      .checkpoint("silent-exhausted")
      .world(Fake.network.online())
      .checkpoint("after-online")
      .world(fakeReconn.live({ room: "sil" }, { proof: "restored" }))
      .world(fakeReconn.emit({ room: "sil" }, { seq: 1, text: "back-online" }))
      .run();

    expect(run.checkpoints["first-silent-retry"].read(ref)?.memory.failures).toEqual(["Closed2"]);
    expect(run.checkpoints["silent-exhausted"].read(ref)?.memory.failures).toContain("Silent");
    expect(run.checkpoints["silent-exhausted"].read(ref)?.memory.failures).not.toContain(
      "Flapping",
    );
    expect(run.checkpoints["silent-exhausted"].alarms.some((a) => a.includes("Stream"))).toBe(
      false,
    );
    expect(
      Def.O.sil.get(run.checkpoints["after-online"].read(ref)!.operations, { room: "sil" }),
    ).toEqual(Option.some(expect.objectContaining({ connection: "Connecting" })));
    expect(run.end.read(ref)?.memory.received).toEqual(["back-online"]);
  });

  it("Streams R9, R12, I3, I4, I8: mid-batch unplace emits DiscardedOnRelease, zero-holder ReleaseOverdue surfaces in callIssues + blocks disposalEnds past 5s until released", async () => {
    const { Feed, contract } = await buildFeed({
      id: "Fsm/FeedBatch",
      withCatchUp: false,
      idleSeconds: 5,
      reconnect: false,
    });

    const fake = Fake.stream(contract);

    const Def = definition({
      id: "Fsm/MidBatch",
      states: ["WATCHING", "STOPPED"],
      events: { Unplace: {} },
      internalEvents: { Got: { seq: Schema.Number }, Gap: {}, Err: {} },
      memory: { seen: Flow.initial(Schema.Array(Schema.Number), []) },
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

    const M = machine(Def, ({ S, O }) => ({
      default: S.WATCHING,
      states: {
        WATCHING: { activities: [O.feed.subscribe(() => ({ room: "mb" }))] },
        STOPPED: {},
      },
      on: {
        Unplace: S.STOPPED,
        Got: {
          target: S.STOPPED,
          updateMemory: ({ event, memory }) => ({ seen: [...memory.seen, event.seq] }),
        },
        Gap: {},
        Err: {},
      },
    }));

    const ref = actorRef(M, "mb");

    const run = await Story.app(
      runtimeSetup({ app: app({ id: "mid-batch-discard", machines: { m: M } }) }),
      { id: "streams/midbatch-discard-release-overdue", fixtures: [fake.layer()], runRules },
    )
      .ensure(ref)
      .world(fake.ignoreAbort({ room: "mb" }))
      .world(fake.live({ room: "mb" }, { proof: "ok" }))
      .world(
        fake.emit(
          { room: "mb" },
          { seq: 1, text: "triggers-stop" },
          { seq: 2, text: "must-discard" },
          { seq: 3, text: "must-discard" },
        ),
      )
      .advance("5500 millis")
      .checkpoint("overdue")
      .world(fake.close({ room: "mb" }))
      .checkpoint("settled")
      .disposeRuntime()
      .run();

    expect(RuntimeDefaults.disposalBound).toEqual(Duration.seconds(5));
    expect(run.end.read(ref)?.memory.seen).toEqual([1]);
    expect(run.evidence.filter(Evidence.$is("DiscardedOnRelease")).length).toBeGreaterThanOrEqual(
      1,
    );
    expect(run.evidence.some((e) => Evidence.$is("Issue")(e) && e.code === "ReleaseOverdue")).toBe(
      true,
    );
    expect(
      run.checkpoints["overdue"]
        .read(ref)
        ?.issues.some(
          (i) =>
            i.code === "ReleaseOverdue" &&
            i.path.some((p) => Predicate.isString(p) && p.startsWith("call feed")),
        ),
    ).toBe(true);
    expect(run.checkpoints["settled"].read(ref)?.issues).toEqual([]);

    const releaseGate = Deferred.makeUnsafe<void>();

    class SteadfastPort extends Context.Service<
      SteadfastPort,
      {
        readonly open: () => Stream.Stream<
          typeof RowItem.Type | ReturnType<typeof Feed.live<never>>
        >;
      }
    >()("test/Streams/SteadfastDispose") {}

    const steadfastStream = (await import("../../src/index.ts")).stream({
      id: "Fsm/SteadfastDispose",
      input: { room: Schema.String },
      output: RowItem,
      key: ["room"],
      services: [SteadfastPort],
      delivers: "every",
      position: "seq",
      subscribe: () => Stream.unwrap(Effect.map(SteadfastPort, (p) => p.open())),
    });

    const SDef = definition({
      id: "Fsm/SteadfastActor",
      states: ["ON", "OFF"],
      events: { Stop: {} },
      internalEvents: { Got: {}, Gap: {}, Err: {} },
      memory: {},
      operations: ({ E }) => ({
        s: steadfastStream.outcomes({
          fills: false,
          value: E.Got,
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

    const SM = machine(SDef, ({ S, O }) => ({
      default: S.ON,
      states: { ON: { activities: [O.s.subscribe(() => ({ room: "sd" }))] }, OFF: {} },
      on: { Stop: S.OFF, Got: {}, Gap: {}, Err: {} },
    }));

    const disposeGateLayer = Layer.succeed(SteadfastPort, {
      open: () =>
        Stream.unwrap(
          Effect.acquireRelease(
            Effect.succeed(Stream.concat(Stream.succeed(Feed.live({ proof: "ok" })), Stream.never)),
            () => Effect.uninterruptible(Deferred.await(releaseGate)),
          ),
        ),
    });

    const { buildRuntime, Host, tabClock } = await import("../../src/host/internals.ts");

    const tab = tabClock(
      Host.of({
        hidden: () => false,
        onHidden: () => () => undefined,
        sessionSeed: "2".padStart(32, "0"),
        digestKey: new Uint8Array(32),
        freezeValues: true,
        workClock: Option.none(),
        report: () => undefined,
      }),
      0,
      () => {
        // oxlint-disable-next-line lint-bomb/no-throw-in-core -- fails test cleanly if TestClock drain loops
        throw new Error("dispose overdue test loop did not settle");
      },
    );

    const { runtime: dispRt } = buildRuntime(
      { app: app({ id: "dispose-overdue-rt", machines: { m: SM } }), services: disposeGateLayer },
      tab.platform,
      () => undefined,
      Option.none(),
    );

    const disposalInspects: Array<boolean> = [];

    const inspector = onEvidence(dispRt, (ev) => {
      if (Evidence.$is("Issue")(ev) && ev.code === "ReleaseOverdue") disposalInspects.push(true);
    });

    try {
      tab.perform(dispRt.ready());
      const a = dispRt.ensureActor(actorRef(SM, "sd"));

      a.send(SDef.E.Stop());
      tab.settle();

      const dispCheck = tab.perform(
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(Effect.exit(dispRt.dispose()));

          yield* Effect.yieldNow;
          yield* TestClock.adjust(Duration.sum(RuntimeDefaults.disposalBound, Duration.millis(50)));

          const stalledWhileUnreleased = fiber.pollUnsafe() === undefined;

          Deferred.doneUnsafe(releaseGate, Exit.void);

          const finishedExit = yield* Fiber.join(fiber);

          return { stalledWhileUnreleased, finished: Exit.isSuccess(finishedExit) };
        }),
      );

      expect(dispCheck).toEqual(
        Option.some(Exit.succeed({ stalledWhileUnreleased: true, finished: true })),
      );
      expect(disposalInspects.length).toBeGreaterThanOrEqual(1);
    } finally {
      Deferred.doneUnsafe(releaseGate, Exit.void);
      inspector.dispose();
      expect(Evidence).toBeDefined();
    }
  });

  it("Streams R12, I8: DeliveryDenied emits Act.DeliveryDenied (no IssueCode) and advances bookmark.at across reload", async () => {
    const { Feed, stream } = await import("../../src/index.ts");
    const observedFroms: Array<Option.Option<number>> = [];

    class DeniedPort extends Context.Service<
      DeniedPort,
      {
        readonly open: (
          from: Option.Option<number>,
        ) => Stream.Stream<typeof RowItem.Type | ReturnType<typeof Feed.live<number>>>;
      }
    >()("test/Streams/DeniedPort") {}

    const contract = stream({
      id: "Fsm/DeniedPortFeed",
      input: { room: Schema.String },
      output: RowItem,
      key: ["room"],
      services: [DeniedPort],
      delivers: "every",
      position: "seq",
      subscribe: (_input, { from }) =>
        Stream.unwrap(Effect.map(DeniedPort, (p) => p.open(Option.fromUndefinedOr(from)))),
      catchUp: (_input, { from }) =>
        Effect.succeed(Feed.done({ items: [], proof: "ok", through: from ?? 0 })),
    });

    const Def = definition({
      id: "Fsm/DeliveryDeniedDef",
      persist: true,
      states: ["READY"],
      events: {},
      internalEvents: { Got: { seq: Schema.Number }, Gap: {}, Err: {} },
      memory: { accepted: Flow.initial(Schema.Array(Schema.Number), []) },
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

    const M = machine(Def, ({ S, O }) => ({
      default: S.READY,
      states: { READY: { activities: [O.feed.subscribe(() => ({ room: "dd" }))] } },
      on: {
        Got: {
          guard: [({ event }) => event.seq !== 2 || deny("SkipTwo")],
          updateMemory: ({ event, memory }) => ({ accepted: [...memory.accepted, event.seq] }),
        },
        Gap: {},
        Err: {},
      },
    }));

    const ref = actorRef(M, "dd");

    const portFixture = Layer.succeed(DeniedPort, {
      open: (from) => {
        observedFroms.push(from);

        return Option.isNone(from)
          ? Stream.fromIterable([
              Feed.live({ proof: "ok" }),
              { seq: 1, text: "a" },
              { seq: 2, text: "denied" },
            ])
          : Stream.fromIterable([
              Feed.live({ head: 3 }),
              { seq: 2, text: "stale-denied" },
              { seq: 3, text: "fresh-after-reload" },
            ]);
      },
    });

    const run = await Story.app(
      runtimeSetup({
        app: app({ id: "delivery-denied", machines: { m: M } }),
        services: Layer.mergeAll(layerIndexedDb(), portFixture),
        scope: "delivery-denied",
        persistence: { captureMs: 0 },
      }),
      { id: "streams/delivery-denied-advances-bookmark", fixtures: [portFixture], runRules },
    )
      .ensure(ref)
      .checkpoint("before-reload")
      .reload()
      .run();

    expect(observedFroms).toEqual([Option.none(), Option.some(2)]);
    expect(run.checkpoints["before-reload"].read(ref)?.memory.accepted).toEqual([1]);
    expect(run.end.read(ref)?.memory.accepted).toEqual([1, 3]);
    expect(run.evidence.some(Evidence.$is("DeliveryDenied"))).toBe(true);
    expect(run.evidence.filter(Evidence.$is("Issue"))).toEqual([]);
  });
});
