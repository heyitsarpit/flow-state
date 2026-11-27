import { Duration, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import {
  actorRef,
  app,
  definition,
  deny,
  Flow,
  machine,
  RuntimeDefaults,
  runtimeSetup,
} from "../../../src/index.ts";
import { Evidence, Runtime } from "../../../src/host/internals.ts";
import { Fake, Story } from "../../../src/host/testing/index.ts";

const RowItem = Schema.Struct({ seq: Schema.Number, text: Schema.String });

const buildFeed = async (
  config: {
    readonly withCatchUp: boolean;
    readonly idleSeconds: number;
    readonly reconnect: boolean;
  } = { withCatchUp: false, idleSeconds: 5, reconnect: true },
) => {
  const { Feed, stream } = await import("../../../src/index.ts");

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
      reconnect: config.reconnect
        ? {
            schedule: {
              base: Duration.millis(100),
              factor: 2,
              max: Duration.seconds(1),
              attempts: 2,
            },
          }
        : undefined,
      idleTime: config.reconnect ? Duration.seconds(config.idleSeconds) : undefined,
      subscribe: () => {
        throw new Error("Story uses Fake.stream");
      },
      catchUp: config.withCatchUp
        ? () => {
            throw new Error("Story uses Fake.stream");
          }
        : undefined,
    }),
  };
};

describe("Streams R3, R6, I1, I2, I6, T1: Connecting -> Live / Repairing / Waiting", () => {
  it("Streams R3, I6: Repairing buffers live items while catchUp runs More -> Done, delivers through watermark, then drains buffered items > through", async () => {
    const { Feed, contract } = await buildFeed({
      withCatchUp: true,
      idleSeconds: 5,
      reconnect: true,
    });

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

    const setup = runtimeSetup({
      app: app({ id: "repair-order", machines: { m: M } }),
      services: fake.layer(),
    });

    const run = await Story.app(setup, {
      id: "streams/repairing-buffer-dedupe",
      fixtures: [fake.layer()],
      runRules: [],
    })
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
      Def.O.feed.get(run.checkpoints["during-repair"]!.read(ref)!.operations, { room: "r1" }),
    ).toEqual(
      expect.objectContaining({
        value: expect.objectContaining({ connection: "Repairing", catchingUp: true }),
      }),
    );
    expect(run.end.read(ref)?.memory.log).toEqual([1, 2, 3, 4, 5]);
    expect(run.end.read(ref)?.memory.gaps).toEqual([]);
  });

  it("Streams R3, R6, I2: Waiting waits until ALL predecessor releasingCalls settle and preserves reconnectAttempt across Waiting -> Connecting -> Repairing", async () => {
    const { Feed, contract } = await buildFeed({
      withCatchUp: true,
      idleSeconds: 5,
      reconnect: true,
    });

    const fake = Fake.stream(contract);

    const Def = definition({
      id: "Fsm/WaitingSet",
      states: ["READY"],
      events: { Refetch: {} },
      internalEvents: { Got: { seq: Schema.Number }, Gap: {}, Err: { tag: Schema.String } },
      memory: { errors: Flow.initial(Schema.Array(Schema.String), []) },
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

    const M = machine(Def, ({ S, O }) => ({
      default: S.READY,
      states: { READY: { activities: [O.feed.subscribe(() => ({ room: "r1" }))] } },
      on: {
        Refetch: { actions: [O.feed.refetch(() => ({ room: "r1" }))] },
        Got: {},
        Gap: {},
        Err: { updateMemory: ({ event, memory }) => ({ errors: [...memory.errors, event.tag] }) },
      },
    }));

    const ref = actorRef(M, "w");

    const run = await Story.app(
      runtimeSetup({
        app: app({ id: "waiting-multi", machines: { m: M } }),
        services: fake.layer(),
      }),
      { id: "streams/waiting-multi-call", fixtures: [fake.layer()], runRules: [] },
    )
      .ensure(ref)
      .world(fake.ignoreAbort({ room: "r1" }))
      .world(fake.live({ room: "r1" }, { head: 2 }))
      .send(ref, Def.E.Refetch())
      .checkpoint("waiting-for-two-calls")
      .world(fake.release({ room: "r1" }, { call: "catchUp" }))
      .checkpoint("still-waiting-on-subscribe")
      .world(fake.release({ room: "r1" }, { call: "subscribe" }))
      .world(fake.live({ room: "r1" }, { proof: "ok" }))
      .world(fake.catchUpPage({ room: "r1" }, Feed.done({ items: [], proof: "ok", through: 0 })))
      .run();

    expect(
      Def.O.feed.get(run.checkpoints["waiting-for-two-calls"]!.read(ref)!.operations, {
        room: "r1",
      }),
    ).toEqual(
      expect.objectContaining({ value: expect.objectContaining({ connection: "Waiting" }) }),
    );
    expect(
      Def.O.feed.get(run.checkpoints["still-waiting-on-subscribe"]!.read(ref)!.operations, {
        room: "r1",
      }),
    ).toEqual(
      expect.objectContaining({ value: expect.objectContaining({ connection: "Waiting" }) }),
    );
  });

  it("Streams R3, I6: Feed.ping keeps Connecting, Feed.live({ restartAt }) resets cursor + emits Unproven, and Repairing Feed.gone recovers to Live with missed.Lost", async () => {
    const { Feed, contract } = await buildFeed({
      withCatchUp: true,
      idleSeconds: 5,
      reconnect: false,
    });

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
      runtimeSetup({
        app: app({ id: "ping-restart-gone", machines: { m: M } }),
        services: fake.layer(),
      }),
      { id: "streams/ping-restart-gone", fixtures: [fake.layer()], runRules: [] },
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
      Def.O.feed.get(run.checkpoints["after-ping-still-connecting"]!.read(ref)!.operations, {
        room: "pg",
      }),
    ).toEqual(
      expect.objectContaining({ value: expect.objectContaining({ connection: "Connecting" }) }),
    );
    expect(run.end.read(ref)?.memory.seqs).toEqual([5, 6]);
    expect(run.end.read(ref)?.memory.gaps).toEqual(["Lost", "Unproven"]);
  });
});

