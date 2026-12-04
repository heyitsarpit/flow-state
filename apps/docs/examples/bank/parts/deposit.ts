import { Effect, Schema } from "effect";
import { definition, deny, Flow, machine } from "flow-state";
import { accountBalance, balanceFeed, deposit, NoResponse } from "./api.ts";
import { Debounce, VerifyCode } from "./fragments.ts";

export const MAIN_ACCOUNT = { account: "main" } as const;
export const byMain = () => MAIN_ACCOUNT;

// [!region why-unsure]
export const whyUnsure = (unknown: Flow.Unknown) =>
  Flow.Unknown.isAnyOf(["Outcome"])(unknown) && unknown.error instanceof NoResponse
    ? { why: unknown.error.why }
    : { why: unknown._tag };
// [!endregion why-unsure]

// [!region deposit-def]
export const Deposit = definition({
  id: "Bank/Deposit",
  states: [
    { OPEN: Flow.state(["EDITING", "REVIEW"], { traits: { amount: Debounce } }) },
    { VERIFYING: VerifyCode },
    "DONE",
    "REFUSED",
    "CHECKING",
  ],
  events: {
    Input: { value: Schema.String },
    Review: { cents: Schema.Number },
    Send: { cents: Schema.Number },
    Verify: {},
    Sent: {},
    Submit: { code: Schema.String },
    Cancel: {},
    Refresh: {},
    CheckBalance: {},
    Retry: {},
    Dismiss: {},
    Reset: {},
  },
  internalEvents: {
    BalanceLoaded: { cents: Schema.Number },
    Done: {},
    Refused: { code: Schema.String },
    NotSent: { why: Schema.String },
    Unsure: Flow.uncertain({ why: Schema.String }),
    Offline: { why: Schema.String },
    Recheck: {},
    AutoReset: {},
  },
  memory: {
    balanceCents: Flow.initial(Schema.Number, 0),
    balanceBeforeCents: Flow.initial(Schema.Number, 0),
    lastCents: Flow.initial(Schema.Number, 0),
    refusalCode: Flow.initial(Schema.String, ""),
    lastError: Flow.initial(Schema.String, ""),
  },
  schedules: { recheck: {}, autoReset: {} },
  // [!region deposit-ops]
  operations: ({ E }) => ({
    balance: accountBalance.outcomes({
      success: E.BalanceLoaded.from((b) => ({ cents: b.cents })),
      failure: {
        NoResponse: E.Offline.from((error) => ({ why: error.why })),
        Defect: E.Offline.from(() => ({ why: "defect" })),
        Interrupted: E.Offline.from(() => ({ why: "interrupted" })),
      },
    }),
    deposit: deposit.outcomes({
      // [!region deposit-outcomes]
      success: E.Done,
      failure: {
        Declined: E.Refused.from((error) => ({ code: error.code })),
      },
      notSent: E.NotSent.from((reason) => ({ why: reason._tag })), // [!code hl]
      unknown: E.Unsure.from(whyUnsure),
      // [!endregion deposit-outcomes]
    }),
    feed: balanceFeed.outcomes({
      value: E.BalanceLoaded.from((b) => ({ cents: b.cents })),
      failure: {
        Closed: E.Offline.from(() => ({ why: "closed" })),
        Defect: E.Offline.from(() => ({ why: "defect" })),
        Interrupted: E.Offline.from(() => ({ why: "interrupted" })),
      },
    }),
  }),
  // [!endregion deposit-ops]
});
// [!endregion deposit-def]

// [!region already-sending]
export const alreadySending = ({ event }: { readonly event: { readonly why: string } }) =>
  event.why === "Rejected" || deny("NotRejected");
// [!endregion already-sending]

// [!region deposit-machine]
const notOpen = { guard: [() => deny("NotOpen")] }; // a Send outside OPEN is denied, never queued

