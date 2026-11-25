import { Fake, samplesOf, Story } from "../../../src/host/testing/index.ts";
import { cellsCheckout, cellsSetup } from "../app.ts";
import { Cells } from "../machines/cells.ts";
import { Shop } from "../../services/shop/server/shop.ts";
import { ShopFake, ShopFakeSteadfast } from "../../services/shop/server/layer.ts";

/**
 * The Cells checkout over its port fake, with no steps yet: every Cells Story starts here.
 */
export const cellsStory = (id: string) => Story.app(cellsSetup, { id, fixtures: [ShopFake] });

const cart = (n: number) => Cells.E.Start({ cartId: `c${n}`, intentId: `pi${n}` });

const visa = Cells.E.PayRequested({ paymentMethodId: "visa" });

/**
 * A shopper aborts before paying, pays through a busy queue, then aborts a charge whose answer was
 * lost, which releases the hold, and leaves.
 */
export const usual = cellsStory("cells/usual")
  .ensure(cellsCheckout)
  .advance("1 second")
  .send(cellsCheckout, cart(1))
  .send(cellsCheckout, Cells.E.AbortPay())
  .advance("2 seconds")
  .world(Shop.busy({ retryAfterMs: 1500 }))
  .send(cellsCheckout, visa)
  .advance("1500 millis")
  .checkpoint("paid")
  .send(cellsCheckout, Cells.E.Done())
  .send(cellsCheckout, cart(2))
  .world(Shop.confirm.drop())
  .send(cellsCheckout, visa)
  .checkpoint("unsure")
  .send(cellsCheckout, Cells.E.AbortPay())
  .checkpoint("aborted")
  .advance("3 seconds")
  .send(cellsCheckout, Cells.E.Leave())
  .detach(cellsCheckout)
  .advance("4 seconds")
  .ensure(cellsCheckout)
  .checkpoint("end");

type CellsStory = ReturnType<typeof cellsStory>;

const abortedOnTheWire = (story: CellsStory) =>
  story
    .world(Shop.confirm.hold({ at: "response" }))
    .send(cellsCheckout, visa)
    .send(cellsCheckout, Cells.E.AbortPay())
    .world(Shop.confirm.release())
    .advance("3 seconds")
    .send(cellsCheckout, Cells.E.Leave());

const abortedWhileUnsure = (story: CellsStory) =>
  story
    .world(Shop.confirm.drop())
    .send(cellsCheckout, visa)
    .send(cellsCheckout, Cells.E.AbortPay())
    .advance("3 seconds")
    .send(cellsCheckout, Cells.E.Leave());

const paid = (story: CellsStory) =>
  story
    .send(cellsCheckout, Cells.E.AbortPay())
    .send(cellsCheckout, visa)
    .advance("1 second")
    .send(cellsCheckout, Cells.E.Done());

const round = (story: CellsStory, n: number) => {
  const started = story.advance("1 second").send(cellsCheckout, cart(n));
  const variants = [paid, abortedOnTheWire, abortedWhileUnsure] as const;
  const next = variants[n % variants.length]?.(started) ?? started;

  return n % 4 === 3 ? next.reload() : next;
};

/**
 * Fourteen carts paid, aborted on the wire or aborted while unsure, with a reload every fourth:
 * about a hundred steps, for the bench.
 */
export const long = Array.from({ length: 14 }, (_, n) => n)
  .reduce(round, cellsStory("cells/long").ensure(cellsCheckout))
  .checkpoint("end");

/**
 * A stress run from seed 56, printed by the generator and pasted here, over the uninterruptible
 * port fake. The reload sweep and the bench run it as any Story.
 */
