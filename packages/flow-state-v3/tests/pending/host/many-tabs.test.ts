import { describe, expect, it } from "vite-plus/test";
import { generate, type StoryRun } from "../../../src/host/testing/index.ts";
import { CATALOG } from "../../../src/core/catalog.ts";
import { manifests } from "../../../fixtures/index.ts";
import { checked } from "../../rules/rules.ts";

// Three and four tabs under Persistence O7 as written (Host R7, R16, R17, I11, I27): a Second
// stays Second after the owner closes and only its own reload or a new open owns; a chain of lost
// locks is refused by the fence at each step; with no locks the last opener owns; four tabs in
// mixed lives lose and double nothing; a dead tab is never answered among live ones.

const transfers = () => import("../../../fixtures/transfers/pending/tabs.ts");
const session = () => import("../../../fixtures/session/pending/tabs.ts");
const shop = () => import("../../../fixtures/shop/pending/tabs.ts");

const batchesOf = (run: StoryRun<string>, name: string) =>
  run.end.records.batches.filter((b) => b.tab.name === name);

const statusOf = (b: { readonly status: string; readonly reason?: string }) =>
  b.status === "refused" ? (b.reason ?? "refused") : b.status;

// The endings one tab's Runtimes heard, from that tab's records in the trace.
const endingsOf = (run: StoryRun<string>, name: string) =>
  run.trace.events.flatMap((e) => {
    const evidence = (
      e.record as {
        readonly evidence?: {
          readonly _tag: string;
          readonly channel?: string;
          readonly reason?: string;
        };
      }
    ).evidence;

    return e.tab.name === name && evidence?._tag === "Ended"
      ? [`${evidence.channel} ${evidence.reason}`]
      : [];
  });

describe("three tabs, the owner closes (Persistence O7; Host R7)", () => {
  it("Persistence O7: after the owner closes, both other tabs stay Second: they write nothing and their transfers end NotSent NoPersistence", async () => {
    const run = checked(await (await transfers()).threeTabsOwnerCloses.run());

    expect(batchesOf(run, "third")).toEqual([]);
    expect(endingsOf(run, "third")).toEqual(["notSent NoPersistence", "notSent NoPersistence"]);
  });

  it("Persistence O7: the first of them to reload owns the account and loads; its next transfer lands", async () => {
    const run = checked(await (await transfers()).threeTabsOwnerCloses.run());

    expect(
      run.end.records.loads.filter((l) => l.tab.name === "second").map((l) => l.tab.open),
    ).toEqual([2]);
    expect(batchesOf(run, "second").map(statusOf)).toEqual(["landed"]);
  });

  it("Persistence O7: the shop's checkout, reopened by the second tab's reload, is where the first tab left it; the third still saves nothing", async () => {
    const run = checked(await (await shop()).threeTabsCheckout.run());
    const { mainFlow } = await import("../../../fixtures/shop/app.ts");

    expect(run.checkpoints["second owns"].read(mainFlow)?.state).toBe("SHIPPING.METHOD");
    expect(batchesOf(run, "third")).toEqual([]);
  });
});

describe("a chain of fences (Host R16, I27)", () => {
  it("Host I27: the frozen first and second tabs resume and send: each batch is refused fenced", async () => {
    const run = checked(await (await transfers()).chainOfFences.run());

    expect(batchesOf(run, "main").map(statusOf).at(-1)).toBe("fenced");
    expect(batchesOf(run, "second").map(statusOf).at(-1)).toBe("fenced");
  });

  it("Host I27: once the third tab owns, only its records land: the store after the zombies is the store it left", async () => {
    const run = checked(await (await transfers()).chainOfFences.run());

    expect(run.checkpoints["after the zombies"].records.stored).toEqual(
      run.checkpoints["third owns"].records.stored,
    );
  });
});

describe("no locks, three openers (Host R16)", () => {
  it("Host R16: the last opener owns: the first two tabs' renames are refused fenced and the third's lands", async () => {
    const run = checked(await (await session()).threeOpenersNoLocks.run());
    const at = run.checkpoints["third owns"].records.batches;

    expect(at.filter((b) => b.tab.name === "third").map(statusOf)).toContain("landed");
    expect(
      at
        .filter((b) => b.tab.name !== "third")
        .map(statusOf)
        .every((s) => s === "fenced"),
    ).toBe(true);
  });

  it("Host R16: once the owner closes nobody owns: the first tab, fenced, writes nothing more", async () => {
    const run = checked(await (await session()).threeOpenersNoLocks.run());
    const before = run.checkpoints["third owns"].records.batches.filter(
      (b) => b.tab.name === "main",
    ).length;

    expect(
      run.checkpoints["nobody owns"].records.batches.filter((b) => b.tab.name === "main"),
    ).toHaveLength(before);
  });

  it("Host R16: the second tab's reload owns again: its rename lands", async () => {
    const run = checked(await (await session()).threeOpenersNoLocks.run());

    expect(
      run.checkpoints["second owns"].records.batches
        .filter((b) => b.tab.name === "second" && b.tab.open === 2)
        .map(statusOf),
    ).toContain("landed");
  });
});

