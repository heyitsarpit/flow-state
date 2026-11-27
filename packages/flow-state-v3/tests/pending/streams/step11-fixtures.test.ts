import { Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../../../src/index.ts";
import { Fake, Story } from "../../../src/host/testing/index.ts";

describe("Streams R16, T4: Step-11 Fixture Scenarios across all 7 apps + UnplacedStream", () => {
  it("Streams R4, R16, T4: sync/headPushes updates RepoWithPush, clears row.value on disconnect while retaining last", async () => {
    const syncFix = await import("../../../fixtures/sync/pending/head-pushes.ts");
    const run = await syncFix.headPushesLiveUpdateStory.run();

    const row = syncFix.RepoWithPush.O.headPushes.get(
      run.end.read(syncFix.mainRepoWithPush)!.operations,
      {
        repo: "main",
      },
    );

    expect(run.end.read(syncFix.mainRepoWithPush)?.memory.lastHead).toBe("commit-b");
    expect(Option.map(row, (r) => r.value)).toEqual(Option.some(undefined));
    expect(Option.map(row, (r) => r.last?.value.head)).toEqual(Option.some("commit-b"));
  });

  it("Streams R3, R8, R11, R16, T4: transfers/notifications survives reload, catches up, and restores on network online", async () => {
    const txFix = await import("../../../fixtures/transfers/pending/notifications.ts");
    const run = await txFix.notificationsReconnectStory.run();

    expect(run.end.read(txFix.notifiedCustomer)?.memory.notices.map((n) => n.seq)).toEqual([
      1, 2, 3,
    ]);
  });

  it("Streams R5, R7, I1, I3, R16, T4: player/speakerState delivers once for shared holders and proves ReleaseOverdue past 5s", async () => {
    const playerFix = await import("../../../fixtures/player/pending/speaker-stream.ts");
    const sharedRun = await playerFix.speakerSharedDeliveryStory.run();
    const overdueRun = await playerFix.speakerReleaseOverdueStory.run();

    expect(sharedRun.end.read(playerFix.loungeSpeakerMonitor)?.memory.seenCount).toBe(2);
    expect(overdueRun.evidence.some((e) => e._tag === "ReleaseOverdue")).toBe(true);
  });

  it("Streams R6, R8, R10, R16, T3, T4: home/liveReadings supports 256 rooms .each, >1,024 fast mailbox burst, DuplicateSession, and Silent", async () => {
    const homeFix = await import("../../../fixtures/home/pending/live-readings.ts");
    const dupRun = await homeFix.liveReadingsDuplicateSessionStory.run();
    const silentRun = await homeFix.liveReadingsSilentStory.run();

    expect(
      dupRun.evidence.some((e) => e._tag === "Reported" && e.code === "DuplicateSession"),
    ).toBe(true);
    expect(silentRun.end.read(homeFix.kitchenReadingsRoom)?.memory.streamFailure).toBe("Silent");

    const rooms256 = Array.from({ length: 256 }, (_, i) => `room-${String(i)}`);

    const readings1100 = Array.from({ length: 1100 }, (_, i) => ({
      seq: i + 1,
      room: "room-0",
      sensor: "temp-1",
      celsius: 20 + (i % 5),
    }));

    const scaleRun = await Story.app(homeFix.homeLiveReadingsSetup, {
      id: "home/live-readings-scale-256-and-1100",
      fixtures: [homeFix.fakeLiveReadings.layer(homeFix.LiveReadingsApi)],
      runRules: [],
    })
      .ensure(homeFix.multiRoomMonitor)
      .send(homeFix.multiRoomMonitor, homeFix.MultiRoomMonitor.E.SetRooms({ rooms: rooms256 }))
      .world(homeFix.fakeLiveReadings.live({ room: "room-0" }, { proof: "ok" }))
      .world(homeFix.fakeLiveReadings.emit({ room: "room-0" }, ...readings1100))
      .run();

    expect(scaleRun.end.read(homeFix.multiRoomMonitor)?.memory.received).toBe(1100);
  });

  it("Streams R5, R9, R16, T4: kanban/boardEvents multiplexes boards cleanly and leaves boardEvents UnplacedStream in TABLE", async () => {
    const kanbanFix = await import("../../../fixtures/kanban/pending/board-events.ts");
    const mRun = await kanbanFix.boardMultiplexAndMoveStory.run();
    const uRun = await kanbanFix.boardUnplacedInTableStory.run();

    expect(mRun.end.read(kanbanFix.eventsBoard("roadmap"))?.memory.cardLocations["c2"]).toBe(
      "done",
    );
    expect(mRun.end.read(kanbanFix.eventsBoard("bugs"))?.memory.cardLocations["b1"]).toBe("triage");
    expect(
      kanbanFix.BoardWithEvents.O.boardEvents.get(
        uRun.checkpoints["in-table"]!.read(kanbanFix.eventsBoard("roadmap"))!.operations,
        { board: "roadmap" },
      ),
    ).toEqual(Option.none());
  });

  it("Streams R8, R12, I8, R16, T4: chat streams recover Flapping on network online and halt poison pill on Refused without acking tail", async () => {
    const chatFix = await import("../../../fixtures/chat/pending/chat-streams.ts");
    const flapRun = await chatFix.chatMessagesFlappingStory.run();
    const poisonRun = await chatFix.chatPoisonPillRefusedStory.run();

    expect(
      flapRun.end.read(chatFix.generalStreamThread)?.memory.messages.map((m) => m.id),
    ).toContain("m-1");
    expect(
      poisonRun.end.read(chatFix.generalStreamThread)?.memory.messages.map((m) => m.id),
    ).toEqual(["m-1"]);
    expect(poisonRun.evidence.some((e) => e._tag === "Refused")).toBe(true);
  });

  it("Streams R2, R16, T4: draft/ops emits FillsOtherKey on key swap with stale ops and distinguishes in-place clear vs release wipe", async () => {
    const draftFix = await import("../../../fixtures/draft/pending/ops-stream.ts");
    const fillsRun = await draftFix.draftFillsOtherKeyStory.run();
    const wipeRun = await draftFix.draftWipeVsClearStory.run();

    expect(fillsRun.evidence.some((e) => e._tag === "Reported" && e.code === "FillsOtherKey")).toBe(
      true,
    );
    expect(wipeRun.end.read(draftFix.planWithOps)?.memory.ops.map((o) => o.seq)).toEqual([2]);
  });

  it("Streams R5, R13, T4: dedicated UnplacedStream Story confirms O.x.get returns Option.none() and upstream never opens", async () => {
    const { stream } = await import("../../../src/index.ts");

    const neverPlaced = stream({
      id: "Unplaced/Feed",
      input: { id: Schema.String },
      output: { seq: Schema.Number, value: Schema.String },
      key: ["id"],
      services: [],
      delivers: "every",
      position: "seq",
      subscribe: () => {
        throw new Error("must never subscribe when unplaced");
      },
    });

    const fake = Fake.stream(neverPlaced);

    const Def = definition({
      id: "Unplaced/Actor",
      states: ["IDLE", "WATCHING"],
      events: { Watch: {} },
      internalEvents: { Got: {}, Gap: {}, Err: {} },
      memory: {},
      operations: ({ E }) => ({
        feed: neverPlaced.outcomes({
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

    const M = machine(Def, ({ S, O }) => ({
      default: S.IDLE,
      states: {
        IDLE: { on: { Watch: S.WATCHING } },
        WATCHING: { activities: [O.feed.subscribe(() => ({ id: "x" }))] },
      },
      on: { Got: {}, Gap: {}, Err: {} },
    }));

    const ref = actorRef(M, "one");

    const run = await Story.app(
      runtimeSetup({
        app: app({ id: "unplaced-stream", machines: { m: M } }),
        services: fake.layer(),
      }),
      { id: "streams/unplaced-stream", fixtures: [fake.layer()], runRules: [] },
    )
      .ensure(ref)
      .run();

    expect(Def.O.feed.get(run.end.read(ref)!.operations, { id: "x" })).toEqual(Option.none());
  });
});