export const DepositMachine = machine(Deposit, ({ S, E, O }) => ({
  default: S.OPEN,
  on: {
    BalanceLoaded: {
      updateMemory: ({ event }) => ({ balanceCents: event.cents, lastError: "" }),
    },
    Done: {
      target: S.DONE,
      updateMemory: ({ memory }) => ({
        balanceCents: memory.balanceBeforeCents + memory.lastCents,
      }),
    },
    Refused: { target: S.REFUSED, updateMemory: ({ event }) => ({ refusalCode: event.code }) },
    // [!region deposit-not-sent]
    NotSent: [
      { guard: [alreadySending] }, // a second Send while one is in flight: nothing to show
      { target: S.REFUSED, updateMemory: ({ event }) => ({ refusalCode: event.why }) },
    ],
    // [!endregion deposit-not-sent]
    Unsure: {
      target: S.CHECKING,
      updateMemory: ({ event }) => ({ lastError: event.why }),
    },
    Offline: { updateMemory: ({ event }) => ({ lastError: event.why }) },
    Reset: { target: S.OPEN.EDITING, actions: [O.deposit.cancel(byMain)] },
  },
  states: {
    // [!region open-state]
    OPEN: {
      default: S.OPEN.EDITING,
      activities: [O.feed.subscribe(byMain)],
      on: {
        Input: { raise: [E.amount.Input.from(({ event }) => event)] },
        Refresh: { actions: [O.balance.invalidate(byMain), O.balance.lookup(byMain)] },
        Verify: S.VERIFYING,
        // [!region send-handler]
        Send: {
          guard: [
            ({ event }) => event.cents > 0 || deny("NonPositiveAmount"),
            O.deposit.idle(byMain),
          ],
          updateMemory: ({ memory, event }) => ({
            balanceBeforeCents: memory.balanceCents,
            lastCents: event.cents,
          }),
          actions: [O.deposit.commit(({ event }) => ({ ...MAIN_ACCOUNT, cents: event.cents }))],
        },
        // [!endregion send-handler]
      },
      states: {
        EDITING: {
          on: {
            Review: {
              target: S.OPEN.REVIEW,
              updateMemory: ({ event }) => ({ lastCents: event.cents }),
            },
          },
        },
        REVIEW: {},
      },
    },
    // [!endregion open-state]
    // [!region verifying-state]
    VERIFYING: {
      exits: {
        Verified: {
          target: S.OPEN.REVIEW,
          updateMemory: ({ memory }) => ({ balanceBeforeCents: memory.balanceCents }),
          actions: [
            O.deposit.commit(({ memory }) => ({ ...MAIN_ACCOUNT, cents: memory.lastCents })),
          ],
        },
        Cancelled: S.OPEN.EDITING,
        Locked: S.OPEN.EDITING,
      },
      on: {
        Sent: { raise: [E.VERIFYING.Sent] },
        Submit: { raise: [E.VERIFYING.Submit.from(({ event }) => event)] },
        Cancel: { raise: [E.VERIFYING.Cancel] },
        Send: notOpen,
      },
    },
    // [!endregion verifying-state]
    // [!region done-state]
    DONE: {
      schedules: { autoReset: { schedule: "5 seconds", send: E.AutoReset } }, // [!code hl]
      on: { AutoReset: S.OPEN.EDITING, Send: notOpen },
    },
    // [!endregion done-state]
    REFUSED: {
      on: { Dismiss: S.OPEN.EDITING, Send: notOpen },
    },
    // [!region checking-state]
    CHECKING: {
      schedules: {
        recheck: { schedule: "3 seconds", armOn: [Flow.entry, E.Recheck], send: E.Recheck },
      },
      on: {
        Recheck: { actions: [O.balance.invalidate(byMain), O.balance.lookup(byMain)] },
        CheckBalance: { actions: [O.balance.invalidate(byMain), O.balance.lookup(byMain)] },
        BalanceLoaded: [
          {
            guard: [
              ({ event, memory }) =>
                event.cents >= memory.balanceBeforeCents + memory.lastCents ||
                deny("NotSettledYet"),
            ],
            target: S.DONE,
            updateMemory: ({ event }) => ({ balanceCents: event.cents }),
            actions: [O.deposit.cancel(byMain)],
          },
          { updateMemory: ({ event }) => ({ balanceCents: event.cents }) },
        ],
        Retry: {
          guard: [O.deposit.retryable(byMain, { times: 2 })],
          target: S.OPEN.REVIEW,
          actions: [O.deposit.retry(byMain)],
        },
        Dismiss: { target: S.OPEN.EDITING, actions: [O.deposit.cancel(byMain)] },
        Send: notOpen,
      },
    },
    // [!endregion checking-state]
  },
  // [!region rules-block]
})).rules(({ E, turn }) => ({
  invariants: {
    AmountNeverNegative: ({ memory }) => memory.lastCents >= 0, // [!code hl]
    BalanceNeverNegative: ({ memory }) => memory.balanceCents >= 0,
  },
  turns: {
    DoneAddsTheDeposit: turn({
      on: E.Done,
      check: ({ after }) =>
        after.memory.balanceCents === after.memory.balanceBeforeCents + after.memory.lastCents,
    }),
  },
}));
// [!endregion rules-block]
// [!endregion deposit-machine]

// [!region quick-preset-def]
export const QuickPreset = definition({
  id: "Bank/QuickPreset",
  states: ["IDLE", "ARMED"],
  events: { Click: {}, Disarm: {} },
  props: {
    cents: Schema.Number.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
    disabled: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  },
  emits: { Picked: { cents: Schema.Number } },
  memory: {},
});
// [!endregion quick-preset-def]

// [!region quick-preset-machine]
const canPick = ({ props }: { readonly props: { readonly disabled: boolean } }) =>
  !props.disabled || deny("Disabled");

export const QuickPresetMachine = machine(QuickPreset, ({ S, E, P, emits }) => ({
  default: S.IDLE,
  onProps: [P.disabled.change({ when: (now) => now, event: E.Disarm })], // [!code hl]
  on: { Disarm: S.IDLE }, // → state: "IDLE" when disabled becomes true
  states: {
    IDLE: { on: { Click: { guard: [canPick], target: S.ARMED } } },
    ARMED: {
      on: {
        Click: {
          target: S.IDLE,
          emit: [emits.Picked.from(({ props }) => ({ cents: props.cents }))],
        },
      },
    },
  },
}));
// [!endregion quick-preset-machine]
