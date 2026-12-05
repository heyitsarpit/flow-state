import { Record } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { account, bankSetup } from "../../fixtures/transfers/app.ts";
import { Transfers } from "../../fixtures/transfers/machines/transfers.ts";
import { BankFake } from "../../fixtures/transfers/server/layer.ts";
import { Story, type StoryRun, Tab, turnsOf } from "../../src/host/testing/index.ts";
import { runRules } from "../../fixtures/rules.ts";

const second = Tab("second");

// The tab table (Host R7, R17; the Tabs algorithm): one row per page word and life of the declared
// tab `second`, its expected end read from the run's tab lives (`run.tabs`) or its script fault.
// Rows with `freeze` and `resume` follow Host R17: a page freezes only while hidden, a frozen page
// hears no page event and runs no step, and `resume` leaves it hidden.

type Life = "Shown" | "Hidden" | "Frozen" | "Gone" | "Unopened";

type Expected =
  | { readonly life: "Shown" | "Hidden" | "Frozen" | "Gone"; readonly open: number }
  | { readonly fault: string };

const bank = (id: string) =>
  Story.app(bankSetup, { id, fixtures: [BankFake], runRules }).ensure(account);

type Bank = ReturnType<typeof bank>;

const opened = (s: Bank) => s.openTab(second, (t) => t.ensure(account));

// Each life of `second` a row acts on.
const reach = {
  Unopened: (s: Bank) => s,
  Shown: (s: Bank) => opened(s),
  Hidden: (s: Bank) => opened(s).hide(second),
  Frozen: (s: Bank) => opened(s).hide(second).freeze(second),
  Gone: (s: Bank) => opened(s).closeTab(second),
} satisfies Record<Life, unknown>;

const send = Transfers.E.Send({ transferId: "t1", cents: 1 });

const words = {
  hide: (s: Bank) => s.hide(second),
  show: (s: Bank) => s.show(second),
  freeze: (s: Bank) => s.freeze(second),
  resume: (s: Bank) => s.resume(second),
  closeTab: (s: Bank) => s.closeTab(second),
  reload: (s: Bank) => s.reload(second),
  openTab: (s: Bank) => s.openTab(second, (t) => t.ensure(account)),
  inTab: (s: Bank) => s.inTab(second, (t) => t.send(account, send)),
};

const TABLE: Record<keyof typeof words, Record<Life, Expected>> = {
  hide: {
    Shown: { life: "Hidden", open: 1 },
    Hidden: { fault: "AlreadyHidden" },
    Frozen: { fault: "TabFrozen" },
    Gone: { fault: "TabClosed" },
    Unopened: { fault: "TabNotOpen" },
  },
  show: {
    Shown: { fault: "AlreadyShown" },
    Hidden: { life: "Shown", open: 1 },
    Frozen: { fault: "TabFrozen" },
    Gone: { fault: "TabClosed" },
    Unopened: { fault: "TabNotOpen" },
  },
  freeze: {
    Shown: { fault: "NotHidden" },
    Hidden: { life: "Frozen", open: 1 },
    Frozen: { fault: "AlreadyFrozen" },
    Gone: { fault: "TabClosed" },
    Unopened: { fault: "TabNotOpen" },
  },
  resume: {
    Shown: { fault: "NotFrozen" },
    Hidden: { fault: "NotFrozen" },
    Frozen: { life: "Hidden", open: 1 },
    Gone: { fault: "TabClosed" },
    Unopened: { fault: "TabNotOpen" },
  },
  closeTab: {
    Shown: { life: "Gone", open: 1 },
    Hidden: { life: "Gone", open: 1 },
    Frozen: { life: "Gone", open: 1 },
    Gone: { fault: "TabClosed" },
    Unopened: { fault: "TabNotOpen" },
  },
  // A frozen page brought back is reloaded (pageshow with persisted): a death that hears no
  // pagehide, then a boot, as closeTab on a frozen tab is a death that hears none.
  reload: {
    Shown: { life: "Shown", open: 2 },
    Hidden: { life: "Shown", open: 2 },
    Frozen: { life: "Shown", open: 2 },
    Gone: { fault: "TabClosed" },
    Unopened: { fault: "TabNotOpen" },
  },
  openTab: {
    Shown: { fault: "TabOpen" },
    Hidden: { fault: "TabOpen" },
    Frozen: { fault: "TabOpen" },
    Gone: { life: "Shown", open: 2 },
    Unopened: { life: "Shown", open: 1 },
  },
  inTab: {
    Shown: { life: "Shown", open: 1 },
    Hidden: { life: "Hidden", open: 1 },
    Frozen: { fault: "TabFrozen" },
    Gone: { fault: "TabClosed" },
    Unopened: { fault: "TabNotOpen" },
  },
};

