// Rules guide
// [!region full]
import { Schema } from "effect";
import { actorRef, app, definition, Flow, machine, rules, runtimeSetup } from "flow-state";
import { Story } from "flow-state/testing";
import { noUnhandled } from "../bank/parts/stories.ts";

// [!region basic-rule]
export const BasicDeposit = definition({
  id: "Guide/RulesBasicDeposit",
  states: ["OPEN", "DONE"],
  events: { Send: { cents: Schema.Number } },
  memory: { lastCents: Flow.initial(Schema.Number, 0) },
});

export const BasicDepositMachine = machine(BasicDeposit, ({ S }) => ({
  default: S.OPEN,
  on: { Send: { target: S.DONE, updateMemory: ({ event }) => ({ lastCents: event.cents }) } },
})).rules(() => ({
  invariants: { AmountNeverNegative: ({ memory }) => memory.lastCents >= 0 }, // [!code hl]
}));
// [!endregion basic-rule]

// [!region state-rule]
export const CheckedDeposit = definition({
  id: "Guide/RulesCheckedDeposit",
  states: ["OPEN", "DONE"],
  events: { Send: { cents: Schema.Number } },
  memory: { lastCents: Flow.initial(Schema.Number, 0) },
});

export const CheckedDepositMachine = machine(CheckedDeposit, ({ S }) => ({
  default: S.OPEN,
  states: {
    OPEN: {
      on: { Send: { target: S.DONE, updateMemory: ({ event }) => ({ lastCents: event.cents }) } },
    },
    DONE: {},
  },
})).rules(({ S }) => ({
  invariants: {
    PositiveWhenDone: { in: S.DONE, check: ({ memory }) => memory.lastCents > 0 }, // [!code hl]
  },
}));
// [!endregion state-rule]

// [!region full-deposit]
export const Deposit = definition({
  id: "Guide/RulesFullDeposit",
  states: [{ OPEN: ["EDITING", "REVIEW"] }, "DONE"],
  events: { Review: { cents: Schema.Number }, Send: { cents: Schema.Number }, Reset: {} },
  memory: { lastCents: Flow.initial(Schema.Number, 0) },
});

// [!region shared-rules]
export const depositRules = rules(Deposit, ({ S, E, turn }) => ({
  invariants: { AmountNeverNegative: ({ memory }) => memory.lastCents >= 0 },
  turns: {
    ResetReturnsToOpen: turn({ on: E.Reset, check: ({ after }) => after.state === "OPEN.EDITING" }), // [!code hl]
  },
  terminals: [S.DONE], // [!code hl]
}));
// [!endregion shared-rules]

export const DepositMachine = machine(Deposit, ({ S }) => ({
  default: S.OPEN,
  states: {
    OPEN: {
      default: S.OPEN.EDITING,
      on: {
        Send: { target: S.DONE, updateMemory: ({ event }) => ({ lastCents: event.cents }) },
        Reset: S.OPEN.EDITING,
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
    DONE: {},
  },
})).rules(depositRules);
// [!endregion full-deposit]

// [!region stories]
export const depositActor = actorRef(DepositMachine, "main");

export const bankSetup = runtimeSetup({
  app: app({ id: "guide/rules", machines: { deposit: DepositMachine } }),
});

export const validDeposit = Story.app(bankSetup, {
  id: "guide-rules/valid",
  fixtures: [],
  runRules: [noUnhandled],
})
  .ensure(depositActor)
  .send(depositActor, Deposit.E.Review({ cents: 500 }))
  .send(depositActor, Deposit.E.Reset())
  .send(depositActor, Deposit.E.Send({ cents: 500 }))
  .checkpoint("done");

export const catchesNegative = Story.app(bankSetup, {
  id: "guide-rules/negative",
  fixtures: [],
  runRules: [noUnhandled],
})
  .ensure(depositActor)
  .send(depositActor, Deposit.E.Review({ cents: -100 }))
  .rules({ expectBroken: [DepositMachine.rules.AmountNeverNegative] }); // [!code hl]
// [!endregion stories]

export const extraRulesSetup = runtimeSetup({
  app: app({
    id: "guide/rules-extra",
    machines: { basic: BasicDepositMachine, checked: CheckedDepositMachine },
  }),
});
// [!endregion full]
