import { describe, expect, it } from "vite-plus/test";
import { account } from "../../../fixtures/transfers/app.ts";
import { Transfers } from "../../../fixtures/transfers/machines/transfers.ts";
import { bankStory } from "../../../fixtures/transfers/stories/usual.ts";
import { hiddenRefusing, hideFlush } from "../../../fixtures/transfers/stories/visibility.ts";
import { Fake, type Cut } from "../../../src/host/testing/index.ts";

// Where the host mirrors a fact the core owns, every cut shows both sides (Host I9, I7; Changes
// I12's Silent row): the edge's marks against the core's, the published memo against the world's
// snapshots, and each awaited batch against its Silent alarm. Each cut gains `edge` and
// `published` .

const cutsOf = async (story: typeof hideFlush) =>
  Object.values((await story.run()).checkpoints) as ReadonlyArray<Cut>;

describe("both sides at every cut (Host I9, I7)", () => {
  for (const story of [hideFlush, hiddenRefusing])
    it(`Host I9: at every checkpoint of ${story.id}, every key the core marked is waiting, flying or landed in the edge`, async () => {
      for (const cut of await cutsOf(story)) {
        const { marked, waiting, flying, landed } = cut.edge;

        expect(
          [...marked].filter((k) => !waiting.has(k) && !flying.has(k) && !landed.has(k)),
        ).toEqual([]);
      }
    });

  it("Host I7: at every checkpoint of transfers/hide-flush the published snapshot of each actor is the one its world gives", async () => {
    for (const cut of await cutsOf(hideFlush))
      for (const [actor, published] of cut.published)
        expect(published).toEqual(cut.snapshotOf(actor));
  });
});

describe("the Silent alarm per awaited batch (Changes I12)", () => {
  it("Changes I12: a batch held past the storage silence holds one Silent alarm, and none once it is answered", async () => {
    const run = await bankStory("mirror/silent")
      .ensure(account)
      .world(Fake.storage.hold())
      .send(account, Transfers.E.Send({ transferId: "t1", cents: 1 }))
      .advance("11 seconds")
      .checkpoint("silent")
      .world(Fake.storage.release())
      .checkpoint("answered")
      .run();

    expect(run.checkpoints.silent.edge.flying.size).toBe(1);
    expect(run.checkpoints.silent.alarms.filter((a) => a.startsWith("silent"))).toHaveLength(1);
    expect(run.checkpoints.answered.alarms.filter((a) => a.startsWith("silent"))).toEqual([]);
  });
});
