import { Evidence } from "../../src/host/internals.ts";
import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { isDeleted } from "./views.ts";

// The risky timings of a write against the store (EntityStore `RecordQueueTable`, `ForcedRepairTable`,
// `ListenTable`, `EntityVersionJudge`; R9, I12, T4, T8): a page hidden while a write is on the wire,
// a retry behind another holder, a cancel answered as cancelled, a guard the server ignored, a Lost
// gap, a contested field, a forget mid-write, a hide or a reload while a write waits for its save to
// land, and a forced repair hearing `.gone`. Expected results are those rows.

describe("a write's timings against the store (EntityStore RecordQueueTable, T4, T8)", () => {
  it("RecordQueueTable (OnWire, pagehide): the record stays held while the page is hidden; at pageshow the parked ending is unknown, the forced repair lands and the waiter goes", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/pagehide-on-wire")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.adjust.hold())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .hide({ persisted: true })
      .checkpoint("hidden")
      .show({ persisted: true })
      .checkpoint("shown")
      .run();

    expect(run.checkpoints.hidden.read(LedgerServer.adjust)).toHaveLength(1);
    expect(run.checkpoints.shown.read(teller("t1"))?.memory.log).toEqual(["unsure a"]);
    expect(run.checkpoints.shown.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ uncertain: true }),
    );
    expect(run.checkpoints.shown.read(LedgerServer.adjust)).toHaveLength(2);
  });

  it("RecordQueueTable (Held, retry behind another holder), T4: the retry waits behind the other teller's write and is sent with its first base, no prediction, no rebase", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/retry-behind-holder")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.adjust.drop())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .world(LedgerServer.adjust.hold())
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .send(teller("t1"), Teller.E.RetryAdjust({ account: "a" }))
      .checkpoint("waiting")
      .world(LedgerServer.adjust.release())
      .checkpoint("sent")
      .run();

    const sent = (cut: typeof run.end) =>
      cut.read(LedgerServer.adjust).map((c) => [c.input.by, c.input.ifMatch]);

    expect(sent(run.checkpoints.waiting)).toEqual([
      [5, 1],
      [7, 1],
    ]);
    expect(run.checkpoints.waiting.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 107, uncertain: true }),
    );
    expect(sent(run.checkpoints.sent)).toEqual([
      [5, 1],
      [7, 1],
      [5, 1],
    ]);
  });

  it("RecordQueueTable (any phase, Cancelling answered unknown { Cancelled }), T8: the cancelled call keeps the mark and the hold until the forced repair settles", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/cancel-answered-cancelled")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.account.hold())
      .world(LedgerServer.adjust.hold())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .send(teller("t1"), Teller.E.CancelAdjust({ account: "a" }))
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .checkpoint("cancelled")
      .world(LedgerServer.account.release())
      .checkpoint("repaired")
      .run();

    expect(run.checkpoints.cancelled.read(teller("t1"))?.memory.log).toEqual(["unsure a"]);
    expect(run.checkpoints.cancelled.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ uncertain: true }),
    );
    expect(run.checkpoints.cancelled.read(LedgerServer.adjust)).toHaveLength(1);
    expect(run.checkpoints.repaired.read(LedgerServer.adjust)).toHaveLength(2);
  });

  it("GuardContradicted, T8: a waiting write sent over a base the store already knew was stale, which the server takes anyway, voids its guard once with GuardContradicted", async () => {
    const { ledgerStory, teller, Teller, LedgerServer, fakeFeed } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/guard-contradicted")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .world(LedgerServer.ignoreGuard({}))
      .world(LedgerServer.adjust.hold())
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .world(LedgerServer.setBalance({ id: "a", balance: 500 }))
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 2, id: "a", balance: 500, version: 2 },
        ),
      )
      .world(LedgerServer.adjust.release())
      .checkpoint("after")
      .run();

    expect(run.checkpoints.after.read(LedgerServer.adjust).map((c) => c.input.ifMatch)).toEqual([
      1, 1,
    ]);
    expect(run.evidence.filter((e) => Evidence.$is("GuardContradicted")(e))).toHaveLength(1);
  });

  it("ForcedRepairTable (Asking, loader answers .gone): a close whose answer is lost is settled by the tombstone the forced ask writes; one ask, no RepairOverdue, the queue frees", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/forced-repair-gone")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.closeAccount.close())
      .send(teller("t1"), Teller.E.Close({ account: "a" }))
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .checkpoint("settled")
      .run();

    expect(run.checkpoints.settled.read(LedgerServer.account)).toHaveLength(2);
    expect(run.evidence.some((e) => Evidence.$is("RepairOverdue")(e))).toBe(false);
    expect(isDeleted(run.checkpoints.settled.entity(Account, { id: "a" }))).toBe(true);
    expect(run.checkpoints.settled.read(LedgerServer.adjust)).toHaveLength(1);
  });
});

