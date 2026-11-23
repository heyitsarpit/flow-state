import { Schema } from "effect";
import { definition, deny, Flow, machine } from "../../../src/index.ts";
import { balance } from "../operations/reads.ts";
import { Customer } from "../machines/customer.ts";
import { StepUp } from "./step-up.ts";

const STEP_UP_FROM = 5_000;

/**
 * A transfer form: the amount typed, the account it sends from as its customer provides it, and
 * that account's balance as last read.
 */
export const TransferForm = definition({
  id: "Bank/TransferForm",
  persist: false,
  states: ["EDITING", "CHECKING", "READY", { STEP_UP: StepUp }, "CONFIRMED"],
  events: {
    Amount: { cents: Schema.Number },
    Check: {},
    Confirm: {},
    CodeAccepted: {},
    CodeRefused: {},
  },
  internalEvents: {
    AccountChanged: { account: Schema.String },
    BalanceRead: { cents: Schema.Number },
    BalanceFailed: {},
  },
  memory: {
    form: Flow.input(Schema.String),
    account: Flow.initial(Schema.String, ""),
    cents: Flow.initial(Schema.Number, 0),
    balance: Flow.initial(Schema.Number, 0),
    notice: Flow.initial(Schema.String, ""),
  },
  context: { customer: Flow.context(Customer.M.account) },
  operations: ({ E }) => ({
    balance: balance.outcomes({
      success: E.BalanceRead.from((v) => ({ cents: v.cents })),
      failure: {
        NoAnswer: E.BalanceFailed,
        Defect: E.BalanceFailed,
        Interrupted: E.BalanceFailed,
      },
    }),
  }),
});

/**
 * The form: Check reads the customer's account through its context, keeps it as the account it
 * checked and reads that account's balance, ready when the amount fits it; a change of account
 * returns it to editing. Confirming a ready transfer of 50 or more goes through the bank's extra
 * check first; a failed check returns to editing, and so does a change of account mid-check.
 */
export const TransferFormMachine = machine(TransferForm, ({ S, E, O, C }) => ({
  default: S.EDITING,
  onContext: [C.customer.change({ event: E.AccountChanged.from((account) => ({ account })) })],
  on: {
    AccountChanged: S.EDITING,
    Amount: { target: S.EDITING, updateMemory: ({ event }) => ({ cents: event.cents }) },
  },
  states: {
    EDITING: {
      on: {
        Check: {
          target: S.CHECKING,
          guard: [({ context }) => (context.customer ?? "") !== "" || deny("NoAccount")],
          updateMemory: ({ context }) => ({ account: context.customer ?? "" }),
          actions: [O.balance.lookup(({ memory }) => ({ account: memory.account }))],
        },
      },
    },
    CHECKING: {
      on: {
        BalanceRead: [
          {
            target: S.READY,
            guard: [({ memory, event }) => memory.cents <= event.cents || deny("OverBalance")],
            updateMemory: ({ event }) => ({ balance: event.cents, notice: "" }),
          },
          {
            target: S.EDITING,
            updateMemory: ({ event }) => ({
              balance: event.cents,
              notice: "more than your balance",
            }),
          },
        ],
        BalanceFailed: {
          target: S.EDITING,
          updateMemory: () => ({ notice: "balance unavailable" }),
        },
      },
    },
    READY: {
      on: {
        Confirm: [
          {
            target: S.STEP_UP,
            guard: [({ memory }) => memory.cents >= STEP_UP_FROM || deny("Small")],
          },
          { target: S.CONFIRMED },
        ],
      },
    },
    STEP_UP: {
      input: ({ memory }) => ({ cents: memory.cents }),
      exits: {
        Verified: S.CONFIRMED,
        Failed: {
          target: S.EDITING,
          updateMemory: ({ payload }) => ({
            notice: `the check failed after ${String(payload.tries)} codes`,
          }),
        },
      },
      on: {
        CodeAccepted: { raise: [E.STEP_UP.Accepted] },
        CodeRefused: { raise: [E.STEP_UP.Refused] },
      },
    },
    CONFIRMED: {},
  },
}));
