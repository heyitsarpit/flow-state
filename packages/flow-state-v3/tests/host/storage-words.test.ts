import { describe, expect, it } from "vite-plus/test";
import { account, bankSetup, savings } from "../../fixtures/transfers/app.ts";
import { Transfers } from "../../fixtures/transfers/machines/transfers.ts";
import { BankFake } from "../../fixtures/transfers/server/layer.ts";
import { Fake, Story, type StoryRun, Tab } from "../../src/host/testing/index.ts";
import { Evidence } from "../../src/host/internals.ts";
import { TraceRecord } from "../../src/host/trace.ts";
import { runRules } from "../../fixtures/rules.ts";

const second = Tab("second");

// The Story store's hostile words (Persistence O1, O7):
// `close` (a version change closes every live connection), `refuse({ reason })`, `wipe` (an
// eviction), and a batch held by one open holding the next open's load (a frozen page's
// transaction). Each answer is the store's own: the Runtime's reaction is the edge's rows.

const bank = (id: string) =>
  Story.app(bankSetup, { id, fixtures: [BankFake], runRules }).ensure(account);

const send = (transferId: string) => Transfers.E.Send({ transferId, cents: 1 });

// The batches that acknowledge a transfer: an ensure's own record batch is not counted.
const acknowledging = (run: StoryRun<string>) =>
  run.end.records.batches.filter((b) => b.acknowledges.length > 0);

const refusedReasons = (run: StoryRun<string>) =>
  run.end.records.batches.flatMap((b) => (b.status === "refused" ? [b.reason] : []));

describe("Fake.storage.close: a closed connection stays closed (Persistence O1; Persistence O1)", () => {
  it("Persistence O1: after close, the open's next batch is refused closed and lands nothing", async () => {
    const run = await bank("storage/close")
      .world(Fake.storage.close())
      .send(account, send("t1"))
      .run();

    expect(refusedReasons(run)).toEqual(["closed"]);
    expect([...run.end.records.stored.keys()].filter((k) => k.startsWith("work/"))).toEqual([]);
  });

  it("Persistence O1: a batch held when the connection closes still takes its own answer: released, it lands", async () => {
    const run = await bank("storage/close-held")
      .world(Fake.storage.hold())
      .send(account, send("t1"))
      .world(Fake.storage.close(), Fake.storage.release())
      .run();

    expect(acknowledging(run).map((b) => b.status)).toEqual(["landed"]);
  });

  it("Persistence O1: a closed connection stays closed for that open: a second batch is refused closed too", async () => {
    const run = await bank("storage/close-twice")
      .world(Fake.storage.close())
      .send(account, send("t1"))
      .send(account, send("t2"))
      .run();

    expect(refusedReasons(run).every((r) => r === "closed")).toBe(true);
    expect(refusedReasons(run).length).toBeGreaterThan(0);
  });

  it("Persistence O1: the next open has its own connection: after a reload its batch lands", async () => {
    const run = await bank("storage/close-reload")
      .world(Fake.storage.close())
      .reload()
      .send(account, send("t2"))
      .run();

    expect(
      acknowledging(run)
        .filter((b) => b.tab.open === 2)
        .map((b) => b.status),
    ).toEqual(["landed"]);
  });
});

describe("Fake.storage.close in a second app (fixtures, variety)", () => {
  it("Persistence O1: a workspace renamed after its connection closed is refused closed", async () => {
    const { workspaceQuietSetup, acme } = await import("../../fixtures/session/app.ts");
    const { Org } = await import("../../fixtures/session/machines/org.ts");
    const { IdentityFake } = await import("../../fixtures/session/server/layer.ts");

    const run = await Story.app(workspaceQuietSetup, {
      id: "storage/close-session",
      fixtures: [IdentityFake],
      runRules,
    })
      .ensure(acme)
      .world(Fake.storage.close())
      .send(acme, Org.E.Rename({ name: "Acme" }))
      .hide()
      .run();

    expect(refusedReasons(run)).toContain("closed");
  });
});

describe("Fake.storage.refuse({ reason }) answers the store's own reason (Persistence O1)", () => {
  for (const reason of ["quota", "aborted", "failed", "closed"] as const)
    it(`Persistence O1: refuse({ reason: "${reason}" }) refuses the next batch with ${reason}`, async () => {
      const run = await bank(`storage/refuse-${reason}`)
        .world(Fake.storage.refuse({ reason }))
        .send(account, send("t1"))
        .run();

      expect(refusedReasons(run)[0]).toBe(reason);
    });
});

describe("Fake.storage.wipe: an eviction (Persistence O1, dishonest)", () => {
  it("Persistence O1: after a wipe the store holds no record of the scope", async () => {
    const run = await bank("storage/wipe")
      .send(account, send("t1"))
      .world(Fake.storage.wipe())
      .run();

    expect([...run.end.records.stored]).toEqual([]);
  });

  it("Persistence O1: a wipe closes the open's connection: its next batch is refused closed", async () => {
    const run = await bank("storage/wipe-closes")
      .send(account, send("t1"))
      .world(Fake.storage.wipe())
      .send(account, send("t2"))
      .run();

    expect(refusedReasons(run)).toContain("closed");
  });

  it("Persistence O1: the next open after a wipe loads nothing: the transfer is not restored", async () => {
    const run = await bank("storage/wipe-reload")
      .send(account, send("t1"))
      .world(Fake.storage.wipe())
      .reload()
      .checkpoint("back")
      .run();

    expect(run.checkpoints.back.inspection.lanes).toEqual([]);
  });
});

