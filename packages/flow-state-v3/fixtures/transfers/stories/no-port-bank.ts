// @effect-diagnostics unstableApiUsage:off -- the transport binding under test is Effect's HttpClient
import { Effect, Exit, Layer, Predicate, Schema } from "effect";
import { HttpClient } from "effect/http";
import { Fake } from "../../../src/host/testing/index.ts";
import { BankHttp } from "../adapters/bank.ts";
import { Receipt } from "../services.ts";

// The bank as a server behind no port: it is reached only over HTTP, so its lost answer is
// Fake.Lost, and a refused or closed connection fails with Fake.Refused or Fake.Closed, which the
// transport binding maps (Stories R26).

const Truth = Schema.Struct({ receipts: Schema.Record(Schema.String, Schema.String) });

/**
 * The bank behind no port: one receipt per key; a transfer over 100 cents is answered with a
 * connection error, which a handler may never give (StoryFakeError InvalidRefusal).
 */
export const NoPortBank = Fake.server("NoPortBank", {
  truth: Truth,
  initial: { receipts: {} },
  endpoints: {
    transfer: Fake.call({
      idempotencyKey: "key",
      request: { transferId: Schema.String, cents: Schema.Number, key: Schema.String },
      success: Receipt,
      failure: Fake.Refused,
      handle: (truth: typeof Truth.Type, { cents, key }) =>
        cents > 100
          ? { truth, exit: Exit.fail(new Fake.Refused()) }
          : {
              truth: { receipts: { ...truth.receipts, [key]: `r-${key}` } },
              exit: Exit.succeed({ receipt: `r-${key}` }),
            },
    }),
  },
  controls: {},
  lost: () => new Fake.Lost(),
});

/**
 * The bank's own HTTP adapter over the no-port bank, and the tag of each transport failure's cause
 * the adapter saw, in order: one pair per Story, so no run sees another's.
 */
export const noPortBankHttp = () => {
  const causes: Array<string> = [];

  const layer = BankHttp("https://bank.example").pipe(
    Layer.provide(
      Layer.effect(
        HttpClient.HttpClient,
        Effect.map(HttpClient.HttpClient, (client) =>
          HttpClient.tapError(client, (error) =>
            Effect.sync(() => {
              // oxlint-disable-next-line lint-bomb/no-tag-literal-comparison -- HttpClientError's reason is Effect's union, a foreign shape
              const cause = error.reason._tag === "TransportError" ? error.reason.cause : undefined;

              causes.push(Predicate.hasProperty(cause, "_tag") ? String(cause._tag) : "untagged");
            }),
          ),
        ),
      ).pipe(
        Layer.provide(
          Fake.http(NoPortBank, {
            transfer: {
              method: "POST",
              path: "/transfers",
              request: ({ body, headers }) => ({ ...body, key: headers["idempotency-key"] ?? "" }),
              failure: 402,
            },
          }),
        ),
      ),
    ),
  );

  return { layer, causes };
};
