import { Context, Effect, Layer, Schema, Stream } from "effect";
import { Outcome, resource, stream, transaction } from "flow-state";

export class Declined extends Schema.TaggedError<Declined>()("Declined", {
  code: Schema.String,
}) {}

export class NoResponse extends Schema.TaggedError<NoResponse>()("NoResponse", {
  why: Schema.String,
}) {}

export const Balance = Schema.Struct({ cents: Schema.Number });

export type DepositInput = { readonly account: string; readonly cents: number };

export class BankApi extends Context.Service<
  BankApi,
  {
    readonly balance: (account: string) => Effect.Effect<{ readonly cents: number }, NoResponse>;
    readonly deposit: (
      input: DepositInput,
    ) => Effect.Effect<{ readonly cents: number }, Declined | NoResponse>;
    readonly feed: (account: string) => Stream.Stream<{ readonly cents: number }>;
  }
>()("Bank/Api") {}

export const BankLive = Layer.succeed(BankApi, {
  balance: (account) =>
    // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: wraps browser fetch
    Effect.tryPromise({
      try: async () =>
        Schema.decodeUnknownSync(Balance)(await (await fetch(`/api/accounts/${account}`)).json()),
      catch: (error) => new NoResponse({ why: String(error) }),
    }),
  deposit: (input) =>
    Effect.gen(function* () {
      const body = JSON.stringify(input);

      // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: wraps browser fetch
      const res = yield* Effect.tryPromise({
        try: () => fetch(`/api/accounts/${input.account}/deposits`, { method: "POST", body }),
        catch: (error) => new NoResponse({ why: String(error) }),
      });

      if (res.ok) return { cents: input.cents };

      if (res.status === 422) return yield* Effect.fail(new Declined({ code: "limit" }));

      return yield* Effect.fail(new NoResponse({ why: String(res.status) }));
    }),
  feed: () => Stream.empty,
});

export const accountBalance = resource({
  id: "Bank/balance",
  input: { account: Schema.String },
  key: ["account"],
  staleTime: "1 minute",
  gcTime: "5 minutes",
  services: [BankApi],
  lookup: (input) => BankApi.use((bank) => bank.balance(input.account)),
});

export const deposit = transaction({
  id: "Bank/deposit",
  input: { account: Schema.String, cents: Schema.Number },
  key: ["account"],
  concurrency: "reject",
  services: [BankApi],
  commit: (input) =>
    BankApi.use((bank) => bank.deposit(input)).pipe(
      Effect.flatMap((done) => Outcome.success(done)),
      Effect.catchTag("Declined", (error) => Outcome.failure(error)),
      Effect.catchTag("NoResponse", (error) => Outcome.unknown(error)),
    ),
});

export const balanceFeed = stream({
  id: "Bank/balanceFeed",
  input: { account: Schema.String },
  output: Balance,
  key: ["account"],
  delivers: "latest",
  services: [BankApi],
  subscribe: ({ account }) => Stream.service(BankApi).pipe(Stream.flatMap((b) => b.feed(account))),
});
