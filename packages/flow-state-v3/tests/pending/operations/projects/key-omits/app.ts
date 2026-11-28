import { Effect, Schema } from "effect";
import { app, definition, Flow, machine, resource } from "../../../../../src/index.ts";

// A balance read keyed by the account alone though its answer depends on the currency too, and a
// rates read whose key names both fields: `flow check` warns on the first only.

export const balance = resource({
  id: "KeyOmits/balance",
  input: { account: Schema.String, currency: Schema.String },
  key: ["account"],
  services: [],
  staleTime: "1 minute",
  gcTime: "1 minute",
  lookup: (input) => Effect.succeed({ cents: input.currency === "EUR" ? 900 : 1000 }),
});

export const rates = resource({
  id: "KeyOmits/rates",
  input: { from: Schema.String, to: Schema.String },
  key: ["from", "to"],
  services: [],
  staleTime: "1 minute",
  gcTime: "1 minute",
  lookup: () => Effect.succeed({ rate: 0.9 }),
});

const Wallet = definition({
  id: "KeyOmits/Wallet",
  states: ["READY"],
  events: {},
  internalEvents: { Read: { cents: Schema.Number }, Rated: { rate: Schema.Number }, Unread: {} },
  memory: { cents: Flow.initial(Schema.Number, 0) },
  operations: ({ E }) => ({
    balance: balance.outcomes({
      value: E.Read.from((v) => ({ cents: v.cents })),
      failure: { Defect: E.Unread, Interrupted: E.Unread },
    }),
    rates: rates.outcomes({
      value: E.Rated.from((v) => ({ rate: v.rate })),
      failure: { Defect: E.Unread, Interrupted: E.Unread },
    }),
  }),
});

const WalletMachine = machine(Wallet, ({ S, O }) => ({
  default: S.READY,
  states: {
    READY: {
      activities: [
        O.balance.subscribe(() => ({ account: "a-1", currency: "EUR" })),
        O.rates.subscribe(() => ({ from: "EUR", to: "USD" })),
      ],
      on: {
        Read: { updateMemory: ({ event }) => ({ cents: event.cents }) },
        Rated: {},
        Unread: {},
      },
    },
  },
}));

export const keyOmits = app({ id: "key-omits", machines: { wallet: WalletMachine } });