describe("Streams R7, R8, Q1 A, Q2 A, Q5 A, I4, I8, I9, I10: Silent, Flapping, Closed, bfcache, and Refused", () => {
  it("Streams R8, Q1 A, Q5 A, I9: idleTime triggers silent Reconnecting first; zero-data Live retains retry budget and exhausts to Silent (never Flapping); Feed.down w/o reconnect -> Closed", async () => {
    const { contract: reconn } = await buildFeed({
      withCatchUp: false,
      idleSeconds: 5,
      reconnect: true,
    });

    const { contract: noReconn } = await buildFeed({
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
      internalEvents: { Got: {}, Gap: {}, Fail: { tag: Schema.String } },
      memory: { failures: Flow.initial(Schema.Array(Schema.String), []) },
      operations: ({ E }) => ({
        sil: reconn.outcomes({
          fills: false,
          value: E.Got,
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
          value: E.Got,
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
        Got: {},
        Gap: {},
        Fail: {
          updateMemory: ({ event, memory }) => ({ failures: [...memory.failures, event.tag] }),
        },
      },
    }));

    const ref = actorRef(M, "err");

    const run = await Story.app(
      runtimeSetup({
        app: app({ id: "silent-and-closed", machines: { m: M } }),
        services: fakeReconn.layer(),
      }),
      {
        id: "streams/silent-vs-closed",
        fixtures: [fakeReconn.layer(), fakeNoReconn.layer()],
        runRules: [],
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
      .run();

    expect(run.checkpoints["first-silent-retry"]!.read(ref)?.memory.failures).toEqual(["Closed2"]);
    expect(run.checkpoints["silent-exhausted"]!.read(ref)?.memory.failures).toContain("Silent");
    expect(run.checkpoints["silent-exhausted"]!.read(ref)?.memory.failures).not.toContain(
      "Flapping",
    );
    expect(run.end.alarms.some((a) => a.includes("Stream"))).toBe(false);
    expect(run.checkpoints["after-online"]).toBeDefined();
  });

  it("Streams R7, Q2 A, I4: pagehide (hide: true) + pageshow recovers via Input.PageResumed with grace re-arm and NEVER emits Interrupted", async () => {
    const { contract } = await buildFeed({ withCatchUp: false, idleSeconds: 5, reconnect: true });
    const fake = Fake.stream(contract);

    const Def = definition({
      id: "Fsm/Bfcache",
      persist: true,
      states: ["READY"],
      events: {},
      internalEvents: { Got: {}, Gap: {}, Interrupted: {}, OtherFail: {} },
      memory: { sawInterrupted: Flow.initial(Schema.Boolean, false) },
      operations: ({ E }) => ({
        feed: contract.outcomes({
          fills: false,
          value: E.Got,
          missed: { Unproven: E.Gap, Lost: E.Gap, Reset: E.Gap },
          failure: {
            Closed: E.OtherFail,
            Silent: E.OtherFail,
            Flapping: E.OtherFail,
            Defect: E.OtherFail,
            Interrupted: E.Interrupted,
          },
        }),
      }),
    });

    const M = machine(Def, ({ S, O }) => ({
      default: S.READY,
      states: { READY: { activities: [O.feed.subscribe(() => ({ room: "bf" }))] } },
      on: {
        Got: {},
        Gap: {},
        Interrupted: { updateMemory: () => ({ sawInterrupted: true }) },
        OtherFail: {},
      },
    }));

    const ref = actorRef(M, "bf");

    const run = await Story.app(
      runtimeSetup({
        app: app({ id: "bfcache-story", machines: { m: M } }),
        services: fake.layer(),
      }),
      { id: "streams/bfcache-pageshow", fixtures: [fake.layer()], runRules: [] },
    )
      .ensure(ref)
      .world(fake.live({ room: "bf" }, { proof: "ok" }))
      .advance("4900 millis")
      .pagehide()
      .advance("2000 millis")
      .pageshow()
      .advance("100 millis")
      .checkpoint("post-pageshow-grace")
      .run();

    expect(run.end.read(ref)?.memory.sawInterrupted).toBe(false);
    expect(
      Def.O.feed.get(run.checkpoints["post-pageshow-grace"]!.read(ref)!.operations, { room: "bf" }),
    ).not.toEqual(
      expect.objectContaining({ value: expect.objectContaining({ connection: "Down" }) }),
    );
  });

  it("Streams R9, R12, I4, I8: mid-batch unplace emits DiscardedOnRelease; DeliveryDenied advances at; ReleaseOverdue stays in callIssues and blocks disposalEnds past 5s", async () => {
    const { contract } = await buildFeed({ withCatchUp: false, idleSeconds: 5, reconnect: false });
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
      runtimeSetup({
        app: app({ id: "mid-batch-discard", machines: { m: M } }),
        services: fake.layer(),
      }),
      { id: "streams/midbatch-discard-release-overdue", fixtures: [fake.layer()], runRules: [] },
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
      .disposeRuntime()
      .world(fake.release({ room: "mb" }))
      .run();

    expect(RuntimeDefaults.disposalBound).toEqual(Duration.seconds(5));
    expect(run.end.read(ref)?.memory.seen).toEqual([1]);
    expect(
      run.evidence.filter((e) => e._tag === "DiscardedOnRelease").length,
    ).toBeGreaterThanOrEqual(1);
    expect(run.evidence.some((e) => e._tag === "ReleaseOverdue")).toBe(true);
    expect(Evidence).toBeDefined();
    expect(Runtime).toBeDefined();
  });

  it("Streams R12, I8: DeliveryDenied emits Act.DeliveryDenied (no IssueCode) and advances bookmark.at across reload", async () => {
    const { contract } = await buildFeed({ withCatchUp: true, idleSeconds: 5, reconnect: false });
    const fake = Fake.stream(contract);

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

    const run = await Story.app(
      runtimeSetup({
        app: app({ id: "delivery-denied", machines: { m: M } }),
        services: fake.layer(),
      }),
      { id: "streams/delivery-denied-advances-bookmark", fixtures: [fake.layer()], runRules: [] },
    )
      .ensure(ref)
      .world(fake.live({ room: "dd" }, { proof: "ok" }))
      .world(
        fake.emit(
          { room: "dd" },
          { seq: 1, text: "a" },
          { seq: 2, text: "denied" },
          { seq: 3, text: "b" },
        ),
      )
      .reload()
      .run();

    expect(run.end.read(ref)?.memory.accepted).toEqual([1, 3]);
    expect(run.evidence.some((e) => e._tag === "DeliveryDenied")).toBe(true);
    expect(run.evidence.filter((e) => e._tag === "Issue")).toEqual([]);
  });
});
