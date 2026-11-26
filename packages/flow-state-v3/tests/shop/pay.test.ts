import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { checkout } from "../../fixtures/shop/app.ts";
import { PayMachine } from "../../fixtures/services/shop/machines/pay.ts";
import { Shop } from "../../fixtures/services/shop/server/shop.ts";
import { busyRefused, long, lostConfirm, usual } from "../../fixtures/shop/stories/usual.ts";
import type { Evidence } from "../../src/host/inspect.ts";
import type { Cut, StoryRun } from "../../src/host/testing/index.ts";
import { checked } from "../rules/rules.ts";

const payment = (cut: Cut) => {
  const snapshot = cut.read(checkout);

  return snapshot === undefined
    ? undefined
    : PayMachine.definition.O.pay.get(snapshot.operations, { intentId: "pi1" });
};

const payEndings = (run: StoryRun) =>
  run.evidence.flatMap((e) =>
    e._tag === "Ended" && e.operation === "pay" ? [`${e.channel} ${e.reason}`] : [],
  );

describe("Pay across a reload", () => {
  it("a confirm held at response past its deadline reads unknown after a reload, told once, and the shop handled one confirm (Records R16, Restore I6; WriteLanes R2)", async () => {
    const run = checked(await lostConfirm.run());
    const { late, reloaded, after } = run.checkpoints;

    expect(payment(run.checkpoints["before deadline"])).toEqual(
      Option.some(
        expect.objectContaining({
          pending: true,
          uncertain: false,
          waiting: false,
          retryCount: 0,
        }),
      ),
    );
    expect(late.read(checkout)?.state).toBe("UNSURE");
    expect(reloaded.now).toBe(61_000);
    expect(reloaded.read(checkout)?.state).toBe("UNSURE");
    expect(payment(reloaded)).toEqual(
      Option.some(
        expect.objectContaining({
          pending: false,
          uncertain: true,
          waiting: false,
          retryCount: 0,
        }),
      ),
    );
    expect(reloaded.inspection.lanes.map((l) => [l.operation, l.state])).toEqual([["pay", "Held"]]);
    // The unknown told before the reload is not told again (Records R16).
    expect(payEndings(run)).toEqual(["unknown TimedOut"]);
    expect(reloaded.read(Shop.confirm).map((c) => c.status)).toEqual(["held at response"]);
    expect(after.read(Shop.confirm).map((c) => c.status)).toEqual(["held at response"]);
    expect(after.read(Shop).intents).toEqual({ pi1: "requires_capture" });
    expect(after.read(Shop.intent).map((c) => c.status)).toEqual(["answered"]);
    expect(after.read(Shop).orders).toEqual({ c1: "o1" });
  });
});

describe("the usual and long Stories", () => {
  it("pays through a double click, a decline and a busy queue, and a leave mid-charge voids the hold (WriteLanes R7, R8; Turn R14)", async () => {
    const run = checked(await usual.run());
    const { paid, declined, retried, left, end } = run.checkpoints;

    expect(paid.read(checkout)?.state).toBe("PAID");
    expect(paid.read(checkout)?.memory.receipt).toEqual({
      orderId: "o1",
      afterUnsure: false,
      alreadyPlaced: false,
    });
    expect(paid.read(Shop.confirm)).toHaveLength(1);
    expect(declined.read(checkout)?.state).toBe("CARD");
    expect(declined.read(checkout)?.memory.notice).toBe("Your card was declined (card_declined).");
    expect(retried.read(checkout)?.state).toBe("PAID");
    expect(retried.read(Shop).orders).toEqual({ c1: "o1", c2: "o2" });
    expect(left.read(checkout)?.state).toBe("LEFT");
    expect(left.read(checkout)?.memory.notice).toBe("The hold on your card was released.");
    expect(left.read(Shop.voidAuthorization)).toHaveLength(1);
    expect(end.read(checkout)?.state).toBe("LEFT");
  });

  it("the long Story over fourteen carts places eleven of them once each (WriteLanes I6)", async () => {
    const run = checked(await long.run());

    expect(Object.keys(run.end.read(Shop).orders)).toHaveLength(11);
    expect(run.end.read(Shop.placeOrder)).toHaveLength(11);
  });
});

describe("a refused ending turn", () => {
  it("is refused, refused again on its one redelivery, kept, and tried once after a reload, leaving Pay as it was (Turn R8, Turn I14, WriteLanes I15, Actors R15)", async () => {
    const run = checked(await busyRefused.run());
    const { refused, reloaded } = run.checkpoints;

    const issues = run.evidence.flatMap((e) => (e._tag === "Issue" ? [e.code] : []));

    expect(issues).toEqual(["InvalidTurn", "InvalidTurn", "InvalidTurn"]);
    expect(refused.read(checkout)?.state).toBe("PAYING");
    expect(refused.read(checkout)?.memory).toEqual(expect.objectContaining({ busyTries: 0 }));
    expect(refused.inspection.owed.map((o) => [o.operation, o.reason, o.delivery])).toEqual([
      ["pay", "Busy", "Kept"],
    ]);
    expect(reloaded.inspection.owed.map((o) => o.delivery)).toEqual(["Kept"]);
    expect(reloaded.read(Shop.confirm)).toHaveLength(1);
  });

  it("Turn I14: a refused turn publishes exactly one issue-only snapshot, with state and memory as they were", async () => {
    const run = checked(await busyRefused.run());
    const refusal = run.evidence.findIndex((e) => e._tag === "Issue");
    const delivered = run.evidence.findLastIndex((e, i) => i < refusal && e._tag === "Delivered");
    const before = run.evidence.findLast((e, i) => i < delivered && e._tag === "Published");

    const published = run.evidence
      .slice(delivered + 1, refusal + 2)
      .filter((e) => e._tag === "Published");

    // The refusal's own publication says why: it is no turn's (Changes C6).
    const shown = (e: Evidence) =>
      e._tag === "Published"
        ? Option.some({ state: e.state, memory: e.memory, why: e.why })
        : Option.none();

    const refused = Option.flatMap(Option.fromUndefinedOr(published[0]), shown);
    const was = Option.flatMap(Option.fromUndefinedOr(before), shown);

    expect(refusal).toBeGreaterThan(delivered);
    expect(published).toHaveLength(1);
    expect(Option.map(refused, (r) => r.why)).toEqual(Option.some("Other"));
    expect(Option.map(refused, ({ state, memory }) => ({ state, memory }))).toEqual(
      Option.map(was, ({ state, memory }) => ({ state, memory })),
    );
  });
});
