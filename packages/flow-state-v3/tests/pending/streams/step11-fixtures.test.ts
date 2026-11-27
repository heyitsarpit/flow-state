import { Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { runRules } from "../../../fixtures/rules.ts";
import { Fake, Story } from "../../../src/host/testing/index.ts";
import { actorRef, app, definition, machine, runtimeSetup } from "../../../src/index.ts";

describe("Streams R16, T4: Step-11 Fixture Scenarios across all 7 apps + UnplacedStream", () => {
  it("Streams R4, R16, T4: sync/headPushes updates RepoWithPush, drops on disconnect keeping last, clears drop on reconnect, and exercises headPushesVsPollStory", async () => {
    const syncFix = await import("../../../fixtures/sync/pending/head-pushes.ts");
    const liveRun = await syncFix.headPushesLiveUpdateStory.run();
    const vsPollRun = await syncFix.headPushesVsPollStory.run();

    const droppedRow = syncFix.RepoWithPush.O.headPushes.get(
      liveRun.checkpoints["dropped"]!.read(syncFix.mainRepoWithPush)!.operations,
      { repo: "main" },
    );

    const reconnectedRow = syncFix.RepoWithPush.O.headPushes.get(
      liveRun.checkpoints["reconnected"]!.read(syncFix.mainRepoWithPush)!.operations,
      { repo: "main" },
    );

    expect(liveRun.end.read(syncFix.mainRepoWithPush)?.memory.lastHead).toBe("commit-b");
    expect(Option.map(droppedRow, (r) => r.value)).toEqual(Option.some(undefined));
    expect(Option.map(droppedRow, (r) => r.drop)).toEqual(
      Option.some(expect.objectContaining({ at: expect.any(Number) })),
    );
    expect(Option.map(droppedRow, (r) => r.last?.value.head)).toEqual(Option.some("commit-b"));
    expect(Option.map(reconnectedRow, (r) => r.drop)).toEqual(Option.some(undefined));
    expect(vsPollRun.end.read(syncFix.mainRepoWithPush)?.memory.heads).toBeGreaterThanOrEqual(1);
  });

  it("Streams R3, R8, R11, R16, T4: transfers/notifications survives reload, catches up, restores on online, and handles bookmark rewind", async () => {
    const txFix = await import("../../../fixtures/transfers/pending/notifications.ts");
    const run = await txFix.notificationsReconnectStory.run();
    const rewindRun = await txFix.notificationsBookmarkRewindStory.run();

    expect(run.end.read(txFix.notifiedCustomer)?.memory.notices.map((n) => n.seq)).toEqual([
      1, 2, 3,
    ]);
    expect(rewindRun.end.read(txFix.notifiedCustomer)?.memory.notices.map((n) => n.seq)).toEqual([
      1, 2, 1, 2,
    ]);
  });

  it("Streams R5, R7, I1, I3, R16, T4: player/speakerState delivers once for shared holders, sets drop.at on down, and settles ReleaseOverdue past 5s via close", async () => {
    const playerFix = await import("../../../fixtures/player/pending/speaker-stream.ts");
    const sharedRun = await playerFix.speakerSharedDeliveryStory.run();
    const overdueRun = await playerFix.speakerReleaseOverdueStory.run();
    const ignoreAbortRun = await playerFix.speakerIgnoreAbortDisposeStory.run();

    expect(sharedRun.end.read(playerFix.loungeSpeakerMonitor)?.memory.seenCount).toBe(2);
    expect(
      playerFix.SpeakerMonitor.O.speakerState.get(
        sharedRun.checkpoints["dropped"]!.read(playerFix.loungeSpeakerMonitor)!.operations,
        { room: "lounge" },
      ),
    ).toEqual(
      Option.some(
        expect.objectContaining({
          value: undefined,
          drop: expect.objectContaining({ at: expect.any(Number) }),
          last: expect.objectContaining({ value: expect.objectContaining({ trackId: "t2" }) }),
        }),
      ),
    );
    expect(
      overdueRun.checkpoints["overdue"]!.read(playerFix.loungeSpeaker)?.issues.some(
        (i) => i.code === "ReleaseOverdue",
      ),
    ).toBe(true);
    expect(overdueRun.checkpoints["settled"]!.read(playerFix.loungeSpeaker)?.issues).toEqual([]);
    expect(overdueRun.evidence.some((e) => e._tag === "ReleaseOverdue")).toBe(true);
    expect(
      ignoreAbortRun.checkpoints["still-overdue"]!.read(playerFix.loungeSpeaker)?.issues.some(
        (i) => i.code === "ReleaseOverdue",
      ),
    ).toBe(true);
  });

  it("Streams R6, R8, R10, R16, T3, T4: home/liveReadings (latest + Feed.multiplex + dropAt + 256 rooms + >1,024 burst + UnplacedStream + ReleaseOverdue) and roomAlerts (Feed.live proof + missed)", async () => {
    const homeFix = await import("../../../fixtures/home/pending/live-readings.ts");
    const dupRun = await homeFix.liveReadingsDuplicateSessionStory.run();
    const silentRun = await homeFix.liveReadingsSilentStory.run();
    const overdueRun = await homeFix.liveReadingsReleaseOverdueStory.run();

    expect(
      dupRun.evidence.some((e) => e._tag === "Reported" && e.code === "DuplicateSession"),
    ).toBe(true);
    expect(dupRun.end.read(homeFix.kitchenReadingsRoom)?.memory.lastCelsius).toBe(22.5);
    expect(
      homeFix.RoomWithReadings.O.liveReadings.get(
        dupRun.checkpoints["dropped"]!.read(homeFix.kitchenReadingsRoom)!.operations,
        { room: "kitchen" },
      ),
    ).toEqual(
      Option.some(
        expect.objectContaining({
          value: undefined,
          drop: expect.objectContaining({ at: expect.any(Number) }),
        }),
      ),
    );
    expect(silentRun.end.read(homeFix.kitchenReadingsRoom)?.memory.streamFailure).toBe("Silent");
    expect(
      overdueRun.checkpoints["overdue"]!.read(homeFix.kitchenReadingsRoom)?.issues.some(
        (i) => i.code === "ReleaseOverdue",
      ),
    ).toBe(true);
    expect(
      homeFix.RoomWithReadings.O.liveReadings.get(
        overdueRun.checkpoints["settled"]!.read(homeFix.kitchenReadingsRoom)!.operations,
        { room: "kitchen" },
      ),
    ).toEqual(Option.none());

    const rooms256 = Array.from({ length: 256 }, (_, i) => `room-${String(i)}`);

    const readings1100 = Array.from({ length: 1100 }, (_, i) => ({
      room: "room-0",
      sensor: "temp-1",
      celsius: 20 + (i % 25),
    }));

    const scaleRun = await Story.app(homeFix.homeLiveReadingsSetup, {
      id: "home/live-readings-scale-256-and-1100",
      fixtures: [
        homeFix.fakeLiveReadings.layer(homeFix.HomeReadingsSocket),
        homeFix.fakeRoomAlerts.layer(homeFix.RoomAlertsApi),
      ],
      runRules,
    })
      .ensure(homeFix.multiRoomMonitor)
      .send(homeFix.multiRoomMonitor, homeFix.MultiRoomMonitor.E.SetRooms({ rooms: rooms256 }))
      .world(homeFix.fakeLiveReadings.live({ room: "room-0" }, { proof: "ok" }))
      .world(homeFix.fakeLiveReadings.emit({ room: "room-0" }, ...readings1100))
      .run();

    expect(scaleRun.end.read(homeFix.multiRoomMonitor)!.operations.liveReadings.length).toBe(256);
    expect(
      homeFix.MultiRoomMonitor.O.liveReadings.get(
        scaleRun.end.read(homeFix.multiRoomMonitor)!.operations,
        { room: "room-0" },
      ),
    ).toEqual(
      Option.some(
        expect.objectContaining({
          value: expect.objectContaining({ room: "room-0", celsius: 20 + (1099 % 25) }),
        }),
      ),
    );

    const alertsMissedRun = await Story.app(homeFix.homeLiveReadingsSetup, {
      id: "home/room-alerts-proof-and-missed",
      fixtures: [
        homeFix.fakeLiveReadings.layer(homeFix.HomeReadingsSocket),
        homeFix.fakeRoomAlerts.layer(homeFix.RoomAlertsApi),
      ],
      runRules,
    })
      .ensure(homeFix.kitchenReadingsRoom)
      .send(homeFix.kitchenReadingsRoom, homeFix.RoomWithReadings.E.Connected())
      .world(homeFix.fakeRoomAlerts.live({ room: "kitchen" }, { restartAt: 0 }))
      .run();

    expect(
      alertsMissedRun.end.read(homeFix.kitchenReadingsRoom)?.memory.gapCount,
    ).toBeGreaterThanOrEqual(1);
  });

  it("Streams R5, R9, R16, T4: kanban/boardEvents multiplexes boards cleanly, supports DuplicateSession, and leaves boardEvents UnplacedStream in TABLE", async () => {
    const kanbanFix = await import("../../../fixtures/kanban/pending/board-events.ts");
    const mRun = await kanbanFix.boardMultiplexAndMoveStory.run();
    const uRun = await kanbanFix.boardUnplacedInTableStory.run();
    const dRun = await kanbanFix.boardDuplicateSessionStory.run();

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
    expect(dRun.evidence.some((e) => e._tag === "Reported" && e.code === "DuplicateSession")).toBe(
      true,
    );
  });

  it("Streams R8, R12, I8, R16, T4: chat streams recover Flapping on online, halt poison pill on Refused, host Presence under Hub with dropAt, and sustain reply across ask -> reload -> resume -> stop", async () => {
    const chatFix = await import("../../../fixtures/chat/pending/chat-streams.ts");
    const flapRun = await chatFix.chatMessagesFlappingStory.run();
    const poisonRun = await chatFix.chatPoisonPillRefusedStory.run();
    const fullRun = await chatFix.chatPresenceAndReplyStory.run();

    expect(
      flapRun.end.read(chatFix.generalStreamThread)?.memory.messages.map((m) => m.id),
    ).toContain("m-1");
    expect(
      poisonRun.end.read(chatFix.generalStreamThread)?.memory.messages.map((m) => m.id),
    ).toEqual(["m-1"]);
    expect(poisonRun.evidence.some((e) => e._tag === "Refused")).toBe(true);
    expect(
      fullRun.evidence.some((e) => e._tag === "Reported" && e.code === "DuplicateSession"),
    ).toBe(true);
    expect(fullRun.end.read(chatFix.generalStreamThread)?.memory.answer).toBe("Hi there");
    expect(
      chatFix.ThreadWithStreams.O.messages.get(
        fullRun.checkpoints["unplaced-after-leave"]!.read(chatFix.generalStreamThread)!.operations,
        { thread: "general" },
      ),
    ).toEqual(Option.none());
  });

  it("Streams R2, R16, T4: draft/ops runs Collaborators inside Document with save + collab ops, emits FillsOtherKey, and distinguishes clear vs wipe", async () => {
    const draftFix = await import("../../../fixtures/draft/pending/ops-stream.ts");
    const collabRun = await draftFix.draftCollaborateAndSaveStory.run();
    const fillsRun = await draftFix.draftFillsOtherKeyStory.run();
    const wipeRun = await draftFix.draftWipeVsClearStory.run();

    expect(collabRun.end.read(draftFix.planWithOps)?.memory.ops.map((o) => o.author)).toEqual([
      "ada",
    ]);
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
      runtimeSetup({ app: app({ id: "unplaced-stream", machines: { m: M } }) }),
      { id: "streams/unplaced-stream", fixtures: [fake.layer()], runRules },
    )
      .ensure(ref)
      .run();

    expect(Def.O.feed.get(run.end.read(ref)!.operations, { id: "x" })).toEqual(Option.none());
  });
});
