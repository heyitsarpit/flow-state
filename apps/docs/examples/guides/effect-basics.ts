// Effect basics guide
import assert from "node:assert/strict";
// [!region full]
import { Effect, Layer, Schema, Stream } from "effect";
import { runtimeSetup } from "flow-state";
import { Balance, BankApi, bankApp, depositActor } from "../bank/index.ts";

// [!region decode-balance]
export const decodeBalance = Effect.sync(() => Schema.decodeUnknownSync(Balance)({ cents: 500 }));
// [!endregion decode-balance]

// [!region swap-layer]
const testApi = Layer.succeed(BankApi, {
  balance: () => Effect.succeed({ cents: 500 }),
  deposit: ({ cents }) => Effect.succeed({ cents }),
  feed: () => Stream.empty,
});

export const testSetup = runtimeSetup({ app: bankApp, services: testApi }); // [!code hl]
// [!endregion swap-layer]
// [!endregion full]

export const proveSwap = Effect.gen(function* () {
  const runtime = testSetup.construct();
  yield* runtime.ready();
  runtime.ensureActor(depositActor);
  assert.equal((yield* decodeBalance).cents, 500);
  yield* runtime.dispose();
});
