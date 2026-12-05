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

  it("EntityStepOrder 6, 7 (forget right after a success lands; a machine cannot forget itself): the confirmed field lands and the queue frees for the other teller", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/forget-after-success")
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

  it("EntityStepOrder 6, RecordQueueTable (Held, retry first in every target): the unknown's own handler retries in the step it ends; the re-send goes at once with no prediction and no rebase, and the forced repair landing meanwhile frees nothing", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/retry-in-own-handler")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .send(teller("t1"), Teller.E.RetryOnUnsure())
      .world(LedgerServer.account.hold())
      .world(LedgerServer.adjust.drop(), LedgerServer.adjust.hold())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .checkpoint("resent")
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .world(LedgerServer.account.release())
      .checkpoint("repair-landed")
      .run();

    const sent = (cut: typeof run.end) =>
      cut.read(LedgerServer.adjust).map((c) => [c.input.by, c.input.ifMatch]);

    expect(sent(run.checkpoints.resent)).toEqual([
      [5, 1],
      [5, 1],
    ]);
    expect(run.checkpoints.resent.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 100, uncertain: true, predicted: new Set() }),
    );
    expect(sent(run.checkpoints["repair-landed"])).toHaveLength(2);
  });

  it("EntityStepOrder 6, RecordQueueTable (Held, a cancel's end), R2: the unknown's own handler gives the write up; the queue frees in that step and the waiter is sent, while the released claim's prediction stays until the forced repair lands", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/give-up-in-own-handler")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .send(teller("t1"), Teller.E.GiveUpOnUnsure())
      .world(LedgerServer.account.hold())
      .world(LedgerServer.adjust.hold())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .world(LedgerServer.adjust.hold())
      .world(LedgerServer.adjust.lose())
      .checkpoint("given-up")
      .world(LedgerServer.account.release())
      .checkpoint("repair-landed")
      .run();

    expect(run.checkpoints["given-up"].read(LedgerServer.adjust).map((c) => c.input.by)).toEqual([
      5, 7,
    ]);
    expect(run.checkpoints["given-up"].entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 112, uncertain: true }),
    );
    // `lose` lets the server apply the +5 (105 at version 2); the forced repair reads that back, the
    // released claim goes with it, and t2's +7, still on the wire, replays over the new base.
    expect(run.checkpoints["repair-landed"].entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({
        balance: 112,
        version: 2,
        uncertain: false,
        predicted: new Set(["balance"]),
        unconfirmed: new Set(["balance"]),
      }),
    );
  });

  it("EntityStepOrder (each input its own step): three tellers' relabels of one tag are sent in mint order, each promoted by the settle before it", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/three-settle")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .ensure(teller("t3"))
      .send(teller("t1"), Teller.E.LookTag({ id: "t" }))
      .world(LedgerServer.relabel.hold({ times: 3 }))
      .send(teller("t1"), Teller.E.Relabel({ tag: "t", label: "silver" }))
      .send(teller("t3"), Teller.E.Relabel({ tag: "t", label: "bronze" }))
      .send(teller("t2"), Teller.E.Relabel({ tag: "t", label: "gold" }))
      .checkpoint("one-out")
      .world(LedgerServer.relabel.release())
      .checkpoint("two-out")
      .world(LedgerServer.relabel.release())
      .checkpoint("three-out")
      .run();

    const labels = (cut: typeof run.end) =>
      cut.read(LedgerServer.relabel).map((c) => c.input.label);

    expect(labels(run.checkpoints["one-out"])).toEqual(["silver"]);
    expect(labels(run.checkpoints["two-out"])).toEqual(["silver", "bronze"]);
    expect(labels(run.checkpoints["three-out"])).toEqual(["silver", "bronze", "gold"]);
  });
});
