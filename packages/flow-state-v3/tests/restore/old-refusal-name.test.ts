import { Predicate, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { account } from "../../fixtures/transfers/app.ts";
import { Transfers } from "../../fixtures/transfers/machines/transfers.ts";
import { Bank } from "../../fixtures/transfers/server/bank.ts";
import { bankStory } from "../../fixtures/transfers/stories/usual.ts";
import { Fake } from "../../src/host/testing/index.ts";

// One store refusal name (Diagnostics O1, O2): a work record an earlier release saved in format 6
// with a transfer's ending NotSent `StorageRefused` is renamed by the format step that reads it,
// so the account hears `StorageFailure`, never the old name. The record is the writer's own: a real
// run's work record, with the transfer's head ended into an owed row under the old name, written
// back as format 6.

const KEY = "work/Bank/Transfers/acct-1";
const OLD = "StorageRefused";
const ACTOR = "actor/Bank/Transfers/acct-1";

const Json = Schema.fromJsonString(Schema.Json);

// RETURN_TYPE: a type guard narrows a JSON value to its object form.
const isObject = (json: Schema.Json): json is { readonly [key: string]: Schema.Json } =>
  Predicate.isObject(json) && !Array.isArray(json);

const at = (json: Schema.Json, ...path: ReadonlyArray<string>) =>
  path.reduce<Schema.Json>((node, name) => (isObject(node) ? (node[name] ?? null) : null), json);

const sent = bankStory("probe/old-refusal-name/source")
  .ensure(account)
  .world(Bank.transfer.drop({ at: "response" }))
  .send(account, Transfers.E.Send({ transferId: "t1", cents: 500 }))
  .checkpoint("sent");

// The record format 6 wrote for the transfer ended NotSent with `reason`: its keys in canonical
// order.
const withOldName = (text: string, reason: string) => {
  const record = Schema.decodeUnknownSync(Json)(text);
  const head = at(record, "body", "lanes", "", "Bank/transfer", '{"transferId":"t1"}', "head");

  return Schema.encodeSync(Json)({
    body: {
      lanes: {},
      rows: [
        {
          attempt: at(head, "attempt"),
          contract: "Bank/transfer",
          ending: { channel: "notSent", reason, value: { why: reason } },
          kept: false,
          keyText: '{"transferId":"t1"}',
          subject: "",
        },
      ],
    },
    format: 6,
    shape: at(record, "shape"),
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
  it("Records: the derived record is read: the boot writes it again at the current format, its ending kept", async () => {
    const run = await restoredWith("Rejected");
    const work = Schema.decodeUnknownSync(Json)(run.checkpoints.restored.records.stored.get(KEY));

    expect([
      at(work, "format"),
      Schema.encodeSync(Json)(at(work, "body", "rows")).includes(
        '"ending":{"channel":"notSent","reason":"Rejected"',
      ),
    ]).toEqual([7, true]);
  });

  it("Diagnostics O1: after the boot reads a record saved with StorageRefused, no stored text, evidence or trace holds the old name", async () => {
    const run = await restoredWith(OLD);
    const stored = [...run.checkpoints.restored.records.stored.values()].join("\n");

    const work = Schema.decodeUnknownSync(Json)(run.checkpoints.restored.records.stored.get(KEY));

    expect([
      at(work, "format"),
      Schema.encodeSync(Json)(at(work, "body", "rows")).includes(
        '"ending":{"channel":"notSent","reason":"StorageFailure"',
      ),
    ]).toEqual([7, true]);
    expect(stored).not.toContain(OLD);
    expect(Schema.encodeSync(Schema.fromJsonString(Schema.Unknown))(run.evidence)).not.toContain(
      OLD,
    );
  });
});
