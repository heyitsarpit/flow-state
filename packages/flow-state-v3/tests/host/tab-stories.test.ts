import { describe, expect, it } from "vite-plus/test";
import { mainFlow } from "../../fixtures/shop/app.ts";
import type { Batch, StoryRun } from "../../src/host/testing/index.ts";
import { checked } from "../rules/rules.ts";

// Each row imports its fixture inside the test, so a Story whose words are not built yet fails
// its own rows only.
const shop = () => import("../../fixtures/shop/stories/tabs.ts");
const transfers = () => import("../../fixtures/transfers/stories/tabs.ts");
const session = () => import("../../fixtures/session/stories/tabs.ts");

// The fixtures' tab Stories (Host T7; Host R16 with the fence, Host R7, I12).

// A batch's status, a refused one's by its reason.
const statusOf = (b: Batch) => (b.status === "refused" ? b.reason : b.status);

const reasonsOf = (run: StoryRun<string>, name: string) =>
  run.end.records.batches.filter((b) => b.tab.name === name).map(statusOf);

describe("shop/back-twice-close (Host T7; R5, R6, I9, I11)", () => {
  it('Host T7: under inflight "abort" the reopened flow is at PAY, never at the slot', async () => {
    const run = checked(await (await shop()).backTwiceCloseAbort.run());

    expect(run.checkpoints.reopened.read(mainFlow)?.state).toBe("PAY");
  });

  it('Host T7: under inflight "land" the reopened flow is at the method, never at the slot', async () => {
    const run = checked(await (await shop()).backTwiceCloseLand.run());

    expect(run.checkpoints.reopened.read(mainFlow)?.state).toBe("SHIPPING.METHOD");
  });
});

describe("transfers/zombie-tab (Host R7)", () => {
  it("Host R16: the resumed tab's batch is refused fenced", async () => {
    const run = checked(await (await transfers()).zombieTab.run());

    expect(reasonsOf(run, "main").at(-1)).toBe("fenced");
  });

  it("Host R16: the owner's records are never overwritten by the resumed tab: no batch of it lands after it resumes", async () => {
    const run = checked(await (await transfers()).zombieTab.run());
    const resumed = run.steps.findIndex((s) => s._tag === "resume");

    expect(
      run.end.records.batches.filter(
        (b) => b.tab.name === "main" && b.step >= resumed && b.status === "landed",
      ),
    ).toEqual([]);
  });
});

describe("transfers/last-opener-owns (Host R16)", () => {
  it("Host R16: with no locks, the first tab's transfer after the second opened is refused fenced", async () => {
    const run = checked(await (await transfers()).lastOpenerOwns.run());

    expect(reasonsOf(run, "main").at(-1)).toBe("fenced");
  });
});

describe("session/second-tab (Host R7, I12)", () => {
  it("Host I12: the second tab saves nothing and the first tab's rename is the saved one", async () => {
    const run = checked(await (await session()).workspaceSecondTab.run());

    expect(run.end.records.batches.filter((b) => b.tab.name === "second")).toEqual([]);
    expect(
      [...run.end.records.stored.values()].some((t) => t.includes("From the second tab")),
    ).toBe(false);
    expect([...run.end.records.stored.values()].some((t) => t.includes("Acme"))).toBe(true);
  });
});

describe("tab load and structure (fixtures: S8 churn under L4, L2)", () => {
  it("Host R7: eight tabs opened in turn each own the account once the last closed, and every transfer lands", async () => {
    const run = checked(await (await transfers()).tabChurn.run());

    expect(
      run.end.records.batches.filter(
        (b) => b.status === "landed" && b.tab.name === "second" && b.acknowledges.length > 0,
      ),
    ).toHaveLength(8);
  });

  it('Host R16, I11: fifty transfers behind a held batch issue at most one batch behind it before the death, whose batch acknowledges every transfer; all land in issue order under inflight "land"', async () => {
    const run = await (await transfers()).deepHeldQueue.run();
    const held = run.end.records.batches.filter((b) => b.acknowledges.length > 0);
    const beforeDeath = held.filter((b) => b.step < (held.at(-1)?.step ?? 0));

    expect(beforeDeath.length <= 2).toBe(true);
    expect(held.length <= 3).toBe(true);
    expect(new Set(held.flatMap((b) => b.acknowledges)).size).toBe(50);
    expect(held.map((b) => b.status)).toEqual(held.map(() => "landed"));
    expect(held.map((b) => b.step)).toEqual(held.map((b) => b.step).toSorted((x, y) => x - y));
  });
});

describe("shop/second-tab-looks-again (Host R17: inTab; R7: Second)", () => {
  it("Host R17: inTab reads the second tab again after the first changed: it shows its own empty cart, the first tab two lines", async () => {
    const run = checked(await (await shop()).secondTabLooksAgain.run());
    const { mainCart } = await import("../../fixtures/shop/app.ts");

    const lines = (name: "second again" | "first") =>
      Object.keys(run.checkpoints[name].read(mainCart)?.memory.lines ?? {}).length;

    expect(lines("second again")).toBe(0);
    expect(lines("first")).toBe(2);
  });
});
