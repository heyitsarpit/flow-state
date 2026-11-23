import { Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { branchOut, branchRecords } from "../../fixtures/lanes/stories/releases.ts";
import { passwordRecords, passwordRemembered } from "../../fixtures/sign-in/stories/releases.ts";
import { taggedOut, taggedRecords } from "../../fixtures/draft/stories/releases.ts";
import { autopayOn, laterRecords, numberedOut } from "../../fixtures/transfers/stories/releases.ts";
import { confirmingInUse, confirmingRecords } from "../../fixtures/wizard/stories/releases.ts";
import { checked } from "../rules/rules.ts";

// The release records the fixtures' samples put in the store are the ones each release's own
// writer leaves: the oracle is the writer, never a hand-written record (fixtures.md, Data comes
// from a real-shaped source). The stamp is left out of the comparison, since it is the writer's
// own and the samples may hold none (Records R19: a stamp never admits).

const Json = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json));

// A stored record without its envelope's stamp.
const unstamped = (text: string) =>
  Object.fromEntries(
    Object.entries(Schema.decodeUnknownSync(Json)(text)).filter(([name]) => name !== "shape"),
  );

// What the writer left at the checkpoint for each record a sample set puts.
const written = (
  stored: ReadonlyMap<string, string>,
  records: ReadonlyArray<readonly [string, string]>,
) =>
  records.map(([key, text]) => ({
    key,
    put: unstamped(text),
    written: unstamped(stored.get(key) ?? "{}"),
  }));

const same = (rows: ReturnType<typeof written>) =>
  expect(rows.map((r) => ({ key: r.key, record: r.written }))).toEqual(
    rows.map((r) => ({ key: r.key, record: r.put })),
  );

describe("the release records the samples put are each release's own (fixtures.md, E7)", () => {
  it("wizard: the confirming release's booking and saved picker", async () => {
    const run = checked(await confirmingInUse.run());

    same(written(run.checkpoints.holding.records.stored, confirmingRecords));
  });

  it("sign-in: the password release's remembered form", async () => {
    const run = checked(await passwordRemembered.run());

    same(written(run.checkpoints.remembered.records.stored, passwordRecords));
  });

  it("transfers: the autopay release's customer and the numbered release's held transfer", async () => {
    const autopay = checked(await autopayOn().run());
    const numbered = checked(await numberedOut().run());

    const stored = new Map([
      ...autopay.checkpoints.written.records.stored,
      ...numbered.checkpoints.written.records.stored,
    ]);

    same(written(stored, laterRecords));
  });

  it("draft: the tagging release's tagged plan with its save out", async () => {
    const run = checked(await taggedOut().run());

    same(written(run.checkpoints.written.records.stored, taggedRecords));
  });

  it("lanes: the branch release's sync out", async () => {
    const run = checked(await branchOut().run());

    same(written(run.checkpoints.written.records.stored, branchRecords));
  });
});
