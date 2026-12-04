import { Effect, Exit, Layer, Schema, Stream } from "effect";
import { Fake } from "flow-state/testing";
import { Balance, BankApi, Declined, NoResponse } from "./api.ts";

export const BankServer = Fake.server("BankServer", {
  truth: Schema.Struct({ balance: Schema.Number }),
  initial: { balance: 0 },
  endpoints: {
    balance: Fake.call({
      request: { account: Schema.String },
      success: Balance,
      failure: Schema.Never,
      handle: (truth: { readonly balance: number }) => ({
        truth,
        exit: Exit.succeed({ cents: truth.balance }),
      }),
    }),
    deposit: Fake.call({
      request: { account: Schema.String, cents: Schema.Number },
      success: Balance,
      failure: Declined,
      handle: (truth: { readonly balance: number }, { cents }) =>
        cents > 50_000
          ? { truth, exit: Exit.fail(new Declined({ code: "limit" })) }
          : { truth: { balance: truth.balance + cents }, exit: Exit.succeed({ cents }) },
    }),
  },
  lost: () => new NoResponse({ why: "lost" }),
});

export const BankFake = Layer.effect(
  BankApi,
  Effect.map(BankServer, (server) => ({
    balance: (account) => server.balance({ account }),
    deposit: (input) => server.deposit(input),
    feed: () => Stream.empty,
  })),
);