describe("the tab table (Host R7, R17; the Tabs algorithm)", () => {
  for (const [word, row] of Record.toEntries(TABLE))
    for (const [life, expected] of Record.toEntries(row))
      it(`Host R17: ${word} on a ${life} tab ${"fault" in expected ? `is the script fault ${expected.fault}` : `leaves it ${expected.life}, open ${String(expected.open)}`}`, async () => {
        const story = words[word](reach[life](bank(`tabs/${word}-${life}`)));

        if ("fault" in expected) {
          await expect(story.run()).rejects.toThrow(expected.fault);

          return;
        }

        expect((await story.run()).tabs["second"]).toEqual({
          life: expected.life,
          open: expected.open,
        });
      });
});

describe("the default tab and tab values (Host R17)", () => {
  it("Host R17: the root chain is the default tab: hide() hides it, and run.tabs names it main", async () => {
    expect((await bank("tabs/default-hide").hide().run()).tabs["main"]).toEqual({
      life: "Hidden",
      open: 1,
    });
  });

  it("Host R17: an actor step after the default tab closed is the script fault TabClosed", async () => {
    await expect(bank("tabs/default-closed").closeTab().send(account, send).run()).rejects.toThrow(
      "TabClosed",
    );
  });

  it("Host R17: two Tab values with one name used in one Story are the script fault DuplicateTab", async () => {
    const twin = Tab("second");

    await expect(
      bank("tabs/duplicate")
        .openTab(second, (t) => t.ensure(account))
        .openTab(twin, (t) => t.ensure(account))
        .run(),
    ).rejects.toThrow("DuplicateTab");
  });

  it('Host R17: a declared Tab("main") names the default tab again: the script fault DuplicateTab', async () => {
    const main = Tab("main");

    await expect(
      bank("tabs/declared-main")
        .openTab(main, (t) => t.ensure(account))
        .run(),
    ).rejects.toThrow("DuplicateTab");
  });

  it("Host R17: inTab runs its steps on the named tab only: the transfer's batch carries that tab", async () => {
    const run = await bank("tabs/in-tab")
      .closeTab()
      .openTab(second, (t) => t.ensure(account))
      .inTab(second, (t) => t.send(account, send))
      .run();

    expect(
      run.end.records.batches.filter((b) => b.acknowledges.length > 0).map((b) => b.tab.name),
    ).toEqual(["second"]);
  });
});

describe("time on each tab life (the Tabs algorithm: advance)", () => {
  // A transfer's nudge fires 20 seconds after its send.
  const nudged = (run: StoryRun<string>) => turnsOf(run, Transfers.E.Nudge).length;

  // The tab that sends is the one whose life the row names: the default tab here.
  const sent = (life: Exclude<Life, "Unopened" | "Gone">) => {
    const story = bank(`tabs/advance-${life}`).send(
      account,
      Transfers.E.Send({ transferId: "t1", cents: 1 }),
    );

    return { Shown: story, Hidden: story.hide(), Frozen: story.hide().freeze() }[life];
  };

  it("Host R7: a shown tab's timers fire as the one clock moves", async () => {
    expect(nudged(await sent("Shown").advance("21 seconds").run())).toBe(1);
  });

  it("Host R7: a hidden tab's timers fire as the one clock moves", async () => {
    expect(nudged(await sent("Hidden").advance("21 seconds").run())).toBe(1);
  });

  it("Host R7: a frozen tab's clock stands still while frozen, and its due timer fires once at resume", async () => {
    const frozen = sent("Frozen").advance("21 seconds");

    expect(nudged(await frozen.run())).toBe(0);
    expect(nudged(await frozen.resume().run())).toBe(1);
  });

  it("Host R5: a closed tab's clock never moves: its due timer never fires", async () => {
    const run = await bank("tabs/advance-Gone")
      .send(account, Transfers.E.Send({ transferId: "t1", cents: 1 }))
      .closeTab()
      .advance("21 seconds")
      .run();

    expect(nudged(run)).toBe(0);
  });
});
