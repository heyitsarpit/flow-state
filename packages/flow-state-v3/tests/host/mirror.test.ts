import { describe, expect, it } from "vite-plus/test";
import { account } from "../../fixtures/transfers/app.ts";
import { Transfers } from "../../fixtures/transfers/machines/transfers.ts";
import { bankStory } from "../../fixtures/transfers/stories/usual.ts";
import { hiddenRefusing, hideFlush } from "../../fixtures/transfers/stories/visibility.ts";
import { Fake, type Cut } from "../../src/host/testing/index.ts";

// Where the host mirrors a fact the core owns, every cut shows both sides (Host I9, I7; Changes
// I12's Silent row): the edge's marks against the core's, the published memo against the world's
// snapshots, and each awaited batch against its Silent alarm. Each cut gains `edge` and
// `published` .

const cutsOf = async (story: {
  readonly run: () => Promise<{ readonly checkpoints: Readonly<Record<string, Cut>> }>;
}) => Object.values((await story.run()).checkpoints);

describe("both sides at every cut (Host I9, I7)", () => {
  for (const story of [hideFlush, hiddenRefusing])
    it(`Host I9: at every checkpoint of ${story.id}, every key the core marked is waiting, flying or landed in the edge`, async () => {
      const cuts = await cutsOf(story);

      // A cut that shows no edge at all would pass the rule below, so the Story's marks must show.
      expect(cuts.some((cut) => cut.edge.marked.size > 0)).toBe(true);

      for (const cut of cuts) {
        const { marked, waiting, flying, landed } = cut.edge;

        expect(
          [...marked].filter((k) => !waiting.has(k) && !flying.has(k) && !landed.has(k)),
        ).toEqual([]);
      }
    });

  it("Host I7: at every checkpoint of transfers/hide-flush the published snapshot of each actor is the one its world gives", async () => {
    for (const cut of await cutsOf(hideFlush)) {
      expect(cut.published.size).toBeGreaterThan(0);

      for (const [actor, published] of cut.published)
        expect(published).toEqual(cut.snapshotOf(actor));
    }
  });
});

describe("a refused batch's marks (Host I9)", () => {
  it("Host I9: a batch refused with nothing behind it is retried carrying its own marks, so the store then holds them", async () => {
    const run = await bankStory("mirror/refused-alone")
      .world(Fake.storage.refuse())
      .ensure(account)
      .checkpoint("refused")
      .advance("5 seconds")
      .checkpoint("retried")
      .run();

    expect(run.checkpoints.refused.records.batches.map((b) => b.status)).toContain("refused");
    expect(run.checkpoints.retried.records.stored.has("actor/Bank/Transfers/acct-1")).toBe(true);
  });
});

describe("the memo's key set (Host I24)", () => {
  it("Host I24: once an account is forgotten, the published memo holds no entry the world shows none for", async () => {
    const run = await bankStory("mirror/forgotten")
      .ensure(account)
      .checkpoint("ensured")
      .dispose(account, { how: "forget" })
      .checkpoint("forgotten")
      .run();

    expect(run.checkpoints.ensured.published.size).toBeGreaterThan(0);

    for (const cut of [run.checkpoints.ensured, run.checkpoints.forgotten])
      expect([...cut.published.keys()].filter((key) => cut.snapshotOf(key) === undefined)).toEqual(
        [],
      );
  });
});

describe("the Silent alarm per awaited batch (Changes I12)", () => {
  it("Changes I12: a batch held inside the storage silence holds one Silent alarm, and none once it is answered", async () => {
    const run = await bankStory("mirror/silent")
      .ensure(account)
      .world(Fake.storage.hold())
      .send(account, Transfers.E.Send({ transferId: "t1", cents: 1 }))
      .advance("5 seconds")
      .checkpoint("silent")
      .world(Fake.storage.release())
      .checkpoint("answered")
      .run();

    expect(run.checkpoints.silent.records.batches.filter((b) => b.status === "held")).toHaveLength(
      1,
    );
    expect(run.checkpoints.silent.edge.flying.size).toBeGreaterThan(0);
    expect(run.checkpoints.silent.alarms.filter((a) => a.startsWith("silent"))).toHaveLength(1);
    expect(run.checkpoints.answered.alarms.filter((a) => a.startsWith("silent"))).toEqual([]);
  });
});

describe("a capture reads a world with no mail (Host I1)", () => {
  it("Host I1: a sign-in heard by 150 saved avatars is captured in one batch after the whole fan-out, holding every avatar", async () => {
    const { grownStory } = await import("../../fixtures/session/stories/structure.ts");
    const { mainSession, wallAvatar } = await import("../../fixtures/session/app.ts");
    const { Session } = await import("../../fixtures/session/machines/session.ts");

    const run = await Array.from({ length: 150 }, (_, n) => wallAvatar(n))
      .reduce((s, a) => s.ensure(a), grownStory("mirror/fan-out-capture").ensure(mainSession))
      .checkpoint("ensured")
      .send(mainSession, Session.E.SignIn({ user: "ada" }))
      .checkpoint("signed in")
      .run();

    const after = run.checkpoints["signed in"].records.batches.slice(
      run.checkpoints.ensured.records.batches.length,
    );

    const avatarKeys = after.map((b) => b.keys.filter((k) => k.includes("avatar-")).length);

    expect(avatarKeys.filter((n) => n > 0)).toEqual([150]);
  });
});
