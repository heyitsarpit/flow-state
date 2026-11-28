import { Duration } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { bankPlannedQuietSetup, mainCustomer } from "../../fixtures/transfers/app.ts";
import { AccountsFake, BankFake } from "../../fixtures/transfers/server/layer.ts";
import { Customer } from "../../fixtures/transfers/machines/customer.ts";
import { quietStory } from "../../fixtures/transfers/stories/visibility.ts";
import { type Cut, Fake, Story, type StoryRun, Tab } from "../../src/host/testing/index.ts";
import { Evidence } from "../../src/host/internals.ts";
import { TraceRecord } from "../../src/host/trace.ts";
import { RuntimeDefaults } from "../../src/index.ts";
import { runRules } from "../../fixtures/rules.ts";

// The edge on a hidden page (WriteAhead R10, R12, I12; Host I10, R6), over the bank at the default
// capture interval: the customer's chosen account is plain memory, which waits for the interval
// unless the page hides.

const CUSTOMER = "actor/Bank/Customer/me";

const CAPTURE = Duration.toMillis(RuntimeDefaults.captureInterval);

const choose = (account: string) => Customer.E.Choose({ account });

const refusedBy = (cut: Cut) => cut.records.batches.filter((b) => b.status === "refused").length;

const issuedBy = (cut: Cut) => cut.records.batches.length;

describe("a refused batch on a hidden page (WriteAhead R10, I12)", () => {
  it("Host I10: on a hidden page a refused batch is issued again at once one time, then its keys wait one default capture interval, never retried in a loop", async () => {
    const run = await quietStory("hidden/refused")
      .hide()
      .world(Fake.storage.refuse(), Fake.storage.refuse(), Fake.storage.refuse())
      .send(mainCustomer, choose("acct-a"))
      .checkpoint("refused")
      .advance(Duration.millis(CAPTURE))
      .checkpoint("waited")
      .run();

    // The send's marks issue at once on a hidden page and are refused; the batch is issued
    // again once, at once, and refused; then it waits the interval.
    expect([refusedBy(run.checkpoints.refused), refusedBy(run.checkpoints.waited)]).toEqual([2, 3]);
    expect(refusedBy(run.checkpoints.waited)).toBe(3);
  });
});

describe("the flush on hide (WriteAhead R10, I12; WriteAhead T5)", () => {
  it("WriteAhead I12: plain memory waiting for the capture interval is issued at once when the page hides", async () => {
    const run = await quietStory("hidden/flush-on-hide")
      .send(mainCustomer, choose("acct-milk"))
      .checkpoint("waiting")
      .hide()
      .checkpoint("hidden")
      .run();

    expect(run.checkpoints.waiting.records.stored.get(CUSTOMER)).not.toContain("acct-milk");
    expect(run.checkpoints.hidden.records.stored.get(CUSTOMER)).toContain("acct-milk");
  });
});

describe("a hide while a batch is held (WriteAhead I12, R12)", () => {
  it("Host R6: a hide while a batch is out issues the marks made before it behind that batch at once, not at the capture interval; they land in issue order", async () => {
    const run = await quietStory("hidden/held")
      .world(Fake.storage.hold())
      .send(mainCustomer, choose("acct-milk"))
      .advance(Duration.millis(CAPTURE))
      .checkpoint("out")
      .send(mainCustomer, choose("acct-eggs"))
      .world(Fake.storage.hold())
      .hide()
      .checkpoint("behind")
      .world(Fake.storage.release())
      .checkpoint("first")
      .world(Fake.storage.release())
      .checkpoint("second")
      .run();

    expect(issuedBy(run.checkpoints.behind) - issuedBy(run.checkpoints.out)).toBe(1);
    expect(run.checkpoints.first.records.stored.get(CUSTOMER)).toContain("acct-milk");
    expect(run.checkpoints.second.records.stored.get(CUSTOMER)).toContain("acct-eggs");
  });
});

const second = Tab("second");

describe("a load that never answers (WriteAhead R12)", () => {
  it("WriteAhead R12: a boot whose load stays unanswered past RuntimeDefaults.storageSilent reports StorageSilent and decides nothing", async () => {
    const run: StoryRun<string> = await Story.app(bankPlannedQuietSetup, {
      id: "hidden/load-silent",
      fixtures: [BankFake, AccountsFake],
      world: [Fake.locks.absent()],
      runRules,
    })
      .ensure(mainCustomer)
      .world(Fake.storage.hold())
      .send(mainCustomer, choose("acct-milk"))
      .advance(Duration.millis(CAPTURE))
      .openTab(second, (t) => t)
      .advance(RuntimeDefaults.storageSilent)
      .run();

    const reported = run.trace.events.flatMap(({ tab, record }) =>
      tab.name === "second" &&
      TraceRecord.$is("Runtime")(record) &&
      Evidence.$is("Reported")(record.evidence)
        ? [record.evidence.code]
        : [],
    );

    expect(reported).toEqual(["StorageSilent"]);
    expect(
      run.end.records.loads.filter((l) => l.tab.name === "second").map((l) => l.status),
    ).toEqual(["waiting"]);
  });
});
