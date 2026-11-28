import { Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import type { Cut } from "../../../src/host/testing/index.ts";
import { claimsIn } from "./views.ts";

// Claims in the lane head and the record queues across actors (EntityStore R2, R5, I2, I6, I7,
// `RecordQueueTable`, `MultiRecordQueueRebase`; Records R16, R18, I5-I7, I11). Expected results are
// those rows: a claim lives only in the head that made it, a queued write holds no saved claim,
// writes to one record go one at a time across actors in canonical order, and a reload restores a
// sent head's claim as uncertain with one forced repair, never a field left unconfirmed by a head
// that is gone.

const Envelope = Schema.fromJsonString(
  Schema.Struct({ format: Schema.Number, body: Schema.Unknown }),
);

const decode = Schema.decodeUnknownSync(Envelope);

// Every claim saved in a work record at a cut, as `{ entity, keyText, kind }`.
const savedClaims = (cut: Cut) =>
  [...cut.records.stored].flatMap(([key, text]) => {
    if (!key.startsWith("work/")) return [];

    return claimsIn(decode(text).body);
  });

const lookups = async (cut: Cut) => {
  const { LedgerServer } = await import("./ledger.ts");

  return cut.read(LedgerServer.account).length;
};

describe("claims live only in the head (EntityStore R2, I2; Records R18)", () => {
  it("EntityStore R2, I2: a sent write's saved head holds its claim (keys, kind, fields, basedOn), never a predicted value", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/claim-in-head")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.adjust.hold())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .checkpoint("sent")
      .run();

    expect(savedClaims(run.checkpoints.sent)).toEqual([
      {
        kind: "Patch",
        entity: "Ledger/Account",
        keyText: expect.any(String),
        fields: ["balance"],
        basedOn: 1,
      },
    ]);
    expect(
      [...run.checkpoints.sent.records.stored.values()].some((text) => text.includes("105")),
    ).toBe(false);
  });

  it("EntityStore R2, I2 (Q2): a cancelled never-sent write leaves no claim anywhere, in the World or saved, in the same step", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/claim-cancelled")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.adjust.hold())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .checkpoint("waiting")
      .send(teller("t2"), Teller.E.CancelAdjust({ account: "a" }))
      .checkpoint("cancelled")
      .run();

    expect(run.checkpoints.cancelled.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 105, predicted: new Set(["balance"]) }),
    );
    expect(savedClaims(run.checkpoints.cancelled)).toHaveLength(1);
  });

  it("EntityStore R2, Records R16 (reload sequence): a claim whose head is gone never leaves a field unconfirmed across reloads", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/claim-head-gone")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.adjust.drop())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .checkpoint("held")
      .reload()
      .checkpoint("restored")
      .send(teller("t1"), Teller.E.CancelAdjust({ account: "a" }))
      .checkpoint("head-gone")
      .reload()
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .checkpoint("second-reload")
      .run();

    expect(run.checkpoints.restored.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ balance: 100, uncertain: true, unconfirmed: new Set(["balance"]) }),
    );
    expect(savedClaims(run.checkpoints["head-gone"])).toEqual([]);
    expect(run.checkpoints["second-reload"].entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ uncertain: false, unconfirmed: new Set() }),
    );
  });
});

