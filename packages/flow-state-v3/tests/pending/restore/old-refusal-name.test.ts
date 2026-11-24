import { Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { account } from "../../../fixtures/transfers/app.ts";
import { Transfers } from "../../../fixtures/transfers/machines/transfers.ts";
import { Bank } from "../../../fixtures/transfers/server/bank.ts";
import { bankStory } from "../../../fixtures/transfers/stories/usual.ts";
import { WorkRecord } from "../../../src/core/record-shape.ts";
import { Fake } from "../../../src/host/testing/index.ts";

// One store refusal name (Diagnostics O1, O2): a work record an
// earlier release saved with a transfer's ending NotSent `StorageRefused` is renamed by the format
// step that reads it, so the account hears `StorageFailure`, never the old name. The record is the
// writer's own: a real run's work record, decoded and encoded by its own Schema, with the transfer's
// head ended into an owed row under the old name. Outside the type check: it reads the writer's
// Schema, an internal module, and states the old text the rename table carries.

const KEY = "work/Bank/Transfers/acct-1";
const OLD = "StorageRefused";
const ACTOR = "actor/Bank/Transfers/acct-1";

const sent = bankStory("probe/old-refusal-name/source")
  .ensure(account)
  .world(Bank.transfer.drop({ at: "response" }))
  .send(account, Transfers.E.Send({ transferId: "t1", cents: 500 }))
  .checkpoint("sent");

const withOldName = (text: string, reason: string) => {
  const record = Schema.decodeUnknownSync(Schema.fromJsonString(WorkRecord))(text);
  const lane = record.body.lanes[""]["Bank/transfer"]['{"transferId":"t1"}'];
  const row = {
    subject: "",
    contract: "Bank/transfer",
    keyText: '{"transferId":"t1"}',
    attempt: lane.head.attempt,
    ending: { channel: "notSent", reason, value: { why: reason } },
    kept: false,
  };

  return Schema.encodeSync(Schema.fromJsonString(WorkRecord))({
    ...record,
    body: { lanes: {}, rows: [row] },
  });
};

const restoredWith = async (reason: string) => {
  const source = await sent.run();
  const text = withOldName(source.checkpoints.sent.records.stored.get(KEY) ?? "", reason);
  const actor = source.checkpoints.sent.records.stored.get(ACTOR) ?? "";

  return bankStory(`probe/old-refusal-name/${reason}`)
    .world(Fake.storage.put(ACTOR, actor), Fake.storage.put(KEY, text))
    .reload({ reattach: false })
    .ensure(account)
    .checkpoint("restored")
    .run();
};

describe("a saved refusal under its old name (Diagnostics O1)", () => {
  it("Records: the derived record is read: the restored transfer's ending is heard", async () => {
    const run = await restoredWith("Rejected");

    expect(run.checkpoints.restored.read(account)?.memory.notice).not.toBe("");
  });

  it("Diagnostics O1: after the boot reads a record saved with StorageRefused, no stored text, evidence or trace holds the old name", async () => {
    const run = await restoredWith(OLD);
    const stored = [...run.checkpoints.restored.records.stored.values()].join("\n");

    expect(stored).not.toContain(OLD);
    expect(JSON.stringify(run.evidence)).not.toContain(OLD);
  });
});
