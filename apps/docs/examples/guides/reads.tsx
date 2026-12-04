// Reads guide
// [!region full]
import { Effect, Layer, Option, Schema, Stream } from "effect";
import { actorRef, app, definition, Flow, machine, ReadRow, runtimeSetup } from "flow-state";
import { FlowProvider, useActorByRef, useView } from "flow-state/react";
import { accountBalance, BankApi, deposit } from "../bank/index.ts";
import { alreadySending, whyUnsure } from "../bank/parts/deposit.ts";

// [!region deposit-def]
export const ReadsDeposit = definition({
  id: "Guide/ReadsDeposit",
  states: ["OPEN", "DONE", "REFUSED", "CHECKING"],
  events: {
    Switch: { account: Schema.String },
    Refresh: {},
    Send: { cents: Schema.Number },
    Dismiss: {},
  },
  internalEvents: {
    BalanceLoaded: {},
    Offline: { why: Schema.String },
    Done: {},
    Refused: { code: Schema.String },
    NotSent: { why: Schema.String },
    Unsure: Flow.uncertain({ why: Schema.String }),
  },
  memory: {
    account: Flow.initial(Schema.String, "main"),
    offlineWhy: Flow.initial(Schema.String, ""),
    refusalCode: Flow.initial(Schema.String, ""),
  },
  operations: ({ E }) => ({
    balance: accountBalance.outcomes({
      value: E.BalanceLoaded, // [!code hl]
      failure: {
        NoResponse: E.Offline.from((error) => ({ why: error.why })),
        Defect: E.Offline.from(() => ({ why: "Defect" })),
        Interrupted: E.Offline.from(() => ({ why: "Interrupted" })),
      },
    }),
    deposit: deposit.outcomes({
      success: E.Done,
      failure: { Declined: E.Refused.from((error) => ({ code: error.code })) },
      notSent: E.NotSent.from((reason) => ({ why: reason._tag })),
      unknown: E.Unsure.from(whyUnsure),
    }),
  }),
});
// [!endregion deposit-def]

// [!region deposit-machine]
const byAccount = ({ memory }: { readonly memory: { readonly account: string } }) => ({
  account: memory.account,
});

export const ReadsDepositMachine = machine(ReadsDeposit, ({ S, O }) => ({
  default: S.OPEN,
  on: {
    BalanceLoaded: {},
    Offline: { updateMemory: ({ event }) => ({ offlineWhy: event.why }) },
    Done: S.DONE,
    Refused: { target: S.REFUSED, updateMemory: ({ event }) => ({ refusalCode: event.code }) },
    NotSent: [{ guard: [alreadySending] }, { target: S.REFUSED }],
    Unsure: { target: S.CHECKING, updateMemory: ({ event }) => ({ offlineWhy: event.why }) },
  },
  states: {
    OPEN: {
      activities: [
        O.balance.subscribe(byAccount, {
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
        Dismiss: { target: S.OPEN, actions: [O.balance.invalidate(byAccount)] }, // [!code hl]
      },
    },
    REFUSED: { on: { Dismiss: S.OPEN } },
    CHECKING: {
      on: {
        Dismiss: {
          target: S.OPEN,
          actions: [O.deposit.cancel(byAccount), O.balance.clear(byAccount)], // [!code hl]
        },
      },
    },
    // [!endregion invalidate-clear]
  },
}));
// [!endregion deposit-machine]

const DemoBank = Layer.succeed(BankApi, {
  balance: () => Effect.succeed({ cents: 5_000 }),
  deposit: ({ cents }) => Effect.succeed({ cents }),
  feed: () => Stream.empty,
});

export const readsSetup = runtimeSetup({
  app: app({ id: "guide/reads", machines: { reads: ReadsDepositMachine } }),
  services: DemoBank,
});

// [!region balance-badge]
const readsActor = actorRef(ReadsDepositMachine, "main");

function BalanceBadge({ account }: { readonly account: string }) {
  const reads = useActorByRef(readsActor, {});
  const row = useView(reads, (snap) => ReadsDeposit.O.balance.get(snap.operations, { account })); // [!code hl]
  const why = useView(reads, (snap) => snap.memory.offlineWhy);
  const offline = () => <span>Offline: {why}</span>;

  return Option.match(row, {
    onNone: () => <span>Loading...</span>,
    onSome: (entry) =>
      ReadRow.$match(entry, {
        Pending: () => <span>Loading...</span>,
        Ready: ({ data }) => <span>${(data?.cents ?? 0) / 100}</span>,
        Refreshing: ({ data }) => <span>${(data?.cents ?? 0) / 100} (refreshing)</span>,
        Failure: offline,
        Defect: offline,
        Interrupted: offline,
      }),
  });
}
// [!endregion balance-badge]

// [!region reads-view]
function ReadsScreen() {
  const reads = useActorByRef(readsActor, {});
  const account = useView(reads, (snap) => snap.memory.account);

  const refusal = useView(reads, (snap) =>
    snap.state === "REFUSED" ? snap.memory.refusalCode : "",
  );

  const other = account === "main" ? "savings" : "main";

  return (
    <div>
      <BalanceBadge account={account} />
      <BalanceBadge account={account} />
      <button onClick={() => reads.send(ReadsDeposit.E.Switch({ account: other }))}>
        Show {other}
      </button>
      {refusal === "" ? null : <p>The bank refused it: {refusal}</p>}
    </div>
  );
}

export const readsView = (
  <FlowProvider setup={readsSetup}>
    <ReadsScreen />
  </FlowProvider>
);
// [!endregion reads-view]
// [!endregion full]

import { act } from "react";
import { ProofFailed } from "./parts/proof.ts";

export const interactReadsView = async (container: Element) => {
  await act(async () => {});

  if (!/Loading\.\.\.|\$50/u.test(container.textContent)) {
    throw new ProofFailed({ message: `Expected a balance, got "${container.textContent}"` });
  }
};
