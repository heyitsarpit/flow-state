import { describe, expect, it } from "vite-plus/test";
import { account } from "../../../fixtures/transfers/app.ts";
import { Transfers } from "../../../fixtures/transfers/machines/transfers.ts";
import { Bank } from "../../../fixtures/transfers/server/bank.ts";
import { bankStory } from "../../../fixtures/transfers/stories/usual.ts";
import type { StoryRun } from "../../../src/host/testing/index.ts";

// One Owner per scope (Actors R23, I48; the Owner tree of Runtime O6): the work an actor's
// incarnation starts runs under that incarnation's own Owner, so its end can quarantine the
// failures nobody heard. Today every task runs under the root `work` Owner and no incarnation
// Owner is made, which is why the four quarantine faults go unseen.

// The Owners named by the trace's task records.
const ownersOf = (run: StoryRun<string>) =>
  new Set(
    run.trace.events.flatMap((e) =>
      e.record._tag === "Task" ? [(e.record as { readonly owner: string }).owner] : [],
    ),
  );

describe("the driver's Owner per scope (Actors R23, I48)", () => {
  it("Actors I48: a transfer's call runs under its account's incarnation Owner, not the root work Owner", async () => {
    const run = await bankStory("owners/incarnation")
      .ensure(account)
      .world(Bank.transfer.hold())
      .send(account, Transfers.E.Send({ transferId: "t1", cents: 1 }))
      .run();

    expect([...ownersOf(run)].filter((o) => o !== "work" && o !== "root")).not.toEqual([]);
  });

  it("Actors R23: disposing the account ends its incarnation Owner, whose end the trace records", async () => {
    const run = await bankStory("owners/incarnation-ends")
      .ensure(account)
      .world(Bank.transfer.hold())
      .send(account, Transfers.E.Send({ transferId: "t1", cents: 1 }))
      .dispose(account)
      .run();

    const ended = run.trace.events.filter(
      (e) =>
        e.record._tag === "Report" &&
        !["work", "root"].includes((e.record as { readonly owner: string }).owner),
    );

    expect(ended).not.toEqual([]);
  });
});