describe("four tabs in mixed lives (Host R5, R7, I11)", () => {
  it("Host I11: every run rule holds: no transfer's ending is lost or heard twice", async () => {
    checked(await (await transfers()).fourTabsMixed.run());
  });

  it("Host R7: only the owner's opens write: the frozen, the third and the fourth tab write nothing", async () => {
    const run = await (await transfers()).fourTabsMixed.run();

    expect(run.end.records.batches.filter((b) => b.tab.name !== "main")).toEqual([]);
  });

  it("Host R5: the owner's batch in flight at its reload lands once, unanswered, and its reopen loads it", async () => {
    const run = await (await transfers()).fourTabsMixed.run();
    const first = batchesOf(run, "main").filter(
      (b) => b.tab.open === 1 && b.acknowledges.length > 0,
    );

    expect(first.map((b) => [statusOf(b), b.answered._tag])).toEqual([["landed", "None"]]);
  });

  it("Persistence O7: each Second tab's transfer ends NotSent NoPersistence, once", async () => {
    const run = await (await transfers()).fourTabsMixed.run();

    expect(["second", "third", "fourth"].map((t) => endingsOf(run, t))).toEqual([
      ["notSent NoPersistence"],
      ["notSent NoPersistence"],
      ["notSent NoPersistence"],
    ]);
  });
});

describe("a tab dies among three live ones (Host I11)", () => {
  it("Host I11: nothing of the dead tab is written after its death", async () => {
    const run = await (await transfers()).deathAmongThree.run();
    const death = run.steps.findIndex((s) => s._tag === "closeTab");

    expect(batchesOf(run, "main").filter((b) => b.step > death)).toEqual([]);
  });

  it("Host I11: the dead tab's held call, released after the death, is handled and answered to no one", async () => {
    const run = await (await transfers()).deathAmongThree.run();
    const { Bank } = await import("../../../fixtures/transfers/server/bank.ts");

    expect(run.end.read(Bank.transfer).map((c) => c.status)).toEqual(["handled"]);
    expect(endingsOf(run, "main").filter((e) => e.startsWith("success"))).toEqual([]);
  });

  it("Persistence O7: the three live tabs each end their transfer NotSent NoPersistence, once", async () => {
    const run = checked(await (await transfers()).deathAmongThree.run());

    expect(["second", "third", "fourth"].map((t) => endingsOf(run, t))).toEqual([
      ["notSent NoPersistence"],
      ["notSent NoPersistence"],
      ["notSent NoPersistence"],
    ]);
  });
});

describe("a Second tab tells the app (Persistence O7; Diagnostics)", () => {
  it("Persistence O7: SecondTabNoPersistence is a code of the catalog, with its help", () => {
    expect(Object.keys(CATALOG)).toContain("SecondTabNoPersistence");
  });

  it("Persistence O7: a Second tab's ready reports SecondTabNoPersistence once, so the app can show a hint", async () => {
    const run = await (await transfers()).threeTabsOwnerCloses.run();
    const reported = run.trace.events.filter(
      (e) =>
        e.tab.name === "second" &&
        e.tab.open === 1 &&
        JSON.stringify(e.record).includes("SecondTabNoPersistence"),
    );

    expect(reported).toHaveLength(1);
  });
});

describe("generated runs draw up to four tabs (the user, Host R17)", () => {
  const sampled = manifests.find((m) => m.name === "transfers")?.samples[0];

  // The tabs a generated run's steps name.
  const tabsIn = (steps: ReadonlyArray<{ readonly _tag: string } & Record<string, unknown>>) =>
    new Set(
      steps.flatMap((s) => (s._tag === "openTab" || s._tag === "inTab" ? [String(s["tab"])] : [])),
    );

  it("Host R17: stress runs over seeds 1 to 20 open a second tab in some run and never more than three besides the default", () => {
    const counts =
      sampled === undefined
        ? []
        : Array.from(
            { length: 20 },
            (_, n) =>
              tabsIn(generate(sampled, { drawing: "stress", seed: n + 1 }).steps as never).size,
          );

    expect(Math.max(0, ...counts)).toBeGreaterThan(0);
    expect(Math.max(0, ...counts)).toBeLessThanOrEqual(3);
  });
});
