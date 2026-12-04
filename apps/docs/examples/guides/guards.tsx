// Guards guide
// [!region full]
import assert from "node:assert/strict";
import { act } from "react";
import { Option, Schema } from "effect";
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
import { Story } from "flow-state/testing";
import { BankLive, deposit } from "../bank/parts/api.ts";
import { BankFake, BankServer } from "../bank/parts/fake.ts";
import { noUnhandled } from "../bank/parts/stories.ts";
import { VerifyCode } from "../bank/parts/fragments.ts";

const MAIN_ACCOUNT = { account: "main" } as const;
const byMain = () => MAIN_ACCOUNT;

// [!region guards-intro]
export const IntroDeposit = definition({
  id: "Guide/GuardsIntroDeposit",
  states: ["OPEN", "DONE"],
  events: { Send: { cents: Schema.Number }, Reset: {} },
  memory: { lastCents: Flow.initial(Schema.Number, 0) },
});

export const IntroDepositMachine = machine(IntroDeposit, ({ S }) => ({
  default: S.OPEN,
  on: { Reset: S.OPEN },
  states: {
    OPEN: {
      on: {
        Send: {
          guard: [({ event }) => event.cents > 0 || deny("NonPositive")], // [!code hl]
          target: S.DONE,
          updateMemory: ({ event }) => ({ lastCents: event.cents }),
        },
      },
    },
    DONE: {},
  },
}));
// [!endregion guards-intro]

// [!region verified-def]
export const Deposit = definition({
  id: "Guide/GuardsVerifiedDeposit",
  states: ["OPEN", { VERIFYING: VerifyCode }, "DONE", "REFUSED", "CHECKING"],
  events: { Send: { cents: Schema.Number }, Dismiss: {}, Retry: {}, Reset: {} },
  internalEvents: {
    Done: {},
    Refused: { code: Schema.String },
    NotSent: { why: Schema.String },
    Unsure: Flow.uncertain({}),
  },
  memory: {
    frozen: Flow.initial(Schema.Boolean, false),
    lastCents: Flow.initial(Schema.Number, 0),
  },
  operations: ({ E }) => ({
    deposit: deposit.outcomes({
      success: E.Done,
      failure: { Declined: E.Refused.from((error) => ({ code: error.code })) },
      notSent: E.NotSent.from((reason) => ({ why: reason._tag })),
      unknown: E.Unsure,
    }),
  }),
});
// [!endregion verified-def]

// [!region verified-machine]
const isPositive = ({ event }: { readonly event: { readonly cents: number } }) =>
  event.cents > 0 || deny("NonPositiveAmount");

const underLimit = ({ event }: { readonly event: { readonly cents: number } }) =>
  event.cents <= 50_000 || deny("NeedsVerification");

const notFrozen = ({ memory }: { readonly memory: { readonly frozen: boolean } }) =>
  !memory.frozen || deny("AccountFrozen");

export const DepositMachine = machine(Deposit, ({ S, O }) => ({
  default: S.OPEN,
  on: {
    Done: S.DONE,
    Refused: S.REFUSED,
    NotSent: [
      { guard: [({ event }) => event.why === "Rejected" || deny("OtherReason")] },
      { target: S.REFUSED },
    ],
    Unsure: S.CHECKING,
    Reset: { target: S.OPEN, actions: [O.deposit.cancel(byMain)] },
  },
  states: {
    OPEN: {
      on: {
        Send: [
          {
            guard: [isPositive, underLimit, notFrozen, O.deposit.idle(byMain)], // [!code hl]
            updateMemory: ({ event }) => ({ lastCents: event.cents }),
            actions: [O.deposit.commit(({ event }) => ({ ...MAIN_ACCOUNT, cents: event.cents }))],
          },
          { guard: [isPositive, notFrozen], target: S.VERIFYING },
        ],
      },
    },
    VERIFYING: { exits: { Verified: S.DONE, Cancelled: S.OPEN, Locked: S.OPEN } },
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
// [!endregion verified-machine]

// [!region deposit-actor]
export const depositActor = actorRef(DepositMachine, "main");
// [!endregion deposit-actor]

export const bankApp = app({
  id: "guide/guards",
  machines: { intro: IntroDepositMachine, deposit: DepositMachine },
});

export const bankSetup = runtimeSetup({ app: bankApp, services: BankLive });

// [!region deposit-button]
function DepositButton({ cents }: { readonly cents: number }) {
  const actor = useActorByRef(depositActor, {});
  const outcome = useView(actor, (snap) => check(snap, Deposit.E.Send({ cents }))); // [!code hl]
  const blocked = !GuardOutcome.$is("Allowed")(outcome); // [!code hl]
  const reason = GuardOutcome.$is("Denied")(outcome) ? outcome.reasons[0]?.code : undefined;

  return (
    <button disabled={blocked} title={reason} onClick={() => actor.send(Deposit.E.Send({ cents }))}>
      Deposit ${cents / 100}
    </button>
  );
}
// [!endregion deposit-button]

export const refusedStory = Story.app(bankSetup, {
  id: "guide-guards/refused",
  fixtures: [BankFake],
  runRules: [noUnhandled],
})
  .ensure(depositActor)
  .send(depositActor, Deposit.E.Send({ cents: 500 }))
  .checkpoint("sent")
  .send(depositActor, Deposit.E.Reset())
  .checkpoint("reset");

export const guardsView = (
  <FlowProvider setup={bankSetup}>
    <DepositButton cents={500} />
  </FlowProvider>
);

export const interactGuardsView = async (container: Element) => {
  const button = container.querySelector("button");
  assert.ok(button instanceof HTMLButtonElement);
  assert.equal(button.disabled, false);
  const run = await refusedStory.run();
  assert.equal(run.checkpoints.sent.read(BankServer).balance, 500);
  await act(async () => {
    const snap = Option.getOrThrow(Option.some(run.checkpoints.reset.read(depositActor)));
    assert.equal(snap?.state, "OPEN");
  });
};
// [!endregion full]
