import { describe, expect, it } from "vite-plus/test";
import { account } from "../../fixtures/transfers/app.ts";
import { Transfers } from "../../fixtures/transfers/machines/transfers.ts";
import { Bank } from "../../fixtures/transfers/server/bank.ts";
import { bankStory } from "../../fixtures/transfers/stories/usual.ts";
import { TraceRecord } from "../../src/host/trace.ts";

// Who owns the host's tasks (Actors R22, R23; Operations, Releases; WriteLanes R12): every call,
// timer and store write runs under the Runtime's work Owner. A read belongs to its entry and a
// write to its lane, and both outlive the actor that started them: `disposeActor` drops no lane,
// so an actor's end closes no Owner of its own.

// An account whose transfer is on the wire when the account is disposed, then answered.
const disposedMidWrite = () =>
  bankStory("owners/write-outlives-actor")
    .ensure(account)
    .world(Bank.transfer.hold())
    .send(account, Transfers.E.Send({ transferId: "t1", cents: 1 }))
    .dispose(account)
    .world(Bank.transfer.release())
    .checkpoint("answered")
    .run();

describe("the host's tasks run under the Runtime's work (Actors R22, R23)", () => {
  it("WriteLanes R12: a transfer on the wire when its account is disposed still lands at the bank", async () => {
    const run = await disposedMidWrite();

    expect(Object.keys(run.checkpoints.answered.read(Bank).receipts)).toHaveLength(1);
  });

  it("Actors R22: every task the run started was the work Owner's, never an actor's own", async () => {
    const run = await disposedMidWrite();

    const owners = new Set(
      run.trace.events.flatMap((e) => (TraceRecord.$is("Task")(e.record) ? [e.record.owner] : [])),
    );

    expect([...owners].filter((o) => o !== "work")).toEqual([]);
  });
});
