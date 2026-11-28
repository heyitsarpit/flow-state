import { Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Evidence } from "../../src/host/internals.ts";
import { account } from "../../fixtures/transfers/app.ts";
import { Transfers } from "../../fixtures/transfers/machines/transfers.ts";
import {
  PatientTransfers,
  PatientTransfersMachine,
  patientForm,
  patientStory,
} from "../../fixtures/transfers/stories/guards.ts";
import { bankStory } from "../../fixtures/transfers/stories/usual.ts";
import type { StoryRun } from "../../src/host/testing/index.ts";
import { actorRef, RuntimeDefaults } from "../../src/index.ts";

// A second form of the same machine: its rows are its own.
const otherForm = actorRef(PatientTransfersMachine, "other");

// TurnStorm (Operations R18, I33): the patient form resends a transfer over the bank's limit at
// once on each decline, 30 times. Expected results: one TurnStorm when the row of declines for that
// one input reaches `RuntimeDefaults.turnStorm`, naming the operation and the count, and none again
// while the row goes on; every resend is still sent and every decline heard. Each form counts its
// own rows, and one decline is no storm.

// The TurnStorm records of a run, as the evidence's Schema-free fields read.
const Storm = Schema.Struct({
  _tag: Schema.Literal("TurnStorm"),
  actor: Schema.Struct({ machine: Schema.String, name: Schema.String }),
  operation: Schema.String,
  failures: Schema.Number,
});

const storms = (run: StoryRun<string>) =>
  run.evidence.flatMap((e) => Option.toArray(Schema.decodeUnknownOption(Storm)(e)));

const sends = (run: StoryRun<string>) =>
  run.evidence.filter((e) => Evidence.$is("Sent")(e) && e.operation === "transfer").length;

const spin = patientStory("transfers/declined-spin")
  .ensure(patientForm)
  .send(patientForm, PatientTransfers.E.Send({ transferId: "t9", cents: 5000 }))
  .checkpoint("gave up");

describe("a transfer declined again and again (Operations R18, I33)", () => {
  it("Operations R18, I33: thirty-one declines of one input record exactly one TurnStorm, at the count, naming the transfer", async () => {
    const run = await spin.run();

    expect(storms(run).map((e) => [e.operation, e.failures])).toEqual([
      ["transfer", RuntimeDefaults.turnStorm],
    ]);
  });

  it("Operations I33: the storm decides nothing: all thirty-one sends go out and the form gives up on its last decline", async () => {
    const run = await spin.run();

    expect(sends(run)).toBe(31);
    expect(run.checkpoints["gave up"].read(patientForm)?.memory.notice).toBe("declined limit");
  });

  it("Operations R18: rows are counted per actor: two forms each spinning on one transfer record one TurnStorm each", async () => {
    const run = await patientStory("transfers/declined-spin-twice")
      .ensure(patientForm)
      .ensure(otherForm)
      .send(patientForm, PatientTransfers.E.Send({ transferId: "t8", cents: 5000 }))
      .send(otherForm, PatientTransfers.E.Send({ transferId: "t8", cents: 5000 }))
      .checkpoint("gave up")
      .run();

    expect(sends(run)).toBe(62);
    expect(storms(run).map((e) => [e.actor.name, e.operation, e.failures])).toEqual([
      ["form", "transfer", RuntimeDefaults.turnStorm],
      ["other", "transfer", RuntimeDefaults.turnStorm],
    ]);
  });

  it("Operations R18 (must not): one declined transfer of the bank's account is no storm", async () => {
    const run = await bankStory("transfers/declined-once")
      .ensure(account)
      .send(account, Transfers.E.Send({ transferId: "t1", cents: 5000 }))
      .checkpoint("declined")
      .run();

    expect(sends(run)).toBe(1);
    expect(run.checkpoints.declined.read(account)?.memory.notice).toBe("declined limit");
    expect(storms(run)).toEqual([]);
  });
});
