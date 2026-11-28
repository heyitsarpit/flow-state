import { Evidence } from "../../src/host/internals.ts";
import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import type { Cut } from "../../src/host/testing/index.ts";

// Unknown endings, the forced repair and the marks (EntityStore R9, I12, `ForcedRepairTable`,
// `MarkTable`, `RecordQueueTable` Held rows). Expected results are those rows: an unknown keeps its
// prediction and holds the record until one forced repair settles, asked at most
// `forcedRepairMaxAsks` times; an interrupted ask is no failure; a given-up mark becomes quiet only
// by a read asked at or after the give-up, never by a frame; a quiet mark ends only by guarded proof.

const asks = async (cut: Cut) => {
  const { LedgerServer } = await import("./ledger.ts");

  return cut.read(LedgerServer.account).length;
};

describe("the forced repair (EntityStore R9, I12, ForcedRepairTable)", () => {
  it("ForcedRepairTable (absent, unknown): one prioritized ask; the prediction and the hold stay until it lands, then the queue is released", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/forced-repair-one-ask")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.account.hold())
      .world(LedgerServer.adjust.drop())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .checkpoint("asking")
      .world(LedgerServer.account.release())
      .checkpoint("landed")
      .run();

    expect(run.checkpoints.asking.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 112, uncertain: true, predicted: new Set(["balance"]) }),
    );
    expect(run.checkpoints.asking.read(LedgerServer.adjust)).toHaveLength(1);
    expect(run.evidence.some((e) => Evidence.$is("RecordHeld")(e))).toBe(true);
    expect(run.checkpoints.landed.read(LedgerServer.adjust)).toHaveLength(2);
    expect((await asks(run.checkpoints.landed)) - (await asks(run.checkpoints.asking))).toBe(0);
  });

  it("ForcedRepairTable (Asking, fails): asked again up to forcedRepairMaxAsks (3), then RepairOverdue with the hold and the mark kept", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/forced-repair-overdue")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.account.drop({ times: 3 }))
      .world(LedgerServer.adjust.drop())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .checkpoint("overdue")
      .run();

    expect((await asks(run.checkpoints.overdue)) - 1).toBe(3);
    expect(run.evidence.filter((e) => Evidence.$is("RepairOverdue")(e))).toHaveLength(1);
    expect(run.checkpoints.overdue.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ uncertain: true }),
    );
  });

  it("ForcedRepairTable (Asking, interrupted): three pagehides during the ask count no failure; each resume asks again and no RepairOverdue is raised", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/forced-repair-pagehide")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.account.hold({ times: 3 }))
      .world(LedgerServer.adjust.drop())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .hide({ persisted: true })
      .show({ persisted: true })
      .hide({ persisted: true })
      .show({ persisted: true })
      .hide({ persisted: true })
      .show({ persisted: true })
      .checkpoint("resumed")
      .run();

    expect(run.evidence.some((e) => Evidence.$is("RepairOverdue")(e))).toBe(false);
    // The Look's read, then the forced ask and one ask per resume, as the sibling Story counts.
    expect((await asks(run.checkpoints.resumed)) - 1).toBe(4);
  });

  it("ForcedRepairTable (Asking, interrupted, resumed by a public call): a send while hidden resumes the parked ask as pageshow does, still no failure", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/forced-repair-send-while-hidden")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.account.hold())
      .world(LedgerServer.adjust.drop())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .hide({ persisted: true })
      .send(teller("t1"), Teller.E.Look({ id: "b" }))
      .checkpoint("resumed")
      .run();

    expect(run.evidence.some((e) => Evidence.$is("RepairOverdue")(e))).toBe(false);
    expect(run.checkpoints.resumed.read(LedgerServer.account).map((c) => c.input.id)).toEqual([
      "a",
      "a",
      "a",
      "b",
    ]);
  });

  it("ForcedRepairTable (absent, no carrier): a record no answer or loader carries settles at once without a lookup, frees the queue, drops the touched field, keeps the mark", async () => {
    const { Story } = await import("../../src/host/testing/index.ts");
    const { runRules } = await import("../../fixtures/rules.ts");

    const { chatSetup: chatMessagesSetup, general } = await import("../../fixtures/chat/app.ts");
    const { Thread } = await import("../../fixtures/chat/machines/thread.ts");

    const { ThreadSummary } = await import("../../fixtures/chat/domain/messages.ts");

    const { Messages, ThreadMessagesFake } =
      await import("../../fixtures/chat/domain/messages-server.ts");

    const { fakePushed } = await import("../../fixtures/chat/server/domain-fakes.ts");

    const { ChatMessagesStreamApi, PresenceStreamApi } =
      await import("../../fixtures/chat/streams/adapters.ts");

    const { fakeChatPresence, fakeChatReply } =
      await import("../../fixtures/chat/streams/chat-streams.ts");

    const { ReplyStreamApi } = await import("../../fixtures/chat/streams/reply-stream.ts");

    const { AssistantFake, UploadsFake } = await import("../../fixtures/chat/server/layer.ts");

    const run = await Story.app(chatMessagesSetup, {
      id: "chat/read-mark-no-carrier",
      fixtures: [
        AssistantFake,
        UploadsFake,
        ThreadMessagesFake,
        fakePushed.layer(ChatMessagesStreamApi),
        fakeChatPresence.layer(PresenceStreamApi),
        fakeChatReply.layer(ReplyStreamApi),
      ],
      runRules,
    })
      .world(Messages.markRead.drop())
      .ensure(general)
      .send(general, Thread.E.Open())
      .checkpoint("unsure")
      .run();

    expect(run.checkpoints.unsure.read(Messages.inbox)).toEqual([]);
    expect(run.checkpoints.unsure.entity(ThreadSummary, { thread: "general" })).toEqual(
      expect.objectContaining({ uncertain: true }),
    );
  });

  it("ForcedRepairTable (news joins the running ask): a frame with a newer value landing during the ask asks nothing more", async () => {
    const { ledgerStory, teller, Teller, LedgerServer, fakeFeed } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/news-joins")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .world(LedgerServer.account.hold())
      .world(LedgerServer.adjust.drop())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .checkpoint("asking")
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 9, id: "a", balance: 999, version: 9 },
        ),
      )
      .world(LedgerServer.account.release())
      .checkpoint("settled")
      .run();

    expect((await asks(run.checkpoints.settled)) - (await asks(run.checkpoints.asking))).toBe(0);
  });

  it("ForcedRepairTable (another read placing the record): a read asked after the unknown that places the record settles the forced repair and resets the count", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/other-read-settles")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.account.never())
      .world(LedgerServer.adjust.drop())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .send(teller("t2"), Teller.E.Watch({ branch: "north", min: 0 }))
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .checkpoint("after-list")
      .run();

    expect(run.checkpoints["after-list"].read(LedgerServer.adjust)).toHaveLength(2);
  });

  it("ForcedRepairTable (Life.Disposing): disposal asks no new forced repair; the saved Held head restores it at the next boot, told once", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/disposing-no-repair")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.adjust.hold())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .disposeRuntime()
      .checkpoint("disposed")
      .reload()
      .checkpoint("rebooted")
      .run();

    expect((await asks(run.checkpoints.disposed)) - 1).toBe(0);
    expect((await asks(run.checkpoints.rebooted)) - 1).toBe(1);
    expect(
      run.checkpoints.rebooted.read(teller("t1"))?.memory.log.filter((l) => l === "unsure a"),
    ).toHaveLength(1);
  });
});

