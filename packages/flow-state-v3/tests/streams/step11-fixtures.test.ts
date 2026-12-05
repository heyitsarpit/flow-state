import { Option, Predicate, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { runRules } from "../../fixtures/rules.ts";
import { actorKey, Evidence } from "../../src/host/internals.ts";
import { Fake, Story } from "../../src/host/testing/index.ts";
import { actorRef, app, definition, FeedFailure, machine, runtimeSetup } from "../../src/index.ts";

const EnvelopeBody = Schema.fromJsonString(
  Schema.Struct({
    format: Schema.Number,
    body: Schema.Record(Schema.String, Schema.Unknown),
  }),
);

const decodeEnvelope = Schema.decodeUnknownSync(EnvelopeBody);

describe("Streams R16, T4: Fixture Scenarios across all 7 apps and UnplacedStream", () => {
  it("Streams R4, R16, T4: sync/headPushes updates RepoWithPush, drops on disconnect keeping last, clears drop on reconnect, and exercises headPushesVsPollStory", async () => {
    const syncFix = await import("../../fixtures/sync/streams/head-pushes.ts");
    const liveRun = await syncFix.headPushesLiveUpdateStory.run();
    const vsPollRun = await syncFix.headPushesVsPollStory.run();

    const droppedRow = syncFix.RepoWithPush.O.headPushes.get(
      liveRun.checkpoints["dropped"].read(syncFix.mainRepoWithPush)!.operations,
      { repo: "main" },
    );

    const reconnectedRow = syncFix.RepoWithPush.O.headPushes.get(
      liveRun.checkpoints["reconnected"].read(syncFix.mainRepoWithPush)!.operations,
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
    const txFix = await import("../../fixtures/transfers/streams/notifications.ts");
    const run = await txFix.notificationsReconnectStory.run();
    const rewindRun = await txFix.notificationsBookmarkRewindStory.run();

    expect(run.end.read(txFix.notifiedCustomer)?.memory.notices.map((n) => n.seq)).toEqual([
      1, 2, 3,
    ]);
    expect(rewindRun.end.read(txFix.notifiedCustomer)?.memory.notices.map((n) => n.seq)).toEqual([
      1, 2, 1, 2,
    ]);
  });

  it("Streams R5, R7, I1, I3, R16, T4: player/speakerState delivers each chunk once, sets drop.at on down, and settles ReleaseOverdue past 5s via close", async () => {
    const playerFix = await import("../../fixtures/player/streams/speaker-stream.ts");
    const sharedRun = await playerFix.speakerSharedDeliveryStory.run();
    const overdueRun = await playerFix.speakerReleaseOverdueStory.run();
    const ignoreAbortRun = await playerFix.speakerIgnoreAbortDisposeStory.run();

    expect(sharedRun.end.read(playerFix.loungeSpeakerMonitor)?.memory.seenCount).toBe(2);
    expect(
      playerFix.SpeakerMonitor.O.speakerState.get(
        sharedRun.checkpoints["dropped"].read(playerFix.loungeSpeakerMonitor)!.operations,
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
      overdueRun.checkpoints["overdue"]
        .read(playerFix.loungeSpeaker)
        ?.issues.some((i) => i.code === "ReleaseOverdue"),
    ).toBe(true);
    expect(overdueRun.checkpoints["settled"].read(playerFix.loungeSpeaker)?.issues).toEqual([]);
    expect(
      overdueRun.evidence.some((e) => Evidence.$is("Issue")(e) && e.code === "ReleaseOverdue"),
    ).toBe(true);
    expect(
      ignoreAbortRun.checkpoints["still-overdue"]
        .read(playerFix.loungeSpeaker)
        ?.issues.some((i) => i.code === "ReleaseOverdue"),
    ).toBe(true);
    expect(ignoreAbortRun.checkpoints["disposed"].read(playerFix.loungeSpeaker)?.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "ReleaseOverdue" })]),
    );
    expect(ignoreAbortRun.checkpoints["settled"].read(playerFix.loungeSpeaker)?.issues).toEqual([]);
  });

  it("Streams R6, R8, R10, R16, T3, T4: home/liveReadings (latest + Feed.multiplex + dropAt + 256 rooms + >1,024 burst + UnplacedStream + ReleaseOverdue) and roomAlerts (Feed.live proof + missed)", async () => {
    const homeFix = await import("../../fixtures/home/streams/live-readings.ts");
    const dupRun = await homeFix.liveReadingsDuplicateSessionStory.run();
    const silentRun = await homeFix.liveReadingsSilentStory.run();
    const overdueRun = await homeFix.liveReadingsReleaseOverdueStory.run();

    expect(
      dupRun.evidence.some((e) => Evidence.$is("Reported")(e) && e.code === "DuplicateSession"),
    ).toBe(true);
    expect(dupRun.end.read(homeFix.kitchenReadingsRoom)?.memory.lastCelsius).toBe(22.5);
    expect(
      homeFix.RoomWithReadings.O.liveReadings.get(
        dupRun.checkpoints["dropped"].read(homeFix.kitchenReadingsRoom)!.operations,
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
      homeFix.feedNoteOf(silentRun.end.read(homeFix.kitchenReadingsRoom)!, { room: "kitchen" }),
    ).toBe("quiet");
    expect(
      homeFix.feedNoteOf(dupRun.end.read(homeFix.kitchenReadingsRoom)!, { room: "kitchen" }),
    ).toBe("down");
    expect(
      overdueRun.checkpoints["overdue"]
        .read(homeFix.kitchenReadingsRoom)
        ?.issues.some((i) => i.code === "ReleaseOverdue"),
    ).toBe(true);
    expect(
      homeFix.RoomWithReadings.O.liveReadings.get(
        overdueRun.checkpoints["settled"].read(homeFix.kitchenReadingsRoom)!.operations,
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
      fixtures: homeFix.homeStreamFixtures,
      runRules,
    })
      .ensure(homeFix.multiRoomMonitor)
      .send(homeFix.multiRoomMonitor, homeFix.MultiRoomMonitor.E.SetRooms({ rooms: rooms256 }))
      .world(homeFix.fakeLiveReadings.live({ room: "room-0" }, { proof: "ok" }))
      .world(
        homeFix.fakeLiveReadings.emit(
          { room: "room-0" },
          readings1100[0]!,
          ...readings1100.slice(1),
        ),
      )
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
      fixtures: homeFix.homeStreamFixtures,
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
    const kanbanFix = await import("../../fixtures/kanban/streams/board-events.ts");
    const { board } = await import("../../fixtures/kanban/app.ts");
    const { Board } = await import("../../fixtures/kanban/machines/board.ts");
    const mRun = await kanbanFix.boardMultiplexAndMoveStory.run();
    const uRun = await kanbanFix.boardUnplacedInTableStory.run();
    const dRun = await kanbanFix.boardDuplicateSessionStory.run();

    expect(mRun.end.read(board("roadmap"))?.memory.remoteLog).toEqual([
      { seq: 1, cardId: "c2", column: "done" },
    ]);
    expect(mRun.end.read(board("bugs"))?.memory.remoteLog).toEqual([
      { seq: 1, cardId: "b1", column: "triage" },
    ]);
    expect(
      Board.O.boardEvents.get(uRun.checkpoints["in-table"].read(board("roadmap"))!.operations, {
        board: "roadmap",
      }),
    ).toEqual(Option.none());
    expect(
      Option.isSome(
        Board.O.boardEvents.get(
          uRun.checkpoints["back-in-board"].read(board("roadmap"))!.operations,
          { board: "roadmap" },
        ),
      ),
    ).toBe(true);
    expect(
      dRun.evidence.some((e) => Evidence.$is("Reported")(e) && e.code === "DuplicateSession"),
    ).toBe(true);
    expect(dRun.end.read(board("roadmap"))?.memory.auditCount).toBe(1);
  });

  it("Streams R8, R12, I8, R16, T4: chat streams recover Flapping on online, refuse a pushed message the store cannot map with its own batch alone (EntityStore R10), host Presence under Hub with drop.at, verify T ask + S reply reload, and cover catchUp/missed/ReleaseOverdue", async () => {
    const chatFix = await import("../../fixtures/chat/streams/chat-streams.ts");
    const chatStories = await import("../../fixtures/chat/streams/chat-stream-stories.ts");
    const { ChatMessage } = await import("../../fixtures/chat/domain/messages.ts");
    const { Thread } = await import("../../fixtures/chat/machines/thread.ts");
    const { Messages } = await import("../../fixtures/chat/domain/messages-server.ts");
    const flapRun = await chatStories.chatMessagesFlappingStory.run();
    const poisonRun = await chatStories.chatPoisonPillRefusedStory.run();
    const fullRun = await chatStories.chatPresenceAndReplyStory.run();
    const catchUpOverdueRun = await chatStories.chatMessagesCatchUpMissedAndOverdueStory.run();

    expect(flapRun.end.entity(ChatMessage, { id: "m-1" })).toEqual(
      expect.objectContaining({ text: "back online" }),
    );
    expect(poisonRun.end.entity(ChatMessage, { id: "m-1" })).toEqual(
      expect.objectContaining({ text: "ok-1" }),
    );
    expect(poisonRun.end.entity(ChatMessage, { id: "m-3" })).toEqual(
      expect.objectContaining({ text: "after-poison" }),
    );
    expect(poisonRun.evidence.filter(Evidence.$is("InvalidUpdate"))).toHaveLength(1);
    expect(poisonRun.evidence.some((e) => Evidence.$is("Issue")(e) && e.code === "Defect")).toBe(
      true,
    );
    expect(
      fullRun.checkpoints["presence-live"].read(chatFix.chatStreamsHub)?.memory.presence,
    ).toEqual(expect.objectContaining({ typing: ["ada"] }));
    expect(
      fullRun.checkpoints["presence-dropped"].read(chatFix.chatStreamsHub)?.memory.presence,
    ).toEqual(expect.objectContaining({ typing: [], notice: "Closed" }));
    expect(
      chatFix.PresenceMonitor.O.presence.get(
        fullRun.checkpoints["presence-dropped"].read(chatFix.dmPresenceMonitor)!.operations,
        { thread: "dm-1" },
      ),
    ).toEqual(
      Option.some(
        expect.objectContaining({
          value: undefined,
          drop: expect.objectContaining({ at: expect.any(Number) }),
          last: expect.objectContaining({ value: { typing: ["grace"] } }),
        }),
      ),
    );
    expect(fullRun.end.read(chatFix.generalStreamThread)?.memory.answer).toContain("Summarize");
    expect(fullRun.end.read(chatFix.generalStreamThread)?.memory.reply).toBe("Hi there");
    expect(
      Thread.O.reply.get(
        fullRun.checkpoints["unplaced-after-leave"].read(chatFix.generalStreamThread)!.operations,
        { thread: "general", runId: "run-1" },
      ),
    ).toEqual(Option.none());
    // ListenTable: the gone page's item lands in the store, and each gap repairs the subscribed
    // history page, so it is asked again after the join's read.
    expect(catchUpOverdueRun.end.entity(ChatMessage, { id: "m-2" })).toEqual(
      expect.objectContaining({ text: "kept" }),
    );
    expect(catchUpOverdueRun.end.read(Messages.page).length).toBeGreaterThan(1);
    expect(
      catchUpOverdueRun.checkpoints["overdue"]
        .read(chatFix.generalStreamThread)
        ?.issues.some((i) => i.code === "ReleaseOverdue"),
    ).toBe(true);
    expect(
      catchUpOverdueRun.checkpoints["settled"].read(chatFix.generalStreamThread)?.issues,
    ).toEqual([]);
  });

  it("Streams R2, R12, R16, I8, T4: draft/ops runs Collaborators inside Document racing Docs.save, emits FillsOtherKey, distinguishes cleared-in-place (filled: true) vs wiped-on-release (filled: false), and halts on an op refused mid-batch: Down { Defect }, the bookmark held before it, the rest unacked and re-delivered after a reload", async () => {
    const draftFix = await import("../../fixtures/draft/streams/ops-stream.ts");
    const collabRun = await draftFix.draftCollaborateAndSaveStory.run();
    const fillsRun = await draftFix.draftFillsOtherKeyStory.run();
    const wipeRun = await draftFix.draftWipeVsClearStory.run();

    const whileSavingSnap = collabRun.checkpoints["collab-while-saving"].read(
      draftFix.planWithOps,
    )!;

    expect(whileSavingSnap.memory.collaborators?.activeEditors).toEqual(["ada"]);
    expect(whileSavingSnap.memory.ops.map((o) => o.patch)).toEqual(["+collab"]);
    expect(
      Option.map(
        draftFix.DocumentWithOps.O.save.get(whileSavingSnap.operations, { id: "doc-1" }),
        (r) => r.pending,
      ),
    ).toEqual(Option.some(true));
    expect(collabRun.end.read(draftFix.planWithOps)?.memory.revision).toBe(2);
    expect(collabRun.end.read(draftFix.planWithOps)?.memory.ops.map((o) => o.author)).toEqual([
      "ada",
    ]);
    expect(
      fillsRun.evidence.some((e) => Evidence.$is("Reported")(e) && e.code === "FillsOtherKey"),
    ).toBe(true);

    const docStorageKey = `actor/${actorKey({
      machine: draftFix.DocumentWithOps.id,
      name: '{"id":"doc-1"}',
    })}`;

    const clearedStored = wipeRun.checkpoints["cleared-in-place"].records.stored.get(docStorageKey);

    const wipedStored = wipeRun.checkpoints["wiped-on-release"].records.stored.get(docStorageKey);

    expect(clearedStored).toBeDefined();
    expect(wipedStored).toBeDefined();

    const readOpsBookmark = (raw: string) => {
      const bm = decodeEnvelope(raw).body["bookmarks"];

      if (!Predicate.isObject(bm)) return undefined;
      const opsMap = bm["ops"];

      if (!Predicate.isObject(opsMap)) return undefined;
      const entry = opsMap['{"docId":"doc-1"}'];

      return Predicate.isObject(entry) ? entry : undefined;
    };

    expect(wipeRun.checkpoints["cleared-in-place"].read(draftFix.planWithOps)?.memory.ops).toEqual(
      [],
    );
    expect(readOpsBookmark(clearedStored!)?.["filled"]).toBe(true);
    expect(readOpsBookmark(wipedStored!)?.["filled"]).toBe(false);
    expect(wipeRun.end.read(draftFix.planWithOps)?.memory.ops.map((o) => o.seq)).toEqual([2]);

    const poisonRun = await draftFix.draftPoisonOpStory.run();
    const refused = poisonRun.checkpoints["refused"].read(draftFix.planWithOps)!;

    expect(refused.memory.ops.map((o) => o.seq)).toEqual([1]);
    expect(refused.memory.notice).toBe("ops-fail:Defect");
    expect(draftFix.DocumentWithOps.O.ops.get(refused.operations, { docId: "doc-1" })).toEqual(
      Option.some(
        expect.objectContaining({
          connection: "Down",
          failure: FeedFailure.Defect({ cause: "Refused" }),
        }),
      ),
    );
    expect(poisonRun.evidence.some((e) => Evidence.$is("Issue")(e) && e.code === "Defect")).toBe(
      true,
    );

    const refusedStored = poisonRun.checkpoints["refused"].records.stored.get(docStorageKey);

    expect(refusedStored).toBeDefined();
    expect(readOpsBookmark(refusedStored!)?.["at"]).toBe(1);
    expect(
      poisonRun.checkpoints["resumed"].read(draftFix.planWithOps)?.memory.ops.map((o) => o.seq),
    ).toEqual([1, 2, 3]);
  });

  it("Streams R5, R13, T4: dedicated UnplacedStream Story confirms O.x.get returns Option.none() and upstream never opens", async () => {
    const { stream } = await import("../../src/index.ts");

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