describe("a held batch holds the store (Host R16: a frozen page's transaction)", () => {
  it("Host R16: with no locks, a second tab's load waits behind the first tab's held batch, and loads it once released", async () => {
    const run = await Story.app(bankSetup, {
      id: "storage/held-holds-load",
      fixtures: [BankFake],
      world: [Fake.locks.absent()],
      runRules,
    })
      .ensure(account)
      .world(Fake.storage.hold())
      .send(account, send("t1"))
      .openTab(second, (t) => t.checkpoint("opened"))
      .world(Fake.storage.release())
      .inTab(second, (t) => t.checkpoint("released"))
      .run();

    const loadedWork = (name: "opened" | "released") =>
      run.checkpoints[name].inspection.lanes.length;

    expect(loadedWork("opened")).toBe(0);
    expect(loadedWork("released")).toBe(1);
  });
});

describe("the store holds one committed prefix (Host I9; the committed prefix)", () => {
  it("Host I9: the first batch refused while a later one, issued behind it, lands: the store still holds the first batch's keys", async () => {
    const run = await Story.app(bankSetup, {
      id: "storage/prefix",
      fixtures: [BankFake],
      runRules,
    })
      .ensure(account)
      .ensure(savings)
      .world(Fake.storage.hold(), Fake.storage.hold())
      .send(account, send("t1"))
      .send(savings, send("t2"))
      .hide()
      .world(Fake.storage.refuseHeld(), Fake.storage.release())
      .checkpoint("second landed")
      .run();

    // The batch that lands after the refused one carries the refused one's keys too; the two
    // transfers then end at once and their work records are removed, so the store is read at it.
    const refused = run.end.records.batches.findIndex((b) => b.status === "refused");

    const next = run.end.records.batches
      .slice(refused + 1)
      .find((b) => b.status === "landed" && b.acknowledges.length > 0);

    const keys = next?.keys ?? [];

    expect(keys.filter((k) => k.startsWith("work/") && k.endsWith("acct-1"))).toHaveLength(1);
    expect(keys.filter((k) => k.startsWith("work/") && k.endsWith("acct-2"))).toHaveLength(1);
  });

  it("Persistence O1: refuseLoad refuses the next open's load, so it boots with nothing restored", async () => {
    const run = await bank("storage/refuse-load")
      .send(account, send("t1"))
      .world(Fake.storage.refuseLoad())
      .reload()
      .checkpoint("back")
      .run();

    expect(run.checkpoints.back.records.loads.at(-1)?.status).toBe("refused");
    expect(run.checkpoints.back.inspection.lanes).toEqual([]);
  });

  it("Persistence O1: refuseHeld refuses the oldest held batch with aborted and lands none of it", async () => {
    const run = await bank("storage/refuse-held")
      .world(Fake.storage.hold())
      .send(account, send("t1"))
      .world(Fake.storage.refuseHeld())
      .run();

    expect(refusedReasons(run)[0]).toBe("aborted");
  });

  it('Host R16: refuse({ reason: "fenced" }) refuses the next batch fenced, and the edge closes: a later transfer writes nothing', async () => {
    const run = await bank("storage/refuse-fenced")
      .world(Fake.storage.refuse({ reason: "fenced" }))
      .send(account, send("t1"))
      .send(account, send("t2"))
      .run();

    expect(refusedReasons(run)).toEqual(["fenced"]);
    expect(acknowledging(run)).toHaveLength(1);
  });
});

describe("a commit queued before the store closed is never sent unacknowledged (WriteAhead I15)", () => {
  it("WriteAhead I15: a commit queued behind a call on the wire, promoted after a closed refusal, ends NotSent NoPersistence and is never sent", async () => {
    const { Git } = await import("../../fixtures/services/git/server/git.ts");
    const { GitFake } = await import("../../fixtures/services/git/server/layer.ts");
    const { lanesSetup, serializeClient } = await import("../../fixtures/lanes/app.ts");
    const { Serialize } = await import("../../fixtures/lanes/machines/clients.ts");
    const flow = { repo: "flow" };

    // The second commit's own work record batch is refused closed, so the edge closes (Host edge,
    // "Out, refused closed"); its commit waits behind the first, which the release answers.
    const run = await Story.app(lanesSetup, {
      id: "storage/close-queued",
      fixtures: [GitFake],
      runRules,
    })
      .ensure(serializeClient)
      .world(Git.sync.hold())
      .send(serializeClient, Serialize.E.Commit(flow))
      .world(Fake.storage.close())
      .send(serializeClient, Serialize.E.Commit(flow))
      .world(Git.sync.release())
      .run();

    expect(refusedReasons(run)).toContain("closed");
    expect(run.end.calls.filter((c) => c.endpoint === "sync")).toHaveLength(1);
    expect(
      run.trace.events.flatMap((e) =>
        TraceRecord.$is("Runtime")(e.record) && Evidence.$is("Ended")(e.record.evidence)
          ? [`${e.record.evidence.channel} ${e.record.evidence.reason}`]
          : [],
      ),
    ).toEqual(["success success", "notSent NoPersistence"]);
  });
});
