import { describe, expect, it } from "vite-plus/test";
import { account, bankSetup } from "../../../fixtures/transfers/app.ts";
import { Transfers } from "../../../fixtures/transfers/machines/transfers.ts";
import { BankFake } from "../../../fixtures/transfers/server/layer.ts";
import { Story } from "../../../src/host/testing/index.ts";

// The tab table (Host R7, R5, the Tabs algorithm; Host R7): one row per page word and tab
// life, its expected end read from the run's tab lives (`run.tabs`) or its script fault. Rows
// with `freeze` and `resume` follow Host R17: a page freezes only
// while hidden, a frozen page hears no page event and runs no step, and `resume` leaves it hidden.

type Life = "Shown" | "Hidden" | "Frozen" | "Gone" | "Unopened";

type Expected =
  | { readonly life: "Shown" | "Hidden" | "Frozen" | "Gone"; readonly open: number }
  | { readonly fault: string };

const bank = (id: string) =>
  Story.app(bankSetup, { id, fixtures: [BankFake], tabs: ["second"] }).ensure(account);

// Each life of the tab a row acts on: "main" for the first four, "second" never opened.
const reach = {
  Shown: (s: ReturnType<typeof bank>) => s,
  Hidden: (s: ReturnType<typeof bank>) => s.hideTab("main"),
  Frozen: (s: ReturnType<typeof bank>) => s.hideTab("main").freezeTab("main"),
  Gone: (s: ReturnType<typeof bank>) => s.closeTab("main"),
  Unopened: (s: ReturnType<typeof bank>) => s,
} satisfies Record<Life, unknown>;

const subject = (life: Life) => (life === "Unopened" ? "second" : "main");

const words = {
  hideTab: (s: ReturnType<typeof bank>, t: "main" | "second") => s.hideTab(t),
  showTab: (s: ReturnType<typeof bank>, t: "main" | "second") => s.showTab(t),
  freezeTab: (s: ReturnType<typeof bank>, t: "main" | "second") => s.freezeTab(t),
  resumeTab: (s: ReturnType<typeof bank>, t: "main" | "second") => s.resumeTab(t),
  closeTab: (s: ReturnType<typeof bank>, t: "main" | "second") => s.closeTab(t),
  reloadTab: (s: ReturnType<typeof bank>, t: "main" | "second") => s.reloadTab(t),
  openTab: (s: ReturnType<typeof bank>, t: "main" | "second") => s.openTab(t),
  send: (s: ReturnType<typeof bank>) =>
    s.send(account, Transfers.E.Send({ transferId: "t1", cents: 1 })),
  inTab: (s: ReturnType<typeof bank>, t: "main" | "second") =>
    s.inTab(t, (on) => on.send(account, Transfers.E.Send({ transferId: "t1", cents: 1 }))),
};

const TABLE: Record<keyof typeof words, Record<Life, Expected | "none">> = {
  hideTab: {
    Shown: { life: "Hidden", open: 1 },
    Hidden: { fault: "AlreadyHidden" },
    Frozen: { fault: "TabFrozen" },
    Gone: { fault: "TabClosed" },
    Unopened: { fault: "TabNotOpen" },
  },
  showTab: {
    Shown: { fault: "AlreadyShown" },
    Hidden: { life: "Shown", open: 1 },
    Frozen: { fault: "TabFrozen" },
    Gone: { fault: "TabClosed" },
    Unopened: { fault: "TabNotOpen" },
  },
  freezeTab: {
    Shown: { fault: "NotHidden" },
    Hidden: { life: "Frozen", open: 1 },
    Frozen: { fault: "AlreadyFrozen" },
    Gone: { fault: "TabClosed" },
    Unopened: { fault: "TabNotOpen" },
  },
  resumeTab: {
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
  reloadTab: {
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
  send: {
    Shown: { life: "Shown", open: 1 },
    Hidden: { life: "Hidden", open: 1 },
    Frozen: { fault: "TabFrozen" },
    Gone: { fault: "TabClosed" },
    // An actor step names its tab through the tab's own builder, so no row reaches an unopened one.
    Unopened: "none",
  },
  inTab: {
    Shown: { life: "Shown", open: 1 },
    Hidden: { life: "Hidden", open: 1 },
    Frozen: { fault: "TabFrozen" },
    Gone: { fault: "TabClosed" },
    Unopened: { fault: "TabNotOpen" },
  },
};

describe("the tab table (Host R7; the Tabs algorithm; Host R7)", () => {
  for (const [word, row] of Object.entries(TABLE))
    for (const [life, expected] of Object.entries(row)) {
      if (expected === "none") continue;
      const tab = subject(life as Life);

      it(`Host R7: ${word} on a ${life} tab ${"fault" in expected ? `is the script fault ${expected.fault}` : `leaves it ${expected.life}, open ${String(expected.open)}`}`, async () => {
        const story = words[word as keyof typeof words](
          reach[life as Life](bank(`tabs/${word}-${life}`)),
          tab,
        );

        if ("fault" in expected) {
          await expect(story.run()).rejects.toThrow(expected.fault);

          return;
        }

        const run = await story.run();

        expect(run.tabs[tab]).toEqual({ life: expected.life, open: expected.open });
      });
    }
});

describe("inTab runs steps on an open tab (the user's inTab)", () => {
  it("Host R7: inTab nested in openTab runs its steps on the named tab, the open one, in order", async () => {
    const run = await bank("tabs/in-tab-nested")
      .hideTab("main")
      .openTab("second", (t) =>
        t.inTab("main", (m) => m.send(account, Transfers.E.Send({ transferId: "t9", cents: 9 }))),
      )
      .run();

    expect(
      run.end.records.batches.filter((b) => b.acknowledges.length > 0).map((b) => b.tab.name),
    ).toEqual(["main"]);
  });
});

describe("time on each tab life (the Tabs algorithm: advance)", () => {
  // A transfer's nudge fires 20 seconds after its send.
  const nudged = (run: { readonly evidence: ReadonlyArray<{ readonly _tag: string }> }) =>
    run.evidence.filter((e) => e._tag === "Turn" && JSON.stringify(e).includes("Nudge")).length;

  const sent = (life: Exclude<Life, "Unopened" | "Gone">) =>
    reach[life](
      bank(`tabs/advance-${life}`).send(account, Transfers.E.Send({ transferId: "t1", cents: 1 })),
    );

  it("Host R7: a shown tab's timers fire as the one clock moves", async () => {
    expect(nudged(await sent("Shown").advance("21 seconds").run())).toBe(1);
  });

  it("Host R7: a hidden tab's timers fire as the one clock moves", async () => {
    expect(nudged(await sent("Hidden").advance("21 seconds").run())).toBe(1);
  });

  it("Host R7: a frozen tab's clock stands still while frozen, and its due timer fires once at resume", async () => {
    const frozen = sent("Frozen").advance("21 seconds");

    expect(nudged(await frozen.checkpoint("frozen").run())).toBe(0);
    expect(nudged(await frozen.resumeTab("main").run())).toBe(1);
  });

  it("Host R5: a closed tab's clock never moves: its due timer never fires", async () => {
    const run = await bank("tabs/advance-Gone")
      .send(account, Transfers.E.Send({ transferId: "t1", cents: 1 }))
      .closeTab("main")
      .advance("21 seconds")
      .run();

    expect(nudged(run)).toBe(0);
  });
});
