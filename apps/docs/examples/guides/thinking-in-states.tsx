// Thinking in states guide
// [!region full]
import assert from "node:assert/strict";
import { Effect, Layer, Schema, Stream } from "effect";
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
import { BankApi, Declined, deposit, NoResponse } from "../bank/parts/api.ts";
import { rowStatus } from "../bank/parts/views.tsx";

const MAIN_ACCOUNT = { account: "main" } as const;
const byMain = () => MAIN_ACCOUNT;

// [!region step1-model]
export const SimpleDeposit = definition({
  id: "Guide/ThinkingSimple",
  states: [{ OPEN: ["EDITING", "REVIEW"] }, "DONE"], // [!code hl]
  events: { Review: { cents: Schema.Number }, Send: {}, Reset: {} },
  memory: { cents: Flow.initial(Schema.Number, 0) },
});

export const SimpleDepositMachine = machine(SimpleDeposit, ({ S }) => ({
  default: S.OPEN,
  on: { Reset: S.OPEN.EDITING },
  states: {
    OPEN: {
      default: S.OPEN.EDITING,
      states: {
        EDITING: {
          on: {
            Review: {
              target: S.OPEN.REVIEW,
              updateMemory: ({ event }) => ({ cents: event.cents }),
            },
          },
        },
        REVIEW: { on: { Send: S.DONE } },
      },
    },
    DONE: {},
  },
}));
// [!endregion step1-model]

// [!region deposit-def]
export const Deposit = definition({
  id: "Guide/ThinkingDeposit",
  states: ["OPEN", "DONE", "REFUSED", "CHECKING"], // [!code hl]
  events: {
    Edit: { value: Schema.String },
    Send: { cents: Schema.Number },
    Retry: {},
    Dismiss: {},
  },
  internalEvents: {
    Done: {},
    Refused: { code: Schema.String },
    NotSent: { why: Schema.String },
    Unsure: Flow.uncertain({}), // [!code hl]
  },
  memory: { draft: Flow.initial(Schema.String, ""), refusalCode: Flow.initial(Schema.String, "") },
  operations: ({ E }) => ({
    deposit: deposit.outcomes({
      success: E.Done,
      failure: { Declined: E.Refused.from((error) => ({ code: error.code })) },
      notSent: E.NotSent.from((reason) => ({ why: reason._tag })),
      unknown: E.Unsure,
    }),
  }),
});
// [!endregion deposit-def]

export const DepositMachine = machine(Deposit, ({ S, O }) => ({
  default: S.OPEN,
  on: {
    Done: S.DONE,
    Refused: { target: S.REFUSED, updateMemory: ({ event }) => ({ refusalCode: event.code }) },
    NotSent: [
      { guard: [({ event }) => event.why === "Rejected" || deny("OtherReason")] },
      { target: S.REFUSED, updateMemory: ({ event }) => ({ refusalCode: event.why }) },
    ],
    Unsure: S.CHECKING,
  },
  states: {
    OPEN: {
      on: {
        Edit: { updateMemory: ({ event }) => ({ draft: event.value }) },
        Send: {
          guard: [({ event }) => event.cents > 0 || deny("NonPositive"), O.deposit.idle(byMain)],
          actions: [O.deposit.commit(({ event }) => ({ ...MAIN_ACCOUNT, cents: event.cents }))],
        },
      },
    },
    DONE: { on: { Dismiss: S.OPEN } },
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

// [!region after-form]
function DepositForm() {
  const actor = useActorByRef(depositActor, {});
  const state = useView(actor, (s) => s.state);
  const draft = useView(actor, (s) => s.memory.draft);
  const code = useView(actor, (s) => s.memory.refusalCode);

  const status = useView(actor, (s) =>
    rowStatus(Deposit.O.deposit.get(s.operations, MAIN_ACCOUNT)),
  ); // [!code hl]

  const blocked = useView(
    actor,
    (s) => !GuardOutcome.$is("Allowed")(check(s, Deposit.E.Send({ cents: 500 }))),
  );

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        actor.send(Deposit.E.Send({ cents: 500 }));
      }}
    >
      <input
        value={draft}
        onChange={(e) => actor.send(Deposit.E.Edit({ value: e.target.value }))}
      />
      {state === "REFUSED" && <p>Declined: {code}</p>}
      {state === "CHECKING" && <p>Checking balance...</p>}
      <button disabled={blocked}>{status === "Pending" ? "Depositing..." : "Deposit"}</button>
    </form>
  );
}
// [!endregion after-form]

export const depositActor = actorRef(DepositMachine, "main");

const mockApi = Layer.succeed(BankApi, {
  balance: () => Effect.succeed({ cents: 500 }),
  deposit: ({ cents }) => Effect.succeed({ cents }),
  feed: () => Stream.empty,
});

export const bankSetup = runtimeSetup({
  app: app({
    id: "guide/thinking",
    machines: { deposit: DepositMachine, simple: SimpleDepositMachine },
  }),
  services: mockApi,
});

export const runDeposit = Effect.gen(function* () {
  const runtime = bankSetup.construct();
  yield* runtime.ready();
  const actor = runtime.ensureActor(depositActor);
  actor.send(Deposit.E.Edit({ value: "500" }));
  actor.send(Deposit.E.Send({ cents: 500 }));
  assert.ok(Declined.identifier.length > 0 && NoResponse.identifier.length > 0);
  yield* runtime.dispose();
});

export const formView = (
  <FlowProvider setup={bankSetup}>
    <DepositForm />
  </FlowProvider>
);

export const interactFormView = async (container: Element) => {
  const button = container.querySelector("button");
  assert.ok(button instanceof HTMLButtonElement);
  assert.equal(button.textContent, "Deposit");
  await act(async () => {
    button.click();
  });
};
// [!endregion full]