export const seededStress = Story.app(cellsSetup, {
  id: "cells/stress-56",
  fixtures: [ShopFakeSteadfast],
})
  .ensure(cellsCheckout)
  .world(Fake.storage.hold())
  .advance("7 millis")
  .hide()
  .advance("5 millis")
  .advance("5 millis")
  .show()
  .send(cellsCheckout, Cells.E.PayRequested({ paymentMethodId: "visa" }))
  .world(Fake.storage.refuse())
  .advance("15 millis")
  .send(cellsCheckout, Cells.E.Start({ cartId: "c1", intentId: "pi1" }))
  .send(cellsCheckout, Cells.E.PayRequested({ paymentMethodId: "visa" }))
  .send(cellsCheckout, Cells.E.Start({ cartId: "c2", intentId: "pi2" }))
  .send(cellsCheckout, Cells.E.Done())
  .advance("20 millis")
  .advance("20 millis")
  .advance("4 millis")
  .advance("10 millis")
  .send(cellsCheckout, Cells.E.Leave())
  .send(cellsCheckout, Cells.E.PayRequested({ paymentMethodId: "visa" }))
  .send(cellsCheckout, Cells.E.Leave())
  .hide()
  .send(cellsCheckout, Cells.E.PayRequested({ paymentMethodId: "visa" }))
  .world(Fake.storage.refuse())
  .freeze()
  .resume()
  .advance("20 millis")
  .send(cellsCheckout, Cells.E.CheckAgain())
  .send(cellsCheckout, Cells.E.AbortPay())
  .world(Fake.storage.hold())
  .advance("10 millis")
  .advance("10 millis")
  .send(cellsCheckout, Cells.E.AbortPay())
  .advance("6 millis")
  .send(cellsCheckout, Cells.E.PayRequested({ paymentMethodId: "visa" }))
  .world(Fake.storage.hold())
  .send(cellsCheckout, Cells.E.PayRequested({ paymentMethodId: "visa" }))
  .send(cellsCheckout, Cells.E.CheckAgain())
  .send(cellsCheckout, Cells.E.PayRequested({ paymentMethodId: "visa" }))
  .show()
  .send(cellsCheckout, Cells.E.PayRequested({ paymentMethodId: "visa" }))
  .hide()
  .advance("13 millis")
  .send(cellsCheckout, Cells.E.PayRequested({ paymentMethodId: "visa" }))
  .send(cellsCheckout, Cells.E.Start({ cartId: "c1", intentId: "pi1" }))
  .world(Fake.network.offline())
  .send(cellsCheckout, Cells.E.AbortPay())
  .world(Fake.storage.refuse())
  .send(cellsCheckout, Cells.E.Leave())
  .advance("16 millis")
  .advance("11 millis")
  .send(cellsCheckout, Cells.E.AbortPay())
  .world(Fake.storage.refuse())
  .send(cellsCheckout, Cells.E.PayRequested({ paymentMethodId: "visa" }))
  .advance("15 millis")
  .advance("11 millis")
  .advance("10 millis")
  .send(cellsCheckout, Cells.E.PayRequested({ paymentMethodId: "visa" }))
  .send(cellsCheckout, Cells.E.AbortPay())
  .advance("61461 millis")
  .world(Fake.network.online())
  .advance("2 millis")
  .send(cellsCheckout, Cells.E.Start({ cartId: "c2", intentId: "pi2" }))
  .advance("1 millis")
  .advance("12 millis")
  .send(cellsCheckout, Cells.E.PayRequested({ paymentMethodId: "visa" }))
  .world(Fake.storage.hold())
  .advance("5 millis")
  .show()
  .send(cellsCheckout, Cells.E.Start({ cartId: "c2", intentId: "pi2" }))
  .send(cellsCheckout, Cells.E.AbortPay())
  .world(Fake.storage.refuse())
  .hide()
  .send(cellsCheckout, Cells.E.PayRequested({ paymentMethodId: "visa" }))
  .send(cellsCheckout, Cells.E.AbortPay())
  .send(cellsCheckout, Cells.E.PayRequested({ paymentMethodId: "visa" }))
  .send(cellsCheckout, Cells.E.AbortPay())
  .advance("17 millis")
  .send(cellsCheckout, Cells.E.AbortPay())
  .world(Fake.storage.refuse())
  .send(cellsCheckout, Cells.E.Start({ cartId: "c1", intentId: "pi1" }))
  .send(cellsCheckout, Cells.E.PayRequested({ paymentMethodId: "visa" }))
  .advance("14 millis")
  .world(Fake.storage.close())
  .send(cellsCheckout, Cells.E.PayRequested({ paymentMethodId: "visa" }))
  .send(cellsCheckout, Cells.E.Done())
  .send(cellsCheckout, Cells.E.Leave())
  .world(Fake.storage.hold())
  .advance("9 millis")
  .freeze()
  .resume()
  .send(cellsCheckout, Cells.E.AbortPay())
  .send(cellsCheckout, Cells.E.PayRequested({ paymentMethodId: "visa" }))
  .send(cellsCheckout, Cells.E.PayRequested({ paymentMethodId: "visa" }))
  .show()
  .advance("14 millis")
  .world(Fake.storage.close())
  .advance("17 millis")
  .advance("3 millis")
  .advance("5 millis")
  .hide()
  .send(cellsCheckout, Cells.E.Start({ cartId: "c1", intentId: "pi1" }))
  .send(cellsCheckout, Cells.E.AbortPay())
  .world(Fake.storage.refuse())
  .send(cellsCheckout, Cells.E.AbortPay())
  .send(cellsCheckout, Cells.E.Done())
  .send(cellsCheckout, Cells.E.PayRequested({ paymentMethodId: "visa" }))
  .send(cellsCheckout, Cells.E.PayRequested({ paymentMethodId: "visa" }))
  .world(Fake.storage.hold())
  .send(cellsCheckout, Cells.E.Leave())
  .show()
  .advance("5 millis")
  .send(cellsCheckout, Cells.E.Done())
  .detach(cellsCheckout)
  .send(cellsCheckout, Cells.E.Start({ cartId: "c1", intentId: "pi1" }))
  .send(cellsCheckout, Cells.E.Start({ cartId: "c1", intentId: "pi1" }))
  .advance("2 minutes")
  .world(Fake.storage.release())
  .world(Fake.storage.release())
  .world(Fake.storage.release())
  .world(Fake.storage.release())
  .world(Fake.storage.release())
  .world(Fake.storage.release())
  .advance("2 minutes")
  .advance("2 minutes");

