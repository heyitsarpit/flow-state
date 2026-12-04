import { Effect, Exit, Layer, Schema, Stream } from "effect";
import { Fake } from "flow-state/testing";
import { Balance, BankApi, Declined, NoResponse } from "./api.ts";

// [!region bank-server]
export const BankServer = Fake.server("BankServer", {
  truth: Schema.Struct({
    balance: Schema.Number,
    receipts: Schema.Record(Schema.String, Schema.Number),
  }),
  initial: { balance: 0, receipts: {} },
  endpoints: {
    balance: Fake.call({
      request: { account: Schema.String },
      success: Balance,
      failure: Schema.Never,
      handle: (truth: {
        readonly balance: number;
        readonly receipts: Readonly<Record<string, number>>;
      }) => ({
        truth,
        exit: Exit.succeed({ cents: truth.balance }),
      }),
    }),
    deposit: Fake.call({
      request: { account: Schema.String, cents: Schema.Number, key: Schema.String },
      success: Balance,
      failure: Declined,
      idempotencyKey: "key", // [!code hl]
      handle: (
        truth: {
          readonly balance: number;
          readonly receipts: Readonly<Record<string, number>>;
        },
        { cents, key },
      ) => {
        if (key in truth.receipts) {
          return { truth, exit: Exit.succeed({ cents: truth.receipts[key] ?? cents }) };
        }

        if (cents > 50_000) {
          return { truth, exit: Exit.fail(new Declined({ code: "limit" })) };
        }

        return {
          truth: {
            balance: truth.balance + cents,
            receipts: { ...truth.receipts, [key]: cents },
          },
          exit: Exit.succeed({ cents }),
        };
      },
    }),
  },
  controls: {
    seed: Fake.control(
      { cents: Schema.Number },
      (
        truth: { readonly balance: number; readonly receipts: Readonly<Record<string, number>> },
        { cents },
      ) => ({
        ...truth,
        balance: cents,
      }),
    ),
  },
  lost: () => new NoResponse({ why: "lost" }),
});
// [!endregion bank-server]

// [!region bank-fake]
export const BankFake = Layer.effect(
  BankApi,
  Effect.map(BankServer, (server) => ({
    balance: (account) => server.balance({ account }),
    deposit: (input) => server.deposit(input),
    feed: () => Stream.empty,
  })),
);
// [!endregion bank-fake]