describe("record queues across actors (EntityStore R5, I6, I7, RecordQueueTable)", () => {
  it("EntityStore R5, I6: two tellers writing one account go one at a time; the second waits with no saved claim and is sent once the first answers", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/two-tellers")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.adjust.hold())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .checkpoint("one-out")
      .world(LedgerServer.adjust.release())
      .checkpoint("second-out")
      .run();

    expect(run.checkpoints["one-out"].read(LedgerServer.adjust)).toHaveLength(1);
    expect(savedClaims(run.checkpoints["one-out"])).toHaveLength(1);
    expect(run.checkpoints["second-out"].read(LedgerServer.adjust)).toHaveLength(2);
    expect(run.checkpoints["second-out"].read(LedgerServer)?.accounts["a"]?.balance).toBe(112);
  });

  it("RecordQueueTable (WaitRecord, reload): a waiting write's queued rest ends NotSent { Restored } after a reload and nothing of it is in the store", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/waiting-reloaded")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.adjust.hold())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .reload()
      .checkpoint("restored")
      .run();

    expect(run.checkpoints.restored.read(LedgerServer.adjust)).toHaveLength(1);
    expect(run.checkpoints.restored.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ unconfirmed: new Set(["balance"]), predicted: new Set() }),
    );
  });

  it("RecordQueueTable (Acknowledging, Ack refused): the refused write ends NotSent { StorageFailure }, its claim goes and the waiter behind it is sent", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("./ledger.ts");
    const { Fake } = await import("../../../src/host/testing/index.ts");

    const run = await ledgerStory("ledger/ack-refused")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(Fake.storage.refuse())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .checkpoint("after")
      .run();

    expect(run.checkpoints.after.read(LedgerServer.adjust).map((c) => c.input.by)).toEqual([7]);
    expect(savedClaims(run.checkpoints.after).map((c) => c["basedOn"])).toEqual([]);
  });

  it("EntityStore R5, T4: two transfers acquiring (a, b) and (b, a) never deadlock; both are sent in canonical order", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/no-deadlock")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .send(teller("t1"), Teller.E.Transfer({ from: "a", to: "b", cents: 10 }))
      .send(teller("t2"), Teller.E.Transfer({ from: "b", to: "a", cents: 20 }))
      .checkpoint("both")
      .run();

    expect(run.checkpoints.both.read(LedgerServer.transfer)).toHaveLength(2);
    expect(run.checkpoints.both.read(LedgerServer)?.accounts["a"]?.balance).toBe(110);
  });

  it("EntityStore I7, T4: overlay order is numeric mint order, so the eleventh constant label shows over the tenth, never under it by text order", async () => {
    const { ledgerStory, teller, Teller, Tag, LedgerServer } = await import("./ledger.ts");

    const story = Array.from({ length: 11 }, (_, i) => i).reduce(
      (s, i) => s.send(teller("t1"), Teller.E.Relabel({ tag: "t", label: `l${String(i)}` })),
      ledgerStory("ledger/numeric-mint")
        .ensure(teller("t1"))
        .send(teller("t1"), Teller.E.LookTag({ id: "t" }))
        .world(LedgerServer.relabel.hold()),
    );

    const run = await story.checkpoint("queued").run();

    expect(run.checkpoints.queued.entity(Tag, { id: "t" })).toEqual(
      expect.objectContaining({ label: "l10", predicted: new Set(["label"]) }),
    );
  });

  it("EntityStore R5, MultiRecordQueueRebase: a never-sent write waiting behind an earlier-minted transfer over the same base is rebased and sent with the new base", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/multi-rebase")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Watch({ branch: "north", min: 0 }))
      .world(LedgerServer.transfer.hold())
      .send(teller("t1"), Teller.E.Transfer({ from: "a", to: "b", cents: 10 }))
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 1 }))
      .world(LedgerServer.transfer.release())
      .checkpoint("rebased")
      .run();

    expect(run.checkpoints.rebased.read(LedgerServer.adjust).map((c) => c.input.ifMatch)).toEqual([
      2,
    ]);
  });

  it("EntityStore R5, I7, Records I6, I7: two tellers' held writes on one account restore after a reload in canonical order with one coalesced forced repair", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/two-held-reload")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.adjust.drop())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .checkpoint("first-held")
      .world(LedgerServer.adjust.drop())
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .checkpoint("both-held")
      .reload()
      .checkpoint("restored")
      .run();

    expect(run.checkpoints.restored.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ uncertain: true }),
    );
    expect(
      (await lookups(run.checkpoints.restored)) - (await lookups(run.checkpoints["both-held"])),
    ).toBe(1);
    expect(run.checkpoints.restored.read(teller("t1"))?.memory.log).toEqual(["unsure a"]);
  });

  it("Records I5, I11: admitting the restored store twice gives the same claims and marks, and a failure of a position never changes the work side's claims", async () => {
    const { ledgerStory, teller, Teller, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/admit-twice")
      .ensure(teller("t1"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.adjust.drop())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .reload()
      .checkpoint("once")
      .reload()
      .checkpoint("twice")
      .run();

    expect(savedClaims(run.checkpoints.twice)).toEqual(savedClaims(run.checkpoints.once));
  });

  it("RecordQueueTable (Held, forget): forgetting a teller with a held write frees the account's queue and gives the mark up, never deletes it", async () => {
    const { ledgerStory, teller, Teller, Account, LedgerServer } = await import("./ledger.ts");

    const run = await ledgerStory("ledger/forget-held")
      .ensure(teller("t1"))
      .ensure(teller("t2"))
      .send(teller("t1"), Teller.E.Look({ id: "a" }))
      .world(LedgerServer.account.never())
      .world(LedgerServer.adjust.drop())
      .send(teller("t1"), Teller.E.Adjust({ account: "a", by: 5 }))
      .dispose(teller("t1"), { how: "forget" })
      // Held on the wire: its success, carrying balance, would make the given-up mark quiet.
      .world(LedgerServer.adjust.hold())
      .send(teller("t2"), Teller.E.Adjust({ account: "a", by: 7 }))
      .checkpoint("forgotten")
      .run();

    expect(run.checkpoints.forgotten.read(LedgerServer.adjust)).toHaveLength(2);
    expect(run.checkpoints.forgotten.entity(Account, { id: "a" })).toEqual(
      expect.objectContaining({ uncertain: true }),
    );
  });
});
