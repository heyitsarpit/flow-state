import { Context, Effect, Exit, Layer, Schema } from "effect";
import { Fake } from "flow-state/testing";
import { NoResponse } from "../../bank/parts/api.ts";

// The account screen's other writes: settings, transfers and renames, each a call of its own.
// [!region account-port]
export class AccountApi extends Context.Service<
  AccountApi,
  {
    readonly saveSettings: (input: {
      readonly theme: string;
    }) => Effect.Effect<{ readonly theme: string }, NoResponse>;
    readonly transfer: (input: {
      readonly cents: number;
    }) => Effect.Effect<{ readonly cents: number }, NoResponse>;
    readonly rename: (input: {
      readonly label: string;
    }) => Effect.Effect<{ readonly label: string }, NoResponse>;
  }
>()("Cards/AccountApi") {}
// [!endregion account-port]

const jsonRequest =
  (method: string, path: string) =>
  <Input>(input: Input) =>
    // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: wraps browser fetch
    Effect.tryPromise({
      try: async () => {
        await fetch(path, { method, body: JSON.stringify(input) });

        return input;
      },
      catch: (error) => new NoResponse({ why: String(error) }),
    });

export const AccountLive = Layer.succeed(AccountApi, {
  saveSettings: jsonRequest("PUT", "/api/accounts/main/settings"),
  transfer: jsonRequest("POST", "/api/accounts/main/transfers"),
  rename: jsonRequest("PATCH", "/api/accounts/main"),
});

type Truth = {
  readonly settings: number;
  readonly transfers: number;
  readonly renames: number;
};

const Counts = Schema.Struct({
  settings: Schema.Number,
  transfers: Schema.Number,
  renames: Schema.Number,
});

// Each endpoint counts the calls that reached it, so a Story can say what the bank was charged.
export const AccountServer = Fake.server("AccountServer", {
  truth: Counts,
  initial: { settings: 0, transfers: 0, renames: 0 },
  endpoints: {
    saveSettings: Fake.call({
      request: { theme: Schema.String },
      success: Schema.Struct({ theme: Schema.String }),
      failure: Schema.Never,
      handle: (truth: Truth, { theme }) => ({
        truth: { ...truth, settings: truth.settings + 1 },
        exit: Exit.succeed({ theme }),
      }),
    }),
    transfer: Fake.call({
      request: { cents: Schema.Number },
      success: Schema.Struct({ cents: Schema.Number }),
      failure: Schema.Never,
      handle: (truth: Truth, { cents }) => ({
        truth: { ...truth, transfers: truth.transfers + 1 },
        exit: Exit.succeed({ cents }),
      }),
    }),
    rename: Fake.call({
      request: { label: Schema.String },
      success: Schema.Struct({ label: Schema.String }),
      failure: Schema.Never,
      handle: (truth: Truth, { label }) => ({
        truth: { ...truth, renames: truth.renames + 1 },
        exit: Exit.succeed({ label }),
      }),
    }),
  },
  lost: () => new NoResponse({ why: "lost" }),
});

export const AccountFake = Layer.effect(
  AccountApi,
  Effect.map(AccountServer, (server) => ({
    saveSettings: (input) => server.saveSettings(input),
    transfer: (input) => server.transfer(input),
    rename: (input) => server.rename(input),
  })),
);
