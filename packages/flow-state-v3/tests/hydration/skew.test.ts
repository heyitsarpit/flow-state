import { Duration, Effect, Formatter, Layer, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { app, runtimeSetup } from "../../src/index.ts";
import { applyHydration } from "../../src/host/internals.ts";
import { dehydrate } from "../../src/host/server.ts";
import { miniCart } from "../../fixtures/shop/app.ts";
import { MiniCartMachine } from "../../fixtures/shop/machines/mini-cart.ts";
import { CartViewApi } from "../../fixtures/shop/services.ts";

// A server clock ahead of the client's or behind it, on a real host (Hydration R7, V4): ages
// travel, so a payload is never younger on the client than it was at capture, and a clock ahead
// under-ages it by at most the transit.

const header = app({ id: "shop", machines: { miniCart: MiniCartMachine } });

// The cart service, counting the reads it answers.
const counted = () => {
  const reads = { count: 0 };

  const services = Layer.succeed(CartViewApi, {
    cart: () =>
      Effect.sync(() => {
        reads.count += 1;

        return { lines: { l1: { variantId: "v-red", quantity: 1 } } };
      }),
    quickAdd: () => Effect.void,
  });

  return { reads, setup: runtimeSetup({ app: header, services, scope: "shop" }) };
};

const Envelope = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));

// The header's payload with its capture instant moved by `skew` milliseconds, as a server clock
// that far off the client's would stamp it.
const skewed = async (skew: number) => {
  const payload = await dehydrate(
    counted().setup,
    (runtime) => {
      runtime.ensureActor(miniCart);
    },
    { within: "2 seconds" },
  );

  const decoded = Schema.decodeUnknownSync(Envelope)(Formatter.formatJson(payload));

  return { ...decoded, capturedAt: payload.capturedAt + skew };
};

// The client's reads of the cart once it opened on a payload and showed the header.
const clientReads = async (skew: number) => {
  const { reads, setup } = counted();
  const runtime = setup.construct();

  // @ts-expect-error Hydration R6: a payload edited by hand is no Hydration; the gate checks it untyped
  applyHydration(runtime, await skewed(skew));
  await Effect.runPromise(runtime.ready());
  runtime.ensureActor(miniCart);
  await Effect.runPromise(Effect.sleep(Duration.millis(1)));
  await Effect.runPromise(runtime.dispose());

  return reads.count;
};

describe("ages, not instants, across skewed clocks (Hydration R7)", () => {
  it("Hydration R7: a server clock a minute ahead leaves the cart fresh: the client reads nothing", async () => {
    expect(await clientReads(60_000)).toBe(0);
  });

  it("Hydration R7: a server clock twenty seconds behind ages the cart past its ten seconds: the client reads it", async () => {
    expect(await clientReads(-20_000)).toBe(1);
  });
});