/**
 * What a shopper and the shop can do, for generated runs: Pay's gestures and aborting a payment;
 * the shop declines, is busy, challenges, lands then fails, or crashes.
 */
export const samples = samplesOf({
  id: "cells",
  story: Story.app(cellsSetup, { id: "cells/samples", fixtures: [ShopFakeSteadfast] }),
  names: { setup: "cellsSetup", fixtures: ["ShopFakeSteadfast"] },
  actors: { cellsCheckout },
  servers: { Shop },
  failures: [
    Shop.decline({ code: "card_declined" }),
    Shop.busy({ retryAfterMs: 1500 }),
    Shop.challenge({}),
    Shop.crash({ endpoint: "confirm" }),
  ],
  landedFailures: [Shop.landThenFail({})],
  values: {},
  controls: [],
  steps: (story) =>
    story
      .send(cellsCheckout, cart(1))
      .send(cellsCheckout, cart(2))
      .send(cellsCheckout, visa)
      .send(cellsCheckout, visa)
      .send(cellsCheckout, Cells.E.AbortPay())
      .send(cellsCheckout, Cells.E.AbortPay())
      .send(cellsCheckout, Cells.E.Leave())
      .send(cellsCheckout, Cells.E.CheckAgain())
      .send(cellsCheckout, Cells.E.Done()),
});

/**
 * Every Story of the fixture, by name.
 */
export const stories = { usual, long, seededStress };