describe("marks (EntityStore R9, I12, MarkTable)", () => {
  it("MarkTable (Held, own success): only its own Attempt's success ends the mark; a later write's success and reads do not", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/held-mark-own-success")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.adjust.close())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .send(teller("t2"), Teller.E.Look({ id: "a" }))
      .checkpoint("others-done")
      .send(teller("t1"), Teller.E.RetryAdjust({ account: "a" }))
      .checkpoint("own-success")
      .run();

    expect(run.checkpoints["others-done"].entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ uncertain: true }),
    );
    expect(run.checkpoints["own-success"].entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ uncertain: false }),
    );
  });

  it("MarkTable (given up, frame): after a cancel gives the mark up, a pushed frame demotes nothing; a read asked after the give-up makes it quiet", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer, fakeFeed } =
      await import("./ledger.ts");

    const run = await ledgerStory("ledger/given-up-frame")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .world(LedgerServer.account.never())
      .world(LedgerServer.adjust.drop())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .send(teller("t1"), Teller.E.CancelAdjust({ account: "a" }))
      .world(LedgerServer.branch.hold())
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 5, id: "a", balance: 105, version: 2 },
        ),
      )
      .checkpoint("after-frame")
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 1 }))
      .checkpoint("after-read")
      .run();

    expect(run.checkpoints["after-frame"].entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ uncertain: true }),
    );
    // The read makes the mark quiet; the frame's version 2, past its base, is a guarded proof.
    expect(run.checkpoints["after-read"].entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ uncertain: false, unconfirmed: new Set() }),
    );
  });

  it("MarkTable (Quiet, guarded proof): a version equal to the base proves nothing; a version strictly past it ends the quiet mark", async () => {
    const { editProvedByVersion } = await import("../../fixtures/chat/domain/messages-stories.ts");

    const { ChatMessage } = await import("../../fixtures/chat/domain/messages.ts");

    const run = await editProvedByVersion.run();

    // The quiet doubt is hidden while the covering session is live (MarkTable); the equal version
    // applies nothing of the edit.
    expect(run.checkpoints["equal-version"].entity(ChatMessage, { id: "m1" })).toEqual(
      expect.objectContaining({ text: "hello 1", uncertain: false }),
    );
    expect(run.checkpoints.proved.entity(ChatMessage, { id: "m1" })).toEqual(
      expect.objectContaining({ text: "hello, edited", uncertain: false, unconfirmed: new Set() }),
    );
  });

  it("MarkTable (given up and Quiet, reload): no mark is saved; after a reload the record starts stale and its covered answer refetches", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/quiet-reload")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(LedgerServer.adjust.drop())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .send(teller("t1"), Teller.E.CancelAdjust({ account: "a" }))
      .checkpoint("quiet")
      .reload()
      .checkpoint("reloaded")
      .run();

    expect(run.checkpoints.reloaded.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ uncertain: false, unconfirmed: new Set() }),
    );
    expect(run.checkpoints.reloaded.read(LedgerServer.branch).length).toBeGreaterThan(
      run.checkpoints.quiet.read(LedgerServer.branch).length,
    );
  });

  it("MarkTable (Quiet, live covers session): a quiet doubt is hidden while a covering session with no open gap watches it, and shown again once a gap opens", async () => {
    const { unconfirmedOf, ledgerStory, teller, Teller, Account, LedgerServer, fakeFeed } =
      await import("./ledger.ts");

    const run = await ledgerStory("ledger/quiet-hidden")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .world(LedgerServer.adjust.drop())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .send(teller("t1"), Teller.E.CancelAdjust({ account: "a" }))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .checkpoint("hidden")
      .world(fakeFeed.down({ branch: "north" }, "drop"))
      .advance("1 second")
      .world(LedgerServer.branch.hold())
      .world(fakeFeed.live({ branch: "north" }, { restartAt: 1 }))
      .checkpoint("gap")
      .run();

    expect(run.checkpoints.hidden.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ uncertain: false, unconfirmed: new Set() }),
    );
    expect(
      unconfirmedOf(Option.fromUndefinedOr(run.checkpoints.gap.entity(Account, { id: "a" }))),
    ).toEqual(expect.arrayContaining(["balance", "branch", "owner"]));
  });
});
