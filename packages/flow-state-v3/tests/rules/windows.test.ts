import { describe, expect, it } from "vite-plus/test";
import { account } from "../../fixtures/transfers/app.ts";
import { Transfers } from "../../fixtures/transfers/machines/transfers.ts";
import { Bank } from "../../fixtures/transfers/server/bank.ts";
import { bankStory } from "../../fixtures/transfers/stories/usual.ts";
import { Fake, type Scripted } from "../../src/host/testing/index.ts";
import { inHoldWindow, skipBound } from "./sweep.ts";

const send = Transfers.E.Send({ transferId: "t1", cents: 500 });

// The reload positions of a Story inside a hold window, from its own run's writes.
const heldAt = async (story: Scripted<string>) => {
  const run = await story.run();
  const held = inHoldWindow(story, run.end.records.batches);

  return Array.from({ length: story.steps.length + 1 }, (_, at) => at).filter(held);
};

describe("a storage hold's window across a reload", () => {
  it("a hold still unused at a reload stays open past it, to the release that answers its write", async () => {
    const story = bankStory("windows/unused-across-reload")
      .ensure(account)
      .world(Fake.storage.hold())
      .reload()
      .send(account, send)
      .world(Fake.storage.release())
      .checkpoint("end");

    expect(await heldAt(story)).toEqual([2, 3, 4]);
  });

  it("a hold whose write is held at a reload ends there: the reload lands or aborts the write", async () => {
    const story = bankStory("windows/used-before-reload")
      .ensure(account)
      .world(Fake.storage.hold())
      .send(account, send)
      .reload({ inflight: "land" })
      .checkpoint("end");

    expect(await heldAt(story)).toEqual([2, 3]);
  });
});

describe("an unattached reload after a wire hold (the sweep's skip bound)", () => {
  // The reload positions past `after` at which an unattached reload of the Story may skip.
  const skippableAfter = async (story: Scripted<string>, after: number) => {
    const run = await story.run();

    return skipBound(story, run.end.records.batches, false, (at) => at > after);
  };

  it("a wire hold no release answers lets an unattached reload skip at every later position", async () => {
    const story = bankStory("windows/hold-unanswered")
      .ensure(account)
      .world(Bank.transfer.hold())
      .send(account, send)
      .checkpoint("sent")
      .checkpoint("end");

    expect(await skippableAfter(story, 2)).toEqual(new Set([3, 4, 5]));
  });

  it("a wire hold its release answers bounds no reload after the release: each must run", async () => {
    const story = bankStory("windows/hold-answered")
      .ensure(account)
      .world(Bank.transfer.hold())
      .send(account, send)
      .world(Bank.transfer.release())
      .checkpoint("sent")
      .checkpoint("end");

    expect(await skippableAfter(story, 3)).toEqual(new Set());
  });
});
