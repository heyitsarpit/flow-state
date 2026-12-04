// Reads guide
// [!region full]
import assert from "node:assert/strict";
import { act } from "react";
import { Context, Effect, Layer, Option, Schema } from "effect";
import {
  actorRef,
  app,
  definition,
  Flow,
  machine,
  Outcome,
  ReadRow,
  resource,
  runtimeSetup,
  transaction,
} from "flow-state";
import { FlowProvider, useActorByRef, useView } from "flow-state/react";

// [!region balance-resource]
export class NoResponse extends Schema.TaggedError<NoResponse>()("NoResponse", {
  why: Schema.String,
}) {}

export class BankApi extends Context.Service<
  BankApi,
  {
    readonly balance: (account: string) => Effect.Effect<{ readonly cents: number }, NoResponse>;
    readonly deposit: (input: {
      readonly account: string;
      readonly cents: number;
    }) => Effect.Effect<{ readonly cents: number }, NoResponse>;
  }
>()("Guide/ReadsBankApi") {}

export const accountBalance = resource({
  id: "Guide/balance",
  input: { account: Schema.String },
  key: ["account"], // [!code hl]
  staleTime: "1 minute",
  gcTime: "5 minutes",
  services: [BankApi],
  lookup: ({ account }) => BankApi.use((bank) => bank.balance(account)),
});
// [!endregion balance-resource]

// [!region reads-live]
const Balance = Schema.Struct({ cents: Schema.Number });

export const BankLive = Layer.succeed(BankApi, {
  balance: (account) =>
    // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: wraps fetch
    Effect.tryPromise({
      try: async () =>
        Schema.decodeUnknownSync(Balance)(await (await fetch(`/api/accounts/${account}`)).json()),
      catch: (error) => new NoResponse({ why: String(error) }),
    }),
  deposit: ({ cents }) => Effect.succeed({ cents }),
});
// [!endregion reads-live]

export const readsDeposit = transaction({
  id: "Guide/readsDeposit",
  input: { account: Schema.String, cents: Schema.Number },
  key: ["account"],
  concurrency: "reject",
  services: [BankApi],
  commit: (input) =>
    BankApi.use((bank) => bank.deposit(input)).pipe(
      Effect.flatMap(Outcome.success),
      Effect.catchTag("NoResponse", Outcome.unknown),
    ),
});

// [!region deposit-def]
export const Deposit = definition({
  id: "Guide/ReadsDeposit",
  states: ["OPEN", "DONE", "CHECKING"],
  events: {
    Switch: { account: Schema.String },
    Refresh: {},
    Send: { cents: Schema.Number },
    Dismiss: {},
  },
  internalEvents: {
    BalanceLoaded: { cents: Schema.Number },
    Offline: {},
    Done: {},
    Unsure: Flow.uncertain({}),
  },
  memory: {
    account: Flow.initial(Schema.String, "main"),
    balanceCents: Flow.initial(Schema.Number, 0),
  },
  operations: ({ E }) => ({
    balance: accountBalance.outcomes({
      value: E.BalanceLoaded.from((balance) => ({ cents: balance.cents })), // [!code hl]
      failure: { NoResponse: E.Offline, Defect: E.Offline, Interrupted: E.Offline },
    }),
    deposit: readsDeposit.outcomes({ success: E.Done, failure: {}, unknown: E.Unsure }),
  }),
});
// [!endregion deposit-def]

// [!region deposit-machine]
export const DepositMachine = machine(Deposit, ({ S, O }) => ({
  default: S.OPEN,
  on: {
    BalanceLoaded: { updateMemory: ({ event }) => ({ balanceCents: event.cents }) },
    Offline: {},
    Done: S.DONE,
    Unsure: S.CHECKING,
  },
  states: {
    OPEN: {
      activities: [
        O.balance.subscribe(({ memory }) => ({ account: memory.account }), {
          placeholder: ({ previous }) => previous?.data, // [!code hl]
        }),
      ],
      on: {
        Switch: { updateMemory: ({ event }) => ({ account: event.account }) },
        Refresh: { actions: [O.balance.refetch] },
        // [!region optimistic]
        Send: {
          actions: [
            O.deposit.commit(
              ({ memory, event }) => ({ account: memory.account, cents: event.cents }),
              {
                optimistic: ({ memory, event }) => [
                  accountBalance.update({ account: memory.account }, (current) => ({
                    cents: current.cents + event.cents, // → 5500 immediately // [!code hl]
                  })),
                ],
              },
            ),
          ],
        },
        // [!endregion optimistic]
      },
    },
    // [!region invalidate-clear]
    DONE: {
      on: {
        Dismiss: {
          target: S.OPEN,
          actions: [O.balance.invalidate(({ memory }) => ({ account: memory.account }))],
        }, // [!code hl]
      },
    },
    // [!endregion invalidate-clear]
    CHECKING: {
      on: {
        Dismiss: {
          target: S.OPEN,
          actions: [O.balance.clear(({ memory }) => ({ account: memory.account }))],
        },
      },
    },
  },
}));
// [!endregion deposit-machine]

export const depositActor = actorRef(DepositMachine, "main");
export const readsApp = app({ id: "guide/reads", machines: { deposit: DepositMachine } });

const fakeReadsLayer = Layer.succeed(BankApi, {
  balance: () => Effect.succeed({ cents: 5_000 }),
  deposit: ({ cents }) => Effect.succeed({ cents }),
});

export const bankSetup = runtimeSetup({ app: readsApp, services: fakeReadsLayer });

// [!region balance-header]
function BalanceHeader() {
  const actor = useActorByRef(depositActor, {});
  const cents = useView(actor, (snapshot) => snapshot.memory.balanceCents); // [!code hl]

  return <span>Balance: ${cents / 100}</span>;
}
// [!endregion balance-header]

// [!region balance-badge]
function AccountBalanceBadge({ account }: { readonly account: string }) {
  const actor = useActorByRef(depositActor, {});
  const row = useView(actor, (snap) => Deposit.O.balance.get(snap.operations, { account })); // [!code hl]

  return Option.match(row, {
    onNone: () => <span>Not loaded</span>,
    onSome: (entry) =>
      ReadRow.$match(entry, {
        Pending: () => <span>Loading...</span>,
        Ready: ({ data, predicted }) => (
          <span>
            ${(data?.cents ?? 0) / 100}
            {predicted ? "*" : ""}
          </span>
        ),
        Refreshing: ({ data }) => <span>${(data?.cents ?? 0) / 100} (refreshing)</span>,
        Failure: () => <span>Offline</span>,
        Defect: () => <span>Error</span>,
        Interrupted: () => <span>Interrupted</span>,
      }),
  });
}
// [!endregion balance-badge]

export const readsView = (
  <FlowProvider setup={bankSetup}>
    <BalanceHeader />
    <AccountBalanceBadge account="main" />
  </FlowProvider>
);

export const interactReadsView = async (container: Element) => {
  await act(async () => {
    assert.ok(container.textContent.includes("Balance:"));
  });
};
// [!endregion full]