describe("an unbound hold yields (EntityStore Q7, RecordQueueTable)", () => {
  it("Story of the wrong ending, Q7 (late unbind): a write already waiting is sent once the hold in front of it is disposed", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/late-unbind-yields")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.account.never())
      .world(LedgerServer.adjust.drop())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .checkpoint("waiting")
      .dispose(teller("t1"))
      .checkpoint("yielded")
      .run();

    expect(run.checkpoints.waiting.read(LedgerServer.adjust).map((c) => c.input.by)).toEqual([5]);
    expect(run.checkpoints.yielded.read(LedgerServer.adjust).map((c) => c.input.by)).toEqual([
      5, 7,
    ]);
  });

  it("Story of the wrong ending, Q7: a live write never stalls behind an unbound hold; the hold yields, its mark stays uncertain while the live write is out, turns quiet on that write's success carrying the field, and unknown { Abandoned } is told when the identity is adopted again", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/unbound-hold-yields")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.account.never())
      .world(LedgerServer.adjust.drop())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .dispose(teller("t1"))
      .world(LedgerServer.adjust.hold())
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .checkpoint("yielded")
      .world(LedgerServer.adjust.release())
      .checkpoint("live-landed")
      .ensure(teller("t1"))
      .checkpoint("adopted")
      .run();

    expect(run.checkpoints.yielded.read(LedgerServer.adjust).map((c) => c.input.by)).toEqual([
      5, 7,
    ]);
    // MarkTable: a yield gives the mark up, still uncertain, until a read asked after it or a later success
    // carrying every field of the mark.
    expect(run.checkpoints.yielded.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ uncertain: true }),
    );
    // t2's success carries balance (107 at version 2): quiet, unconfirmed on balance; t1's older claim retires.
    expect(run.checkpoints["live-landed"].entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({
        balance: 107,
        version: 2,
        uncertain: false,
        unconfirmed: new Set(["balance"]),
      }),
    );
    // Disposal ends the first instance's memory, its "Outcome" with it; the adopter starts from its
    // initial memory and hears only the parked Abandoned.
    expect(run.checkpoints.adopted.read(teller("t1"))?.memory.reasons).toEqual(["Abandoned"]);
  });
});

// The yield check's events (EntityStore RecordQueueTable, "Yield check"): each can leave an unbound
// held head in front of a ready write. `account.never()` keeps every forced repair asking, so only a
// yield frees the queue.
describe("the yield check's events (EntityStore RecordQueueTable)", () => {
  it("RecordQueueTable yield check (forget): forgetting the holder frees its record and the waiting write is sent", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/yield-on-forget")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.account.never())
      .world(LedgerServer.adjust.drop())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .checkpoint("waiting")
      .dispose(teller("t1"), { how: "forget" })
      .checkpoint("freed")
      .run();

    expect(run.checkpoints.waiting.read(LedgerServer.adjust).map((c) => c.input.by)).toEqual([5]);
    expect(run.checkpoints.freed.read(LedgerServer.adjust).map((c) => c.input.by)).toEqual([5, 7]);
  });

  it("Story of the wrong ending, RecordQueueTable yield check (end by grace): the holder detached and ended by grace, with no sibling to adopt its lane, yields to the waiting write", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/yield-on-grace-end")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.account.never())
      .world(LedgerServer.adjust.drop())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .detach(teller("t1"))
      .checkpoint("detached")
      .advance("1 second")
      .checkpoint("ended")
      .run();

    expect(run.checkpoints.detached.read(LedgerServer.adjust).map((c) => c.input.by)).toEqual([5]);
    expect(run.checkpoints.ended.read(LedgerServer.adjust).map((c) => c.input.by)).toEqual([5, 7]);
  });

  it("Story of the wrong ending, RecordQueueTable yield check (a head goes Held): a disposed holder's write on the wire comes back unknown and goes Held, unbound, and yields at once", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/yield-on-going-held")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.account.never())
      .world(LedgerServer.adjust.hold())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .dispose(teller("t1"))
      .checkpoint("disposed")
      .world(LedgerServer.adjust.lose())
      .checkpoint("held")
      .run();

    expect(run.checkpoints.disposed.read(LedgerServer.adjust).map((c) => c.input.by)).toEqual([5]);
    expect(run.checkpoints.held.read(LedgerServer.adjust).map((c) => c.input.by)).toEqual([5, 7]);
  });

  it("Story of the wrong ending, RecordQueueTable yield check (boot restore, the write ahead leaves): two restored holds no actor binds both yield to a new write, the second once the first has left the front", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/yield-after-restore")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.adjust.drop())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .world(LedgerServer.adjust.drop())
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .checkpoint("both-held")
      .world(LedgerServer.account.never())
      .reload({ reattach: false })
      .ensure(teller("t3"))
      .send(teller("t3"), Teller.E.Adjust({ account: "a", by: 9 }))
      .checkpoint("sent")
      .run();

    expect(run.checkpoints["both-held"].read(LedgerServer.adjust).map((c) => c.input.by)).toEqual([
      5, 7,
    ]);
    expect(run.checkpoints.sent.read(LedgerServer.adjust).map((c) => c.input.by)).toEqual([
      5, 7, 9,
    ]);
  });
});

