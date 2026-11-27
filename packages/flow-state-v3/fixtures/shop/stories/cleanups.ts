import { actorRef } from "../../../src/index.ts";
import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { checkout, shopSetup } from "../app.ts";
import { Pay, PayMachine } from "../../services/shop/machines/pay.ts";
import { ShopFake, ShopFakeSessionCloseFails } from "../../services/shop/server/layer.ts";
import { Shop } from "../../services/shop/server/shop.ts";

/**
 * How many checkouts the load Story leaves checking an unsure payment: a first guess, re-measured
 * on the bench.
 */
export const CHECKING = 16;

const cart = (n: number) => Pay.E.Start({ cartId: `c${n}`, intentId: `pi${n}` });

const visa = Pay.E.PayRequested({ paymentMethodId: "visa" });

const checkoutOf = (n: number) => actorRef(PayMachine, `checkout-${String(n)}`);

/**
 * A payment's answer is lost, so the checkout checks the intent's status every three seconds; the
 * shopper leaves while a check is out, and the payment SDK's abort hook throws as the check is
 * stopped. The shopper opens the checkout again, then signs out.
 */
export const statusCheckCleanupDies = Story.app(shopSetup, {
  id: "shop/status-check-cleanup-dies",
  fixtures: [ShopFake],
  runRules,
})
  .rules({ off: ["CleanupLeft"] })
  .ensure(checkout)
  .send(checkout, cart(1))
  .world(Shop.confirm.drop({ at: "response" }))
  .send(checkout, visa)
  .checkpoint("unsure")
  .world(Shop.intent.hold(), Shop.intent.cleanup("dies"))
  .advance("3 seconds")
  .checkpoint("checking")
  .dispose(checkout)
  .checkpoint("left")
  .ensure(checkout)
  .checkpoint("back")
  .disposeRuntime()
  .checkpoint("signed out");

/**
 * Many shoppers' payments are unsure at once (L1 over one app's checkouts, side by side), each
 * checkout checking its intent with the check out and an abort hook that fails: every other one
 * dies, the rest fail with the SDK's typed error. The tab closes, and the payment SDK's session
 * fails to close too.
 */
export const manyChecksCleanupsFail = Array.from({ length: CHECKING }, (_, n) => n + 1)
  .reduce(
    (story, n) =>
      story
        .ensure(checkoutOf(n))
        .send(checkoutOf(n), cart(n))
        .world(Shop.confirm.drop({ at: "response" }))
        .send(checkoutOf(n), visa),
    Story.app(shopSetup, {
      id: "shop/stress-many-checks-cleanups-fail",
      fixtures: [ShopFakeSessionCloseFails],
      runRules,
    }).rules({ off: ["CleanupLeft"] }),
  )
  .checkpoint("unsure")
  .world(
    ...Array.from({ length: CHECKING }, (_, n) => [
      Shop.intent.hold(),
      Shop.intent.cleanup(n % 2 === 0 ? "dies" : "fails"),
    ]).flat(),
  )
  .advance("3 seconds")
  .checkpoint("checking")
  .disposeRuntime()
  .checkpoint("signed out");
