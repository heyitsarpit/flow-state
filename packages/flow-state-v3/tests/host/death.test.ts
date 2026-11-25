import { Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import {
  account,
  bankPlannedQuietSetup,
  bankSetup,
  mainCustomer,
  rent,
} from "../../fixtures/transfers/app.ts";
import { Customer } from "../../fixtures/transfers/machines/customer.ts";
import { Transfers } from "../../fixtures/transfers/machines/transfers.ts";
import { Bank } from "../../fixtures/transfers/server/bank.ts";
import { AccountsFake, BankFake } from "../../fixtures/transfers/server/layer.ts";
import { planRent } from "../../fixtures/transfers/stories/usual.ts";
import { Fake, Story, type Cut, type StoryRun, Tab } from "../../src/host/testing/index.ts";
import { RuntimeDefaults } from "../../src/index.ts";
import { checked } from "../rules/rules.ts";

const second = Tab("second");

// A tab's death (Host R5, I11; the Tabs algorithm's Death): inside the Dying window the hide
// listeners drain and issue (`pagehide`), unless the death is a crash (`hide: false`) or the page
// is frozen; then every held batch of the open takes the fate word in issue order, unanswered, and
// nothing of the dead open runs or is answered again.

const OrderRecord = Schema.fromJsonString(
  Schema.Struct({ body: Schema.Struct({ memory: Schema.Struct({ cents: Schema.Number }) }) }),
);

// The rent's saved amount at a cut, read from the store's record of it.
const rentCents = (cut: Cut) =>
  Option.flatMap(
    Option.fromUndefinedOr(
      [...cut.records.stored].find(
        ([key]) => key.startsWith("actor/Bank/StandingOrder/") && key.includes("rent"),
      ),
    ),
    ([, text]) =>
      Option.map(Schema.decodeUnknownOption(OrderRecord)(text), (r) => r.body.memory.cents),
  );

// The planned bank app at the default capture interval: the rent's plan waits, unsaved, for
// the interval, so only a hide can save it before a death.
const planned = (id: string) =>
  Story.app(bankPlannedQuietSetup, {
    id,
    fixtures: [BankFake, AccountsFake],
  })
    .ensure(mainCustomer)
    .ensure(rent)
    .send(mainCustomer, Customer.E.Choose({ account: "acct-1" }))
    .advance(RuntimeDefaults.captureInterval)
    .send(rent, planRent);

// The rent as saved before its plan, at the capture interval: a death that saves nothing leaves it.
const unplanned = Option.some(0);

const reopened = (story: ReturnType<typeof planned>) =>
  story.openTab(second, (t) => t.ensure(rent).checkpoint("reopened"));

const batchesOf = (run: StoryRun<string>, open: number) =>
  run.end.records.batches.filter((b) => b.tab.name === "main" && b.tab.open === open);

describe("the death's pagehide (the Tabs algorithm, Death; Host R5)", () => {
  it('Host R5: closeTab issues the waiting plan inside the Dying window, and under inflight "land" the next open restores it', async () => {
    const run = checked(
      await reopened(planned("death/pagehide-land").closeTab({ inflight: "land" })).run(),
    );

    expect(rentCents(run.checkpoints.reopened)).toEqual(Option.some(9500));
  });

  it('Host R5, I11: under inflight "abort" the pagehide batch is aborted, never answered, and the plan is not restored', async () => {
    const run = checked(
      await reopened(planned("death/pagehide-abort").closeTab({ inflight: "abort" })).run(),
    );

    const last = batchesOf(run, 1).at(-1);

    expect(last?.status).toBe("aborted");
    expect(last?.answered).toEqual(Option.none());
    expect(rentCents(run.checkpoints.reopened)).toEqual(unplanned);
  });

  it("Host R5: a crash (hide: false) runs no hide listener, so nothing is issued at the death even under land", async () => {
    const story = planned("death/crash");
    const before = (await story.run()).end.records.batches.length;
    const run = checked(await reopened(story.closeTab({ inflight: "land", hide: false })).run());

    expect(batchesOf(run, 1)).toHaveLength(before);
    expect(rentCents(run.checkpoints.reopened)).toEqual(unplanned);
  });

  it("Host R7: a frozen page's death hears no pagehide: nothing is issued at it, whatever hide says", async () => {
    const story = planned("death/frozen").hide().freeze();
    const before = (await story.run()).end.records.batches.length;
    const run = checked(await reopened(story.closeTab({ inflight: "land" })).run());

    expect(batchesOf(run, 1)).toHaveLength(before);
  });

  it("Host R7, I29: a frozen page whose plan waits in Backoff dies hearing no pagehide, so the plan is not issued and the reopened rent is unplanned", async () => {
    const run = checked(
      await reopened(
        planned("death/frozen-backoff")
          .world(Fake.storage.refuse(), Fake.storage.refuse())
          .hide()
          .freeze()
          .closeTab({ inflight: "land" }),
      ).run(),
    );

    expect(rentCents(run.checkpoints.reopened)).toEqual(unplanned);
  });

  it("Host R5: reload takes the death's options: reload({ hide: false }) is a crash, and a plain reload runs pagehide first", async () => {
    const flushed = checked(
      await planned("death/reload-flush").reload({ inflight: "land" }).checkpoint("back").run(),
    );

    const crashed = checked(
      await planned("death/reload-crash")
        .reload({ inflight: "land", hide: false })
        .checkpoint("back")
        .run(),
    );

    expect(rentCents(flushed.checkpoints.back)).toEqual(Option.some(9500));
    expect(rentCents(crashed.checkpoints.back)).toEqual(unplanned);
  });
});

describe("a hidden tab's death (Host R5, I9: the pagehide row)", () => {
  it("Host I9: a plan waiting in Backoff on a hidden page, its one hidden retry spent, is issued at the death and lands under land", async () => {
    const run = checked(
      await reopened(
        planned("death/hidden-backoff")
          .world(Fake.storage.refuse(), Fake.storage.refuse())
          .hide()
          .closeTab({ inflight: "land" }),
      ).run(),
    );

    expect(rentCents(run.checkpoints.reopened)).toEqual(Option.some(9500));
  });

  it("Host I9: a plan made while the tab is hidden is saved by its death under land", async () => {
    const run = checked(
      await reopened(
        Story.app(bankPlannedQuietSetup, {
          id: "death/hidden-then-plan",
          fixtures: [BankFake, AccountsFake],
        })
          .ensure(mainCustomer)
          .ensure(rent)
          .send(mainCustomer, Customer.E.Choose({ account: "acct-1" }))
          .advance(RuntimeDefaults.captureInterval)
          .hide()
          .send(rent, planRent)
          .closeTab({ inflight: "land" }),
      ).run(),
    );

    expect(rentCents(run.checkpoints.reopened)).toEqual(Option.some(9500));
  });
});

describe("the fate of held batches (Host R5, I11)", () => {
  const twoHeld = (id: string) =>
    Story.app(bankSetup, { id, fixtures: [BankFake] })
      .ensure(account)
      .world(Fake.storage.hold(), Fake.storage.hold())
      .send(account, Transfers.E.Send({ transferId: "t1", cents: 1 }))
      .send(account, Transfers.E.Send({ transferId: "t2", cents: 2 }))
      // A hide issues the waiting second batch behind the flying first (the edge's hidden row).
      .hide();

  it('Host I11: under inflight "land" every held batch lands in issue order and none is answered', async () => {
    const run = await twoHeld("death/land-in-order").closeTab({ inflight: "land" }).run();
    // The two transfers' batches: the ensure's landed before the holds.
    const held = batchesOf(run, 1).filter((b) => b.acknowledges.length > 0);

    expect(held.map((b) => b.status)).toEqual(["landed", "landed"]);
    expect(held.map((b) => b.answered)).toEqual([Option.none(), Option.none()]);
    expect(held.map((b) => b.acknowledges.length)).toEqual([1, 1]);
    // The later batch lands last, so the account's work record is the one that knows both.
    expect(run.end.records.stored.get("work/Bank/Transfers/acct-1")).toContain("t2");
  });

  it('Host I11: under inflight "abort" every held batch is aborted, none answered, and the records are as before them', async () => {
    const story = twoHeld("death/abort-all");
    const before = (await story.checkpoint("before").run()).checkpoints.before.records.stored;
    const run = await story.closeTab({ inflight: "abort" }).run();

    expect(
      batchesOf(run, 1)
        .filter((b) => b.acknowledges.length > 0)
        .map((b) => [b.status, b.answered]),
    ).toEqual([
      ["aborted", Option.none()],
      ["aborted", Option.none()],
    ]);
    expect(run.end.records.stored).toEqual(before);
  });

  it("Persistence O1: closeTab with lostAcked: 1 undoes the open's last landed batch: the store holds the records from before it", async () => {
    const story = Story.app(bankSetup, {
      id: "death/lost-acked",
      fixtures: [BankFake],
    })
      .ensure(account)
      .send(account, Transfers.E.Send({ transferId: "t1", cents: 1 }))
      .checkpoint("first");

    const first = (await story.run()).checkpoints.first.records.stored;

    // The bank holds t2's call, so its acknowledgement is the one batch the open lands after t1.
    const run = await story
      .world(Bank.transfer.hold())
      .send(account, Transfers.E.Send({ transferId: "t2", cents: 2 }))
      .closeTab({ inflight: "land", lostAcked: 1 })
      .run();

    expect(run.end.records.stored).toEqual(first);
  });

  it("Persistence O1, E1: lostAcked: 0 undoes nothing", async () => {
    const story = Story.app(bankSetup, {
      id: "death/lost-none",
      fixtures: [BankFake],
    })
      .ensure(account)
      .send(account, Transfers.E.Send({ transferId: "t1", cents: 1 }))
      .checkpoint("sent");

    const sent = (await story.run()).checkpoints.sent.records.stored;
    const run = await story.closeTab({ inflight: "land", lostAcked: 0 }).run();

    expect(run.end.records.stored).toEqual(sent);
  });

  it("Persistence O1, E4: lostAcked past the open's landed batches undoes every one of them, back to the records the open loaded", async () => {
    const story = Story.app(bankSetup, {
      id: "death/lost-all",
      fixtures: [BankFake],
    })
      .ensure(account)
      .send(account, Transfers.E.Send({ transferId: "t1", cents: 1 }));

    const run = await story.closeTab({ inflight: "land", lostAcked: 99 }).run();

    // The open loaded nothing: every batch it was told landed is lost.
    expect(run.end.records.stored).toEqual(new Map());
  });
});

describe("a dead open is never answered (Host I11)", () => {
  it("Host I11: a call held at the death and released after it runs its handler, is marked handled, and the dead open hears no ending", async () => {
    const story = Story.app(bankSetup, {
      id: "death/released-after",
      fixtures: [BankFake],
    })
      .ensure(account)
      .world(Bank.transfer.hold())
      .send(account, Transfers.E.Send({ transferId: "t1", cents: 1 }))
      .checkpoint("sent");

    const heard = (await story.run()).evidence.length;
    const run = await story.closeTab().world(Bank.transfer.release()).run();

    expect(run.end.read(Bank.transfer).map((c) => c.status)).toEqual(["handled"]);
    expect(run.evidence.slice(heard).filter((e) => e._tag === "Ended")).toEqual([]);
  });

  it("Host I11: the dead open's hide listeners are cleared: hiding the next open issues only that open's batches", async () => {
    const run = await planned("death/listeners-cleared")
      .reload({ inflight: "abort" })
      .send(rent, planRent)
      .hide()
      .run();

    // The planned Story is five steps, so the reload is step 5: open 1 issues nothing after it.
    expect(batchesOf(run, 1).filter((b) => b.step > 5)).toEqual([]);
    expect(batchesOf(run, 2).length).toBeGreaterThan(0);
  });
});
