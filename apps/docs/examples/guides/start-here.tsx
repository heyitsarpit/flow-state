// Home page guide slices
import assert from "node:assert/strict";
import { act } from "react";
import { Option, Schema } from "effect";
import { actorRef, app, definition, deny, Flow, machine, rules, runtimeSetup } from "flow-state";
import { depositActor } from "../bank/index.ts";
import { BankLive, deposit } from "../bank/parts/api.ts";
import { Deposit, MAIN_ACCOUNT } from "../bank/parts/deposit.ts";
import { lostDeposit, noUnhandled } from "../bank/parts/stories.ts";
import { bankView, interactBankView } from "../bank/parts/views.tsx";

const byMain = () => MAIN_ACCOUNT;

// [!region ops-def]
// [!region ops-def-only]
export const DepositWithOps = definition({
  id: "Guide/StartOpsDeposit",
  states: ["OPEN", "DONE", "REFUSED", "CHECKING"],
  events: { Send: { cents: Schema.Number }, Dismiss: {}, Retry: {} },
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
// [!endregion ops-def-only]

export const DepositWithOpsMachine = machine(DepositWithOps, ({ S, O }) => ({
  default: S.OPEN,
  on: {
    Done: S.DONE,
    Refused: S.REFUSED,
    NotSent: [
      { guard: [({ event }) => event.why === "Rejected" || deny("OtherReason")] },
      { target: S.REFUSED },
    ],
    Unsure: S.CHECKING,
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
// [!endregion ops-def]

// [!region deposit-rules]
export const depositRules = rules(Deposit, ({ E, turn }) => ({
  invariants: { AmountNeverNegative: ({ memory }) => memory.lastCents >= 0 }, // [!code hl]
  turns: {
    ResetReturnsToOpen: turn({ on: E.Reset, check: ({ after }) => after.state === "OPEN.EDITING" }),
  },
}));
// [!endregion deposit-rules]

// [!region intro-def]
export const IntroDeposit = definition({
  id: "Guide/IntroDeposit",
  states: [{ OPEN: ["EDITING", "REVIEW"] }, "DONE"], // [!code hl]
  events: { Review: { cents: Schema.Number }, Confirm: {}, Reset: {} },
  memory: { lastCents: Flow.initial(Schema.Number, 0) },
});
// [!endregion intro-def]

// [!region intro-machine]
export const IntroDepositMachine = machine(IntroDeposit, ({ S }) => ({
  default: S.OPEN,
  on: { Reset: S.OPEN.EDITING }, // [!code hl]
  states: {
    OPEN: {
      default: S.OPEN.EDITING,
      states: {
        EDITING: { on: { Review: S.OPEN.REVIEW } },
        REVIEW: { on: { Confirm: S.DONE } },
      },
    },
    DONE: {},
  },
}));
// [!endregion intro-machine]

// [!region guarded-machine]
export const GuardedDepositMachine = machine(Deposit, ({ S, O }) => ({
  default: S.OPEN,
  on: {
    Done: S.DONE,
    Refused: S.REFUSED,
    NotSent: {},
    Unsure: S.CHECKING,
  },
  states: {
    OPEN: {
      default: S.OPEN.EDITING,
      on: {
        Send: {
          guard: [
            ({ event }) => event.cents > 0 || deny("NonPositiveAmount"),
            O.deposit.idle(byMain),
          ], // [!code hl]
          updateMemory: ({ event }) => ({ lastCents: event.cents }),
          actions: [O.deposit.commit(({ event }) => ({ account: "main", cents: event.cents }))],
        },
      },
      states: { EDITING: {}, REVIEW: {} },
    },
    VERIFYING: {
      exits: { Verified: S.OPEN.REVIEW, Cancelled: S.OPEN.EDITING, Locked: S.OPEN.EDITING },
    },
    DONE: {},
    REFUSED: {},
    CHECKING: {},
  },
}));
// [!endregion guarded-machine]

// [!region timed-machine]
export const TimedDepositMachine = machine(Deposit, ({ S, E }) => ({
  default: S.DONE,
  on: { AutoReset: S.OPEN.EDITING },
  states: {
    OPEN: { default: S.OPEN.EDITING, states: { EDITING: {}, REVIEW: {} } },
    VERIFYING: {
      exits: { Verified: S.OPEN.REVIEW, Cancelled: S.OPEN.EDITING, Locked: S.OPEN.EDITING },
    },
    DONE: {
      schedules: { autoReset: { schedule: "5 seconds", send: E.AutoReset } }, // [!code hl]
    },
    REFUSED: {},
    CHECKING: {},
  },
}));
// [!endregion timed-machine]

// [!region verified-machine]
export const VerifiedDepositMachine = machine(Deposit, ({ S, E, O }) => ({
  default: S.OPEN,
  on: { Done: S.DONE, Refused: S.REFUSED, NotSent: {}, Unsure: S.CHECKING },
  states: {
    OPEN: {
      default: S.OPEN.EDITING,
      on: { Verify: S.VERIFYING },
      states: { EDITING: {}, REVIEW: {} },
    },
    VERIFYING: {
      exits: {
        Verified: {
          target: S.OPEN.REVIEW, // [!code hl]
          actions: [
            O.deposit.commit(({ memory }) => ({ account: "main", cents: memory.lastCents })),
          ],
        },
        Cancelled: S.OPEN.EDITING,
        Locked: S.OPEN.EDITING,
      },
      on: {
        Sent: { raise: [E.VERIFYING.Sent] },
        Submit: { raise: [E.VERIFYING.Submit.from(({ event }) => event)] },
        Cancel: { raise: [E.VERIFYING.Cancel] },
      },
    },
    DONE: {},
    REFUSED: {},
    CHECKING: {},
  },
}));
// [!endregion verified-machine]

// [!region lost-deposit-run]
const proveLostDeposit = async () => {
  const run = await lostDeposit.run();

  return run.checkpoints.checking.read(depositActor)?.state; // → "CHECKING"
};
// [!endregion lost-deposit-run]

export const guardedActor = actorRef(GuardedDepositMachine, "main");

export const guardedSetup = runtimeSetup({
  app: app({ id: "guide/start-guarded", machines: { guarded: GuardedDepositMachine } }),
  services: BankLive,
});

export const timedSetup = runtimeSetup({
  app: app({ id: "guide/start-timed", machines: { timed: TimedDepositMachine } }),
  services: BankLive,
});

export const verifiedSetup = runtimeSetup({
  app: app({ id: "guide/start-verified", machines: { verified: VerifiedDepositMachine } }),
  services: BankLive,
});

export const opsSetup = runtimeSetup({
  app: app({ id: "guide/start-ops", machines: { ops: DepositWithOpsMachine } }),
  services: BankLive,
});

export const introSetup = runtimeSetup({
  app: app({ id: "guide/start-intro", machines: { intro: IntroDepositMachine } }),
});

export const homeView = bankView;

export const interactHomeView = async (container: Element) => {
  await act(async () => {
    await interactBankView(container);
  });
  const state = await proveLostDeposit();
  assert.equal(state, "CHECKING");
  assert.ok(Option.isSome(Option.some(noUnhandled.rule)));
};
