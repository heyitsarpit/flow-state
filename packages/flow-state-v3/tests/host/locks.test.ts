import { describe, expect, it } from "vite-plus/test";
import { account, bankSetup } from "../../fixtures/transfers/app.ts";
import { Transfers } from "../../fixtures/transfers/machines/transfers.ts";
import { BankFake } from "../../fixtures/transfers/server/layer.ts";
import { Fake, Story, type StoryRun, Tab } from "../../src/host/testing/index.ts";
import { Evidence } from "../../src/host/internals.ts";
import { TraceRecord } from "../../src/host/trace.ts";
import { runRules } from "../../fixtures/rules.ts";

const second = Tab("second");

// The lock and the fence (Host R7, I12; Host R16 with the fence; Host R7): the
// lock decides at boot, with no store call, who is `Second`; the store's epoch decides whose
// batches land. A `Second` open, or one the fence refused, runs with no persistence: its persisted
// commits end NotSent NoPersistence.

const send = (transferId: string) => Transfers.E.Send({ transferId, cents: 1 });

const bank = (id: string, world: ReadonlyArray<ReturnType<typeof Fake.locks.absent>> = []) =>
  Story.app(bankSetup, { id, fixtures: [BankFake], world, runRules }).ensure(account);

// A tab's batches that acknowledge a transfer: an ensure's own record batch is not counted.
const batchesOf = (run: StoryRun<string>, name: string) =>
  run.end.records.batches.filter((b) => b.tab.name === name && b.acknowledges.length > 0);

// The endings one tab's Runtimes heard, from that tab's records in the trace.
const endings = (run: StoryRun<string>, name = "second") =>
  run.trace.events.flatMap((e) =>
    e.tab.name === name &&
    TraceRecord.$is("Runtime")(e.record) &&
    Evidence.$is("Ended")(e.record.evidence)
      ? [`${e.record.evidence.channel} ${e.record.evidence.reason}`]
      : [],
  );

describe("the lock (Host R7, I12)", () => {
  it("Host I12: a tab opened while another holds the lock boots Second and makes no store call", async () => {
    const run = await bank("locks/second")
      .openTab(second, (t) => t.ensure(account).send(account, send("t2")))
      .run();

    expect(batchesOf(run, "second")).toEqual([]);
    expect(run.end.records.loads.filter((l) => l.tab.name === "second")).toEqual([]);
  });

  it("Host R16: a Second tab's persisted commit ends NotSent NoPersistence", async () => {
    const run = await bank("locks/second-commit")
      .openTab(second, (t) => t.ensure(account).send(account, send("t2")))
      .run();

    expect(endings(run)).toContain("notSent NoPersistence");
  });

  it("Host R7: the holder's death frees the lock: a tab opened after it owns the scope and loads", async () => {
    const run = await bank("locks/freed")
      .closeTab()
      .openTab(second, (t) => t.ensure(account))
      .run();

    expect(run.end.records.loads.filter((l) => l.tab.name === "second")).toHaveLength(1);
  });

  it("Host R7: a Second stays Second after the holder dies: its timers' turns write nothing until its own reload", async () => {
    const run = await bank("locks/stays-second")
      .openTab(second, (t) => t.ensure(account).send(account, send("t2")))
      .closeTab()
      .advance("21 seconds")
      .run();

    expect(batchesOf(run, "second")).toEqual([]);
  });

  it("Host R7: a Second's own reload, once the holder is gone, owns the scope and loads", async () => {
    const run = await bank("locks/second-reload")
      .openTab(second, (t) => t.ensure(account))
      .closeTab()
      .reload(second)
      .run();

    expect(
      run.end.records.loads.filter((l) => l.tab.name === "second" && l.tab.open === 2),
    ).toHaveLength(1);
  });

  it("Host R7: disposing the holder's Runtime frees the lock", async () => {
    const run = await bank("locks/disposed")
      .disposeRuntime()
      .openTab(second, (t) => t.ensure(account))
      .run();

    expect(run.end.records.loads.filter((l) => l.tab.name === "second")).toHaveLength(1);
  });

  it("Host R17: Fake.locks.lose(tab) on a closed tab is the script fault TabClosed", async () => {
    await expect(bank("locks/lose-gone").closeTab().world(Fake.locks.lose()).run()).rejects.toThrow(
      "TabClosed",
    );
  });

  it("Host R17: Fake.locks.lose(tab) on a Second tab, which holds no lock, is the script fault NotHolder", async () => {
    await expect(
      bank("locks/lose-second")
        .openTab(second, (t) => t.ensure(account))
        .world(Fake.locks.lose(second))
        .run(),
    ).rejects.toThrow("NotHolder");
  });

  it("Host R16: Fake.locks.absent() after the first open is the script fault LocksKnownAtBoot", async () => {
    await expect(bank("locks/absent-late").world(Fake.locks.absent()).run()).rejects.toThrow(
      "LocksKnownAtBoot",
    );
  });
});

describe("the fence (Host R16 with the fence; Host R16)", () => {
  it("Host R16: with no locks, the last opener owns: the second tab loads and the first tab's next batch is refused fenced", async () => {
    const run = await bank("fence/absent", [Fake.locks.absent()])
      .openTab(second, (t) => t.ensure(account))
      .send(account, send("t1"))
      .run();

    expect(
      batchesOf(run, "main").map((b) => (b.status === "refused" ? b.reason : b.status)),
    ).toEqual(["fenced"]);
  });

  it("Host R16: a lost lock lets a new tab own the scope, and the old holder's next batch is refused fenced", async () => {
    const run = await bank("fence/lost")
      .world(Fake.locks.lose())
      .openTab(second, (t) => t.ensure(account).send(account, send("t2")))
      .send(account, send("t1"))
      .run();

    expect(batchesOf(run, "second").map((b) => b.status)).toEqual(["landed"]);
    expect(
      batchesOf(run, "main").map((b) => (b.status === "refused" ? b.reason : b.status)),
    ).toEqual(["fenced"]);
  });

  it("Host R16: once fenced, the old tab writes no more: its later persisted commit ends NotSent NoPersistence with no batch", async () => {
    const run = await bank("fence/stands-down", [Fake.locks.absent()])
      .openTab(second, (t) => t.ensure(account))
      .send(account, send("t1"))
      .send(account, send("t3"))
      .run();

    expect(batchesOf(run, "main")).toHaveLength(1);
    expect(endings(run, "main")).toContain("notSent NoPersistence");
  });
});
