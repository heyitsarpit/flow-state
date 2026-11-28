import { describe, expect, it } from "vite-plus/test";
import { mainCart, mainShopper } from "../../../fixtures/shop/app.ts";
import { Cart } from "../../../fixtures/shop/machines/cart.ts";
import { Shopper } from "../../../fixtures/shop/machines/shopper.ts";
import { currencyOver } from "../../../fixtures/shop/pending/guards.ts";
import { Carts } from "../../../fixtures/shop/server/carts.ts";
import { storeStory } from "../../../fixtures/shop/stories/usual.ts";
import { tonedAccount, tonedOver } from "../../../fixtures/transfers/pending/guards.ts";
import { threeOut } from "../../../fixtures/transfers/stories/releases.ts";
import { bankStory } from "../../../fixtures/transfers/stories/usual.ts";
import { Fake } from "../../../src/host/testing/index.ts";
import { heard, reports, reportsWithReasons } from "../../restore/opens.ts";

// Boot reports of a hold whose record does not read and of an old identity (Records R22, I21).
// Expected results: a reset position with held heads reports one HoldWithoutRecord on its work
// key and no UnboundLane, at each boot until the fresh actor's first save; the heads' unknowns
// are heard once. A group whose name no longer decodes under another build's stamp reports
// OldVersionActor, its lane-holding work key UnboundLane, and none RecordShapeChanged; its bytes
// are kept.

const ACCOUNT = "actor/Bank/Transfers/acct-1";
const WORK = "work/Bank/Transfers/acct-1";
const CART = 'actor/Shop/Cart/{"owner":"main"}';
const CART_WORK = 'work/Shop/Cart/{"owner":"main"}';

const count = (lines: ReadonlyArray<string>, line: string) =>
  lines.filter((l) => l === line).length;

const outThenToned = async () => {
  const first = await threeOut.run();

  return tonedOver("transfers/hold-without-record", first.checkpoints.out.records.stored)
    .checkpoint("booted")
    .reload()
    .checkpoint("rebooted")
    .ensure(tonedAccount)
    .checkpoint("ensured")
    .reload()
    .checkpoint("saved")
    .run();
};

describe("a hold whose record was reset (Records R22, I21)", () => {
  it("Records R22, I21: three transfers out under a release whose notice no longer reads report one HoldWithoutRecord on the work key at each of two boots, naming each head, and no UnboundLane", async () => {
    const run = await outThenToned();

    for (const open of [2, 3]) {
      expect(count(reports(run, open), `HoldWithoutRecord ${WORK}`)).toBe(1);
      expect(count(reports(run, open), `UnboundLane ${WORK}`)).toBe(0);
      expect(count(reports(run, open), `RecordShapeChanged ${ACCOUNT}`)).toBe(1);
    }

    const told = reportsWithReasons(run, 2).find((r) => String(r.code) === "HoldWithoutRecord");

    expect(["t1", "t2", "t3"].every((id) => told?.reason.includes(id) === true)).toBe(true);
  });

  it("Records R22, R16: the fresh account hears each held transfer's unknown Restored once, and the boot after its first save reports neither HoldWithoutRecord nor UnboundLane", async () => {
    const run = await outThenToned();

    expect(heard(run, 3, "transfer")).toEqual(["Unsure", "Unsure", "Unsure"]);
    expect(heard(run, 4, "transfer")).toEqual([]);
    expect(count(reports(run, 4), `HoldWithoutRecord ${WORK}`)).toBe(0);
    expect(count(reports(run, 4), `UnboundLane ${WORK}`)).toBe(0);
  });

  it("Records R22 (must not): the same store under the release that wrote it reads the account, and reports no HoldWithoutRecord or UnboundLane", async () => {
    const first = await threeOut.run();
    const stored = first.checkpoints.out.records.stored;

    const run = await bankStory("transfers/hold-with-record")
      .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
      .reload({ reattach: false })
      .checkpoint("booted")
      .run();

    expect(reports(run, 2).filter((r) => r.endsWith(ACCOUNT))).toEqual([]);
    expect(count(reports(run, 2), `HoldWithoutRecord ${WORK}`)).toBe(0);
    expect(count(reports(run, 2), `UnboundLane ${WORK}`)).toBe(0);
  });
});

const addOut = storeStory("shop/cart-old-identity")
  .ensure(mainCart)
  .send(mainShopper, Shopper.E.SignIn({ name: "ada" }))
  .world(Carts.addLine.hold())
  .send(mainCart, Cart.E.Add({ lineId: "l1", variantId: "v1" }))
  .checkpoint("out");

describe("a cart of an old identity (Records R22, I21)", () => {
  it("Records R22, I21: a cart saved by owner alone, under the release that names carts by owner and currency, reports OldVersionActor and its held add's work UnboundLane at each of two boots, never RecordShapeChanged", async () => {
    const first = await addOut.run();

    const run = await currencyOver("shop/cart-old-identity", first.checkpoints.out.records.stored)
      .checkpoint("booted")
      .reload()
      .checkpoint("rebooted")
      .run();

    for (const open of [2, 3]) {
      expect(count(reports(run, open), `OldVersionActor ${CART}`)).toBe(1);
      expect(count(reports(run, open), `UnboundLane ${CART_WORK}`)).toBe(1);
      expect(reports(run, open).filter((r) => r.startsWith("RecordShapeChanged"))).toEqual([]);
    }
  });

  it("Records R22, I4: the old cart's keys keep their bytes across both boots, and nothing of it is heard", async () => {
    const first = await addOut.run();
    const stored = first.checkpoints.out.records.stored;

    const run = await currencyOver("shop/cart-old-identity-kept", stored)
      .reload()
      .checkpoint("rebooted")
      .run();

    const kept = run.checkpoints.rebooted.records.stored;

    expect([stored.has(CART), stored.has(CART_WORK)]).toEqual([true, true]);
    expect([kept.get(CART), kept.get(CART_WORK)]).toEqual([
      stored.get(CART),
      stored.get(CART_WORK),
    ]);
    expect(heard(run, 2, "add")).toEqual([]);
  });

  it("Records R22 (must not): the cart under the release that wrote it reads as the same identity and reports no OldVersionActor", async () => {
    const first = await addOut.run();
    const stored = first.checkpoints.out.records.stored;

    const run = await storeStory("shop/cart-same-identity")
      .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
      .reload({ reattach: false })
      .checkpoint("booted")
      .run();

    expect(reports(run, 2).filter((r) => r.startsWith("OldVersionActor"))).toEqual([]);
  });
});