describe("forget, hide and reload mid-write (EntityStore RecordQueueTable)", () => {
  it("RecordQueueTable (WaitRecord, forget): forgetting the waiting teller removes its write before it is sent; the next writer goes after the holder", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/forget-waiting")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .ensure(teller("t3"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.adjust.hold())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .dispose(teller("t2"), { how: "forget" })
      .world(LedgerServer.adjust.release())
      .send(teller("t3"), Teller.E.Adjust({ account: "a", by: 9 }))
      .checkpoint("after")
      .run();

    expect(
      run.checkpoints.after.read(LedgerServer.adjust).map((c) => [c.input.by, c.input.ifMatch]),
    ).toEqual([
      [5, 1],
      [9, 2],
    ]);
  });

  it("RecordQueueTable (any phase, a sent head a forget leaves settling): forgetting the teller whose write is on the wire keeps its entry until the answer lands; the waiter is then rebased and sent", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/forget-on-wire")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.adjust.hold())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .dispose(teller("t1"), { how: "forget" })
      .checkpoint("forgotten")
      .world(LedgerServer.adjust.release())
      .checkpoint("answered")
      .run();

    expect(run.checkpoints.forgotten.read(LedgerServer.adjust)).toHaveLength(1);
    expect(
      run.checkpoints.answered.read(LedgerServer.adjust).map((c) => [c.input.by, c.input.ifMatch]),
    ).toEqual([
      [5, 1],
      [7, 2],
    ]);
    expect(run.checkpoints.answered.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 112, uncertain: false }),
    );
  });

  it("RecordQueueTable (Acknowledging, pagehide): a write waiting for its save sends nothing while hidden; the save landing sends it", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("./ledger.ts");
    const { Fake } = await import("../../src/host/testing/index.ts");

    const run = await ledgerStory("ledger/ack-hidden")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(Fake.storage.hold())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .hide()
      .checkpoint("hidden")
      .show()
      .world(Fake.storage.release())
      .checkpoint("landed")
      .run();

    expect(run.checkpoints.hidden.read(LedgerServer.adjust)).toHaveLength(0);
    expect(run.checkpoints.landed.read(LedgerServer.adjust)).toHaveLength(1);
  });

  it("RecordQueueTable (Acknowledging, reload): a reload before the save lands restores no head and no claim; nothing is sent and nothing reads uncertain", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer } = await import("./ledger.ts");
    const { Fake } = await import("../../src/host/testing/index.ts");

    const run = await ledgerStory("ledger/ack-reloaded")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(Fake.storage.hold())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .reload()
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .checkpoint("reloaded")
      .run();

    expect(run.checkpoints.reloaded.read(LedgerServer.adjust)).toHaveLength(0);
    expect(run.checkpoints.reloaded.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 100, uncertain: false, predicted: new Set() }),
    );
  });
});

