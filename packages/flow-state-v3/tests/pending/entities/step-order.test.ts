import { describe, expect, it } from "vite-plus/test";

// One order for every store input in one core step (EntityStore `EntityStepOrder`): the store's
// effects first (judge, retire, pop and promote, marks, repairs), the machine's ending after, and
// one capture and one publication for all of it. Expected results are its seven steps and its case.

describe("the store first, the ending after (EntityStore EntityStepOrder)", () => {
  it("EntityStepOrder 3, 6 (the Spec's case): a success whose handler commits on the same record queues the new write behind the waiter the success promoted, which goes first with the rebased base", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/handler-commits-same-record")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .send(teller("t1"), Teller.E.FollowUp())
      .world(LedgerServer.adjust.hold())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .world(LedgerServer.adjust.hold({ times: 2 }))
      .world(LedgerServer.adjust.release())
      .checkpoint("first-settled")
      .world(LedgerServer.adjust.release())
      .checkpoint("waiter-settled")
      .run();

    const sent = (cut: typeof run.end) =>
      cut.read(LedgerServer.adjust).map((c) => [c.input.by, c.input.ifMatch]);

    expect(sent(run.checkpoints["first-settled"])).toEqual([
      [5, 1],
      [7, 2],
    ]);
    expect(sent(run.checkpoints["waiter-settled"])).toEqual([
      [5, 1],
      [7, 2],
      [1, 3],
    ]);
  });

  it("EntityStepOrder 6: the follow-up a success's own handler commits predicts over the base the success installed, never over the old one", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/handler-follow-up")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .send(teller("t1"), Teller.E.FollowUp())
      .world(LedgerServer.adjust.hold({ times: 2 }))
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .world(LedgerServer.adjust.release())
      .checkpoint("follow-up")
      .run();

    expect(run.checkpoints["follow-up"].entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 106, version: 2, predicted: new Set(["balance"]) }),
    );
  });

  it("EntityStepOrder 7: no saved cut shows a success's confirmed field without the waiter's Ack it promoted, or the reverse", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/one-capture")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.adjust.hold({ times: 2 }))
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .world(LedgerServer.adjust.release())
      .checkpoint("after")
      .run();

    const batches = run.checkpoints.after.records.batches;

    const waiterAck = batches
      .filter((b) => b.keys.some((k) => k.startsWith("work/") && k.includes("t2")))
      .at(-1);

    expect(waiterAck?.keys.some((k) => k.startsWith("entity/"))).toBe(true);
  });

  it("EntityStepOrder 6 (handler forgets its own actor): a success whose handler forgets the actor still lands the confirmed field and frees the queue for the other teller", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/handler-forgets")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.adjust.hold())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .world(LedgerServer.adjust.release())
      .dispose(teller("t1"), { how: "forget" })
      .checkpoint("forgotten")
      .run();

    expect(run.checkpoints.forgotten.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 112, uncertain: false }),
    );
    expect(run.checkpoints.forgotten.read(LedgerServer.adjust)).toHaveLength(2);
  });

  it("EntityStepOrder 6, RecordQueueTable (Held, retry first in every target): retrying from the unknown's own handler re-sends at once with no prediction and no rebase; the forced repair settling meanwhile frees nothing", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/retry-in-own-handler")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.account.hold())
      .world(LedgerServer.adjust.lose())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .world(LedgerServer.adjust.hold())
      .send(teller("t1"), Teller.E.RetryAdjust({ account: "a" }))
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .world(LedgerServer.account.release())
      .checkpoint("repair-landed")
      .run();

    const cut = run.checkpoints["repair-landed"];

    expect(cut.read(LedgerServer.adjust).map((c) => [c.input.by, c.input.ifMatch])).toEqual([
      [5, 1],
      [5, 1],
    ]);
    expect(cut.entity(Account, { id: "a" })).toEqual(expect.objectContaining({ uncertain: true }));
  });

  it("EntityStepOrder (each input its own step): two writes settling one after the other each promote their own waiters in mint order", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/two-settle")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .ensure(teller("t3"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(LedgerServer.adjust.hold({ times: 2 }))
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 1 }))
      .send(teller("t2"), Teller.E.Adjust({ account: "b", by: 2 }))
      .send(teller("t3"), Teller.E.Transfer({ from: "a", to: "b", cents: 3 }))
      .world(LedgerServer.adjust.release(), LedgerServer.adjust.release())
      .checkpoint("all")
      .run();

    expect(run.checkpoints.all.read(LedgerServer.transfer)).toHaveLength(1);
    expect(run.checkpoints.all.read(LedgerServer)?.accounts["b"]?.balance).toBe(55);
  });
});
