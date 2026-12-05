// Schedules guide
import assert from "node:assert/strict";
import { act } from "react";
// [!region full]
import { Schema } from "effect";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "flow-state";
import { FlowProvider, useActorByRef, useNow, useView } from "flow-state/react";
import { Story } from "flow-state/testing";
import { accountBalance, BankFake, BankLive, bankSetup, depositActor } from "../bank/index.ts";
import { noUnhandled } from "../bank/parts/stories.ts";

// [!region polled-def]
export const BalancePoller = definition({
  id: "Guide/BalancePoller",
  states: ["WATCHING"],
  events: { SetOffline: { offline: Schema.Boolean } },
  internalEvents: {
    PollAccount: { account: Schema.String },
    BalanceLoaded: { cents: Schema.Number },
    LookupFailed: {},
  },
  memory: {
    accounts: Flow.initial(Schema.Array(Schema.String), ["main"]),
    offline: Flow.initial(Schema.Boolean, false),
    balanceCents: Flow.initial(Schema.Number, 0),
    stale: Flow.initial(Schema.Boolean, false),
  },
  schedules: { poll: { key: { account: Schema.String }, pausedBy: ["Offline"] } },
  operations: ({ E }) => ({
    balance: accountBalance.outcomes({
      success: E.BalanceLoaded.from((b) => ({ cents: b.cents })),
      failure: { NoResponse: E.LookupFailed, Defect: E.LookupFailed, Interrupted: E.LookupFailed },
    }),
  }),
});
// [!endregion polled-def]

// [!region polled-machine]
const byAccount = ({ event }: { readonly event: { readonly account: string } }) => ({
  account: event.account,
});

export const BalancePollerMachine = machine(BalancePoller, ({ S, E, O }) => ({
  default: S.WATCHING,
  states: {
    WATCHING: {
      schedules: {
        poll: {
          schedule: "30 seconds",
          keys: ({ memory }) => memory.accounts.map((account) => ({ account })),
          paused: { Offline: ({ memory }) => memory.offline }, // [!code hl]
          send: E.PollAccount.from(({ key }) => ({ account: key.account })),
        },
      },
      on: {
        SetOffline: { updateMemory: ({ event }) => ({ offline: event.offline }) },
        PollAccount: { actions: [O.balance.invalidate(byAccount), O.balance.lookup(byAccount)] },
        BalanceLoaded: {
          updateMemory: ({ event }) => ({ balanceCents: event.cents, stale: false }),
        },
        LookupFailed: { updateMemory: () => ({ stale: true }) },
      },
    },
  },
}));
// [!endregion polled-machine]

// [!region auto-reset-badge]
function AutoResetBadge() {
  const actor = useActorByRef(depositActor, {});
  const timer = useView(actor, (snap) => snap.schedules.autoReset);
  const now = useNow("100 millis"); // [!code hl]
  const leftMs = timer && "dueAt" in timer && now !== null ? Math.max(0, timer.dueAt - now) : 0;

  return <span>{leftMs > 0 ? `Resetting in ${Math.ceil(leftMs / 1000)}s` : "Ready"}</span>;
}

export const schedulesView = (
  <FlowProvider setup={bankSetup}>
    <AutoResetBadge />
  </FlowProvider>
);
// [!endregion auto-reset-badge]
// [!endregion full]

// [!region poller-view]
export const pollerSetup = runtimeSetup({
  app: app({ id: "guide/poller", machines: { poller: BalancePollerMachine } }),
  services: BankLive,
});

const pollerActor = actorRef(BalancePollerMachine, "main");

function PolledBalance() {
  const poller = useActorByRef(pollerActor, {});
  const cents = useView(poller, (snap) => snap.memory.balanceCents);
  const stale = useView(poller, (snap) => snap.memory.stale);

  return (
    <span>
      ${(cents / 100).toFixed(2)}
      {stale ? " (stale)" : ""}
    </span>
  );
}

export const polledBalance = (
  <FlowProvider setup={pollerSetup}>
    <PolledBalance />
  </FlowProvider>
);
// [!endregion poller-view]

export const polls = Story.app(pollerSetup, {
  id: "guide-schedules/polls",
  fixtures: [BankFake],
  runRules: [noUnhandled],
})
  .ensure(pollerActor)
  .advance("30 seconds")
  .checkpoint("polled")
  .send(pollerActor, BalancePoller.E.SetOffline({ offline: true }))
  .advance("30 seconds")
  .checkpoint("paused");

export const interactSchedulesView = async (container: Element) => {
  await act(async () => {
    const run = await polls.run();
    assert.equal(run.checkpoints.polled.read(pollerActor)?.memory.stale, false);
  });
  assert.ok(container.textContent.includes("Resetting") || container.textContent === "Ready");
};

export const interactPolledBalance = async (container: Element) => {
  await act(async () => {});
  assert.ok(/\$\d+\.\d\d/u.test(container.textContent));
};
