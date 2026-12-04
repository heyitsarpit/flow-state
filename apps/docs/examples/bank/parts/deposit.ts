import { Duration, Effect, Schema } from "effect";
import { definition, deny, Flow, machine } from "flow-state";
import { accountBalance, balanceFeed, deposit } from "./api.ts";
import { Debounce, RetryCooldown, VerifyCode } from "./fragments.ts";
import { Theme } from "./theme.ts";

export const Deposit = definition({
  id: "Bank/Deposit",
  states: [
    { OPEN: ["EDITING", "REVIEW"] },
    { VERIFYING: VerifyCode },
    "SENDING",
    "DONE",
    "REFUSED",
    "CHECKING",
  ],
  events: {
    Input: { value: Schema.String },
    Review: { cents: Schema.Number },
    Send: { cents: Schema.Number },
    Verify: {},
    Submit: { code: Schema.String },
    Cancel: {},
    Refresh: {},
    Failed: {},
    Retry: {},
    Reset: {},
  },
  internalEvents: {
    BalanceLoaded: { cents: Schema.Number },
    Done: {},
    Refused: { code: Schema.String },
    Busy: {},
    Unsure: Flow.uncertain({}),
    Offline: {},
    AutoReset: {},
  },
  memory: {
    balanceCents: Flow.initial(Schema.Number, 0),
    lastCents: Flow.initial(Schema.Number, 0),
  },
  context: {
    mode: Flow.context(Theme.state),
    isDark: Flow.context(Schema.Boolean, {
      reads: { state: Theme.state, system: Theme.M.system },
      select: ({ state, system }) => state === "DARK" || (state === "AUTO" && system === "dark"),
    }),
  },
  schedules: { autoReset: {} },
  traits: { amount: Debounce, retry: RetryCooldown },
  operations: ({ E }) => ({
    balance: accountBalance.outcomes({
      success: E.BalanceLoaded.from((b) => ({ cents: b.cents })),
      failure: { NoResponse: E.Offline, Defect: E.Offline, Interrupted: E.Offline },
    }),
    deposit: deposit.outcomes({
      success: E.Done,
      failure: { Declined: E.Refused.from((error) => ({ code: error.code })) },
      notSent: E.Busy,
      unknown: E.Unsure,
    }),
    feed: balanceFeed.outcomes({
      value: E.BalanceLoaded.from((b) => ({ cents: b.cents })),
      failure: { Closed: E.Offline, Defect: E.Offline, Interrupted: E.Offline },
    }),
  }),
});

export const DepositMachine = machine(Deposit, ({ S, E, O }) => ({
  default: S.OPEN,
  on: {
    BalanceLoaded: { updateMemory: ({ event }) => ({ balanceCents: event.cents }) },
    Done: S.DONE,
    Refused: S.REFUSED,
    Busy: S.SENDING,
    Unsure: { target: S.CHECKING, actions: [O.deposit.cancel] },
    Offline: {},
    Reset: S.OPEN,
  },
  states: {
    OPEN: {
      default: S.OPEN.EDITING,
      activities: [O.feed.subscribe(() => ({ account: "main" }))],
      on: {
        Refresh: { actions: [O.balance.lookup(() => ({ account: "main" }))] },
        Verify: S.VERIFYING,
        Send: {
          guard: [({ event }) => event.cents > 0 || deny("NonPositiveAmount")],
          target: S.SENDING,
          updateMemory: ({ event }) => ({ lastCents: event.cents }),
          actions: [O.deposit.commit(({ event }) => ({ account: "main", cents: event.cents }))],
        },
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
    VERIFYING: {
      exits: { Verified: S.SENDING, Cancelled: S.OPEN, Locked: S.OPEN },
      on: {
        Submit: { raise: [E.VERIFYING.Submit.from(({ event }) => event)] },
        Cancel: { raise: [E.VERIFYING.Cancel] },
      },
    },
    SENDING: {},
    DONE: {
      schedules: { autoReset: { schedule: Duration.seconds(5), send: E.AutoReset } },
      on: { AutoReset: S.OPEN },
    },
    REFUSED: {},
    CHECKING: {},
  },
})).rules(({ E, turn }) => ({
  invariants: { AmountNeverNegative: ({ memory }) => memory.lastCents >= 0 },
  turns: {
    ResetReturnsToOpen: turn({ on: E.Reset, check: ({ after }) => after.state === "OPEN.EDITING" }),
  },
}));

export const QuickPreset = definition({
  id: "Bank/QuickPreset",
  states: ["IDLE", "ARMED"],
  events: { Click: {} },
  props: {
    cents: Schema.Number.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
    disabled: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  },
  emits: { Picked: { cents: Schema.Number } },
  memory: {},
});

export const QuickPresetMachine = machine(QuickPreset, ({ S, emits }) => ({
  default: S.IDLE,
  states: {
    IDLE: {
      on: {
        Click: { guard: [({ props }) => !props.disabled || deny("Disabled")], target: S.ARMED },
      },
    },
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
