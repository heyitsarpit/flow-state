// Rules guide
// [!region full]
import { Schema } from "effect";
import { actorRef, app, definition, deny, Flow, machine, rules, runtimeSetup } from "flow-state";
import { Story } from "flow-state/testing";
import { BankFake, bankSetup, Deposit, DepositMachine, depositActor } from "../bank/index.ts";
import { noUnhandled } from "../bank/parts/stories.ts";

// [!region negative-story]
export const catchesNegative = Story.app(bankSetup, {
  id: "guide-rules/negative",
  fixtures: [BankFake],
  runRules: [noUnhandled],
})
  .ensure(depositActor)
  .send(depositActor, Deposit.E.Review({ cents: -100 }))
  .rules({ expectBroken: [DepositMachine.rules.AmountNeverNegative] }); // [!code hl]
// [!endregion negative-story]

// [!region pin-lock-def]
export const PinLock = definition({
  id: "Guide/PinLock",
  states: ["ACTIVE", "LOCKED"],
  events: { Fail: {}, Succeed: {} },
  memory: { failures: Flow.initial(Schema.Number, 0) },
});
// [!endregion pin-lock-def]

// [!region lock-rules]
export const lockRules = rules(PinLock, ({ S, E, turn }) => ({
  invariants: {
    LockedMeansFailed: { in: S.LOCKED, check: ({ memory }) => memory.failures >= 1 }, // [!code hl]
  },
  turns: {
    FailCountsOne: turn({
      on: E.Fail,
      check: ({ before, after }) => after.memory.failures === before.memory.failures + 1,
    }),
  },
  terminals: [S.LOCKED], // [!code hl]
}));
// [!endregion lock-rules]

// [!region pin-lock-machine]
const lockAfter = (limit: number) =>
  machine(PinLock, ({ S }) => ({
    default: S.ACTIVE,
    states: {
      ACTIVE: {
        on: {
          Fail: [
            {
              guard: [({ memory }) => memory.failures + 1 >= limit || deny("StillTrying")],
              target: S.LOCKED,
              updateMemory: ({ memory }) => ({ failures: memory.failures + 1 }),
            },
            { updateMemory: ({ memory }) => ({ failures: memory.failures + 1 }) },
          ],
          Succeed: { updateMemory: () => ({ failures: 0 }) },
        },
      },
      LOCKED: {},
    },
  })).rules(lockRules);

export const PinLockMachine = lockAfter(3);
export const StrictPinLockMachine = lockAfter(1);

export const ForgetfulPinLockMachine = machine(PinLock, ({ S }) => ({
  default: S.ACTIVE,
  states: {
    ACTIVE: {
      on: {
        Fail: { target: S.LOCKED }, // locks but forgets to count the failure // [!code hl]
        Succeed: { updateMemory: () => ({ failures: 0 }) },
      },
    },
    LOCKED: {},
  },
})).rules(lockRules);
// [!endregion pin-lock-machine]

// [!region lock-story]
const lockActor = actorRef(PinLockMachine, "main");

const lockSetup = runtimeSetup({
  app: app({ id: "guide/pin-lock", machines: { lock: PinLockMachine } }),
});

export const locksAfterThree = Story.app(lockSetup, {
  id: "guide-rules/locks",
  fixtures: [],
  runRules: [noUnhandled],
})
  .ensure(lockActor)
  .send(lockActor, PinLock.E.Fail())
  .send(lockActor, PinLock.E.Fail())
  .send(lockActor, PinLock.E.Succeed())
  .checkpoint("cleared")
  .send(lockActor, PinLock.E.Fail())
  .send(lockActor, PinLock.E.Fail())
  .send(lockActor, PinLock.E.Fail())
  .checkpoint("locked");
// [!endregion lock-story]

// [!region broken-lock-story]
const forgetfulActor = actorRef(ForgetfulPinLockMachine, "main");

const forgetfulSetup = runtimeSetup({
  app: app({ id: "guide/forgetful-pin-lock", machines: { lock: ForgetfulPinLockMachine } }),
});

export const catchesForgetfulLock = Story.app(forgetfulSetup, {
  id: "guide-rules/forgetful",
  fixtures: [],
  runRules: [noUnhandled],
})
  .ensure(forgetfulActor)
  .send(forgetfulActor, PinLock.E.Fail())
  .rules({
    expectBroken: [
      ForgetfulPinLockMachine.rules.LockedMeansFailed, // [!code hl]
      ForgetfulPinLockMachine.rules.FailCountsOne,
    ],
  });
// [!endregion broken-lock-story]
// [!endregion full]