describe("gaps and contests (EntityStore ListenTable, EntityVersionJudge 2c)", () => {
  it("ListenTable (Lost): a catch-up that answers gone marks covered fields unconfirmed and refetches the covered answer with a subscriber", async () => {
    const { unconfirmedOf, ledgerStory, teller, Teller, Account, LedgerServer, fakeFeed } =
      await import("./ledger.ts");

    const { Feed } = await import("../../src/index.ts");

    const run = await ledgerStory("ledger/lost-gap")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .checkpoint("live")
      .world(fakeFeed.down({ branch: "north" }, "drop"))
      .advance("1 second")
      .world(fakeFeed.live({ branch: "north" }, { head: 9 }))
      .world(LedgerServer.branch.hold())
      .world(fakeFeed.catchUpPage({ branch: "north" }, Feed.gone({ reason: "trimmed" })))
      .checkpoint("lost")
      .run();

    expect(
      unconfirmedOf(Option.fromUndefinedOr(run.checkpoints.lost.entity(Account, { id: "b" }))),
    ).toContain("balance");
    expect(run.checkpoints.lost.read(LedgerServer.branch).length).toBe(
      run.checkpoints.live.read(LedgerServer.branch).length + 1,
    );
  });

  it("ContestTable (none, Equal differing; Contested, settling answer): a frame at the stored version with a different value is contested once; the stored value stays until the refetch asked after it settles the field with the server's answer", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer, fakeFeed } =
      await import("./ledger.ts");

    const run = await ledgerStory("ledger/contested-field")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .checkpoint("live")
      .world(LedgerServer.branch.hold())
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 2, id: "a", balance: 999, version: 1 },
        ),
      )
      .checkpoint("contested")
      .world(LedgerServer.setBalance({ id: "a", balance: 300 }))
      .world(LedgerServer.branch.release())
      .checkpoint("settled")
      .run();

    expect(run.checkpoints.contested.read(LedgerServer.branch).length).toBe(
      run.checkpoints.live.read(LedgerServer.branch).length + 1,
    );
    expect(run.checkpoints.contested.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 100, version: 1 }),
    );
    expect(run.checkpoints.settled.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 300, version: 2 }),
    );
    expect(run.evidence.filter((e) => Evidence.$is("ContestedField")(e))).toHaveLength(1);
  });

  it("ContestTable (Contested, Greater; then Lower): a version 2 frame during the contest applies and ends it; the version 1 refetch landing after is Stale and never lowers the field (I5)", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer, fakeFeed } =
      await import("./ledger.ts");

    const run = await ledgerStory("ledger/contest-newer-frame")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .world(LedgerServer.branch.hold())
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 2, id: "a", balance: 999, version: 1 },
        ),
      )
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 3, id: "a", balance: 300, version: 2 },
        ),
      )
      .checkpoint("newer")
      .world(LedgerServer.branch.release())
      .checkpoint("refetch-landed")
      .run();

    expect(run.checkpoints.newer.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 300, version: 2 }),
    );
    expect(run.checkpoints["refetch-landed"].entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 300, version: 2 }),
    );
    expect(run.evidence.filter((e) => Evidence.$is("ContestedField")(e))).toHaveLength(1);
    expect(run.evidence.some((e) => Evidence.$is("Stale")(e))).toBe(true);
  });

  it("ContestTable (Contested, Equal from a frame): a second differing frame at the same version is absorbed; one contest, one refetch, and the refetch settles it", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer, fakeFeed } =
      await import("./ledger.ts");

    const run = await ledgerStory("ledger/contest-absorbs")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(fakeFeed.live({ branch: "north" }, { proof: "ok" }))
      .checkpoint("live")
      .world(LedgerServer.branch.hold())
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 2, id: "a", balance: 999, version: 1 },
        ),
      )
      .world(
        fakeFeed.emit(
          { branch: "north" },
          { kind: "account", seq: 3, id: "a", balance: 777, version: 1 },
        ),
      )
      .checkpoint("absorbed")
      .world(LedgerServer.branch.release())
      .checkpoint("settled")
      .run();

    expect(run.checkpoints.absorbed.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 100, version: 1 }),
    );
    expect(run.checkpoints.absorbed.read(LedgerServer.branch).length).toBe(
      run.checkpoints.live.read(LedgerServer.branch).length + 1,
    );
    expect(run.checkpoints.settled.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 100, version: 1 }),
    );
    expect(run.evidence.filter((e) => Evidence.$is("ContestedField")(e))).toHaveLength(1);
  });
});
