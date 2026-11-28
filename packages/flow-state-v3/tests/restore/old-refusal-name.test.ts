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

// The record format 6 wrote for the transfer ended with `ending`: its keys in canonical order.
const withRows = (text: string, ending: Schema.Json) => {
  const record = Schema.decodeUnknownSync(Json)(text);
  const head = at(record, "body", "lanes", "", "Bank/transfer", '{"transferId":"t1"}', "head");

  return Schema.encodeSync(Json)({
    body: {
      lanes: {},
      rows: [
        {
          attempt: at(head, "attempt"),
          contract: "Bank/transfer",
          ending,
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

const declined = (reason: string) => ({ channel: "notSent", reason, value: { why: reason } });

const restoredWith = async (name: string, ending: Schema.Json) => {
  const source = await sent.run();
  const text = withRows(source.checkpoints.sent.records.stored.get(KEY) ?? "", ending);
  const actor = source.checkpoints.sent.records.stored.get(ACTOR) ?? "";

  return bankStory(`probe/old-refusal-name/${name}`)
    .world(Fake.storage.put(ACTOR, actor), Fake.storage.put(KEY, text))
    .reload({ reattach: false })
    .ensure(account)
    .checkpoint("restored")
    .run();
};

describe("a saved refusal under its old name (Diagnostics O1)", () => {
  it("Records: the derived record is read: the boot writes it again at the current format, its ending kept", async () => {
    const run = await restoredWith("Rejected", declined("Rejected"));
    const work = Schema.decodeUnknownSync(Json)(run.checkpoints.restored.records.stored.get(KEY));

    expect([
      at(work, "format"),
      Schema.encodeSync(Json)(at(work, "body", "rows")).includes(
        '"ending":{"channel":"notSent","reason":"Rejected"',
      ),
    ]).toEqual([9, true]);
  });

  it("Diagnostics O1: after the boot reads a record saved with StorageRefused, no stored text, evidence or trace holds the old name", async () => {
    const run = await restoredWith(OLD, declined(OLD));
    const stored = [...run.checkpoints.restored.records.stored.values()].join("\n");

    const work = Schema.decodeUnknownSync(Json)(run.checkpoints.restored.records.stored.get(KEY));

    expect([
      at(work, "format"),
      Schema.encodeSync(Json)(at(work, "body", "rows")).includes(
        '"ending":{"channel":"notSent","reason":"StorageFailure"',
      ),
    ]).toEqual([9, true]);
    expect(stored).not.toContain(OLD);
    expect(Schema.encodeSync(Schema.fromJsonString(Schema.Unknown))(run.evidence)).not.toContain(
      OLD,
    );
  });

  // The wrong ending of the rename: an application's own text keeps its old spelling (Operations
  // Q8: only Flow's unknown reason and NotSent why are renamed).
  const rowsOf = (run: {
    readonly checkpoints: {
      readonly restored: { readonly records: { readonly stored: ReadonlyMap<string, string> } };
    };
  }) =>
    Schema.encodeSync(Json)(
      at(
        Schema.decodeUnknownSync(Json)(run.checkpoints.restored.records.stored.get(KEY)),
        "body",
        "rows",
      ),
    );

  it("Operations Q8: an application failure whose tag is StorageRefused restores with that tag as its reason", async () => {
    const run = await restoredWith("failure", {
      channel: "failure",
      reason: OLD,
      value: { _tag: OLD },
    });

    expect(rowsOf(run)).toContain(`"ending":{"channel":"failure","reason":"${OLD}"`);
  });

  it("Operations Q8: Flow's own unknown under the old name is renamed", async () => {
    const run = await restoredWith("unknown", { channel: "unknown", reason: OLD });

    expect([rowsOf(run).includes(OLD), rowsOf(run).includes('"reason":"StorageFailure"')]).toEqual([
      false,
      true,
    ]);
  });
});
