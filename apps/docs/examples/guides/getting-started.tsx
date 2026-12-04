// Getting started guide
// [!region full]
import assert from "node:assert/strict";
import { Option, Schema } from "effect";
import { act } from "react";
import {
  actorRef,
  app,
  check,
  definition,
  deny,
  Flow,
  GuardOutcome,
  machine,
  runtimeSetup,
} from "flow-state";
import { FlowProvider, useActorByRef, useView } from "flow-state/react";
import { defineConfig, Story } from "flow-state/testing";
import { BankLive, Declined, deposit, NoResponse } from "../bank/parts/api.ts";
import { BankFake, BankServer } from "../bank/parts/fake.ts";
import { lostDeposit, noUnhandled } from "../bank/parts/stories.ts";
import { rowStatus } from "../bank/parts/views.tsx";

const MAIN_ACCOUNT = { account: "main" } as const;
const byMain = () => MAIN_ACCOUNT;

// [!region step1-machine]
export const QuickDeposit = definition({
  id: "Guide/QuickDeposit",
  states: ["EDITING", "DONE"],
  events: { Send: { cents: Schema.Number }, Reset: {} },
  memory: {},
});

export const QuickDepositMachine = machine(QuickDeposit, ({ S }) => ({
  default: S.EDITING,
  on: { Reset: S.EDITING },
  states: { EDITING: { on: { Send: S.DONE } }, DONE: {} }, // [!code hl]
}));
// [!endregion step1-machine]

// [!region step1-setup]
export const quickActor = actorRef(QuickDepositMachine, "main");

export const quickSetup = runtimeSetup({
  app: app({ id: "guide/quick", machines: { deposit: QuickDepositMachine } }),
});
// [!endregion step1-setup]

// [!region step1-button]
function QuickDepositButton() {
  const actor = useActorByRef(quickActor, {});
  const state = useView(actor, (snapshot) => snapshot.state); // [!code hl]

  return (
    <button onClick={() => actor.send(QuickDeposit.E.Send({ cents: 500 }))}>
      {state === "DONE" ? "Deposited $5" : "Deposit $5"}
    </button>
  );
}

export const quickPage = (
  <FlowProvider setup={quickSetup}>
    <QuickDepositButton />
  </FlowProvider>
);
// [!endregion step1-button]

export const interactQuickPage = async (container: Element) => {
  const button = container.querySelector("button");
  assert.ok(button instanceof HTMLButtonElement);
  assert.equal(button.textContent, "Deposit $5");
  await act(async () => {
    button.click();
  });
  assert.equal(button.textContent, "Deposited $5");
};

// [!region step2-def]
export const Deposit = definition({
  id: "Guide/GettingStartedDeposit",
  states: ["OPEN", "DONE", "REFUSED", "CHECKING"],
  events: { Send: { cents: Schema.Number }, Retry: {}, Dismiss: {}, Reset: {} },
  internalEvents: {
    Done: {},
    Refused: { code: Schema.String },
    NotSent: { why: Schema.String },
    Unsure: Flow.uncertain({}),
  },
  operations: ({ E }) => ({
    deposit: deposit.outcomes({
      success: E.Done,
      failure: { Declined: E.Refused.from((error) => ({ code: error.code })) },
      notSent: E.NotSent.from((reason) => ({ why: reason._tag })), // [!code hl]
      unknown: E.Unsure,
    }),
  }),
});
// [!endregion step2-def]

// [!region step2-machine]
export const DepositMachine = machine(Deposit, ({ S, O }) => ({
  default: S.OPEN,
  on: {
    Done: S.DONE,
    Refused: S.REFUSED,
    NotSent: [
      { guard: [({ event }) => event.why === "Rejected" || deny("OtherReason")] },
      { target: S.REFUSED },
    ],
    Unsure: S.CHECKING, // [!code hl]
    Reset: { target: S.OPEN, actions: [O.deposit.cancel(byMain)] },
  },
  states: {
    OPEN: {
      on: {
        Send: {
          guard: [O.deposit.idle(byMain)],
          actions: [O.deposit.commit(({ event }) => ({ ...MAIN_ACCOUNT, cents: event.cents }))],
        },
      },
    },
    DONE: {},
    REFUSED: { on: { Dismiss: S.OPEN } },
    CHECKING: {
      on: {
        Retry: {
          guard: [O.deposit.retryable(byMain, { times: 2 })],
          target: S.OPEN,
          actions: [O.deposit.retry(byMain)],
        },
        Dismiss: { target: S.OPEN, actions: [O.deposit.cancel(byMain)] },
      },
    },
  },
}));
// [!endregion step2-machine]

// [!region step2-runtime]
export const depositActor = actorRef(DepositMachine, "main");
export const bankApp = app({ id: "guide/bank", machines: { deposit: DepositMachine } });
export const bankSetup = runtimeSetup({ app: bankApp, services: BankLive });
// [!endregion step2-runtime]

// [!region step3-run]
const runLostDeposit = async () => {
  const run = await lostDeposit.run();
  assert.equal(run.checkpoints.checking.read(BankServer).balance, 500);

  return Option.isSome(Option.some(run));
};
// [!endregion step3-run]

// [!region flow-config]
export const gettingStartedConfig = defineConfig({
  apps: [{ app: bankApp, stories: ["src/**/*.stories.ts"] }], // [!code hl]
});
// [!endregion flow-config]

// [!region deposit-button]
function DepositButton() {
  const actor = useActorByRef(depositActor, {});
  const state = useView(actor, (s) => s.state);

  const status = useView(actor, (s) =>
    rowStatus(Deposit.O.deposit.get(s.operations, MAIN_ACCOUNT)),
  );

  const blocked = useView(
    actor,
    (s) => !GuardOutcome.$is("Allowed")(check(s, Deposit.E.Send({ cents: 500 }))),
  );

  if (state === "CHECKING") {
    return <button onClick={() => actor.send(Deposit.E.Dismiss())}>Check account balance</button>;
  }

  return (
    <button disabled={blocked} onClick={() => actor.send(Deposit.E.Send({ cents: 500 }))}>
      {status === "Pending" ? "Depositing..." : "Deposit $5"}
    </button>
  );
}
// [!endregion deposit-button]

export const droppedStory = Story.app(bankSetup, {
  id: "guide-gs/dropped",
  fixtures: [BankFake],
  runRules: [noUnhandled],
})
  .ensure(depositActor)
  .world(BankServer.deposit.drop({ at: "response" }))
  .send(depositActor, Deposit.E.Send({ cents: 500 }))
  .checkpoint("checking")
  .send(depositActor, Deposit.E.Retry())
  .checkpoint("done");

export const page = (
  <FlowProvider setup={bankSetup}>
    <DepositButton />
  </FlowProvider>
);

export const interactPage = async (container: Element) => {
  const button = container.querySelector("button");
  assert.ok(button instanceof HTMLButtonElement);
  assert.equal(button.textContent, "Deposit $5");
  assert.ok(Declined.identifier.length > 0 && NoResponse.identifier.length > 0);
  await runLostDeposit();
};
// [!endregion full]
