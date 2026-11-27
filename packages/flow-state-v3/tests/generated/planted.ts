import { Effect, Layer } from "effect";
import { checkout, shopSetup } from "../../fixtures/shop/app.ts";
import { Pay } from "../../fixtures/services/shop/machines/pay.ts";
import { ShopApi } from "../../fixtures/services/shop/services.ts";
import { Shop } from "../../fixtures/services/shop/server/shop.ts";
import { runRules } from "../../fixtures/rules.ts";
import { samplesOf, Story } from "../../src/host/testing/index.ts";

/**
 * A planted fault in an app's edge: a port fake that, when a confirm's answer is lost (the port's
 * NoResponse), sends it again at once under a fresh idempotency key, which no Attempt was minted
 * with.
 */
export const ResendingShopFake = Layer.effect(
  ShopApi,
  Effect.map(Shop, (shop) =>
    ShopApi.of({
      confirm: (input, { idempotencyKey }) =>
        shop
          .confirm({ ...input, key: idempotencyKey })
          .pipe(
            Effect.catchTag("NoResponse", () =>
              shop.confirm({ ...input, key: `${idempotencyKey}:again` }),
            ),
          ),
      placeOrder: (input, { idempotencyKey }) => shop.placeOrder({ ...input, key: idempotencyKey }),
      voidAuthorization: (input, { idempotencyKey }) =>
        shop.voidAuthorization({ ...input, key: idempotencyKey }),
      intent: shop.intent,
      orderFor: shop.orderFor,
    }),
  ),
);

/**
 * The pay fixture over a port fake that re-sends a lost confirm under a fresh key, as samples.
 */
export const planted = samplesOf({
  id: "pay-planted",
  story: Story.app(shopSetup, {
    id: "pay-planted/samples",
    fixtures: [ResendingShopFake],
    runRules,
  }),
  names: { setup: "shopSetup", fixtures: ["ResendingShopFake"] },
  actors: { checkout },
  servers: { Shop },
  failures: [Shop.decline({ code: "card_declined" })],
  landedFailures: [],
  values: {},
  controls: [],
  steps: (story) =>
    story
      .send(checkout, Pay.E.Start({ cartId: "c1", intentId: "pi1" }))
      .send(checkout, Pay.E.PayRequested({ paymentMethodId: "visa" }))
      .send(checkout, Pay.E.Done()),
});
