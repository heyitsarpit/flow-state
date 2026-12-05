// Rules guide
import { Schema } from "effect";
import { actorRef, app, definition, deny, Flow, machine, rules, runtimeSetup } from "flow-state";
import { Story } from "flow-state/testing";

// [!region pin-lock-def]
export const PinLock = definition({
  id: "Guide/PinLock",
  states: ["ACTIVE", "LOCKED"],
  events: { Fail: {}, Succeed: {} },
  memory: { failures: Flow.initial(Schema.Number, 0) },
});
// [!endregion pin-lock-def]

// [!region forgetful-machine]
export const ForgetfulPinLock = machine(PinLock, ({ S }) => ({
  default: S.ACTIVE,
  states: {
    ACTIVE: {
      on: {
        Fail: { target: S.LOCKED }, // locks at once, but never counts the failure // [!code hl]
        Succeed: { updateMemory: () => ({ failures: 0 }) },
      },
    },
    LOCKED: {},
  },
}));
// [!endregion forgetful-machine]

// [!region pin-lock-machine]
export const PinLockMachine = machine(PinLock, ({ S }) => ({
  default: S.ACTIVE,
  states: {
    ACTIVE: {
      on: {
        Fail: [
          {
            guard: [({ memory }) => memory.failures + 1 >= 3 || deny("StillTrying")],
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
})).rules(({ E, turn }) => ({
  invariants: {
    LockedMeansFailed: ({ state, memory }) => state !== "LOCKED" || memory.failures >= 1, // [!code hl]
  },
  turns: {
    FailCountsOne: turn({
      on: E.Fail,
      check: ({ before, after }) => after.memory.failures === before.memory.failures + 1, // [!code hl]
    }),
  },
}));
// [!endregion pin-lock-machine]

// [!region lock-story]
const lockActor = actorRef(PinLockMachine, "main");

const lockSetup = runtimeSetup({
  app: app({ id: "guide/pin-lock", machines: { lock: PinLockMachine } }),
});

export const locksAfterThree = Story.app(lockSetup, {
  id: "guide-rules/locks",
  fixtures: [],
  runRules: [],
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

// [!region shared-rules]
const pinLockRules = rules(PinLock, ({ S, E, turn }) => ({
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
// [!endregion shared-rules]

// [!region strict-machine]
export const StrictPinLockMachine = machine(PinLock, ({ S }) => ({
  default: S.ACTIVE,
  states: {
    ACTIVE: {
      on: {
        Fail: {
          target: S.LOCKED,
          updateMemory: ({ memory }) => ({ failures: memory.failures + 1 }),
        },
        Succeed: { updateMemory: () => ({ failures: 0 }) },
      },
    },
    LOCKED: {},
  },
})).rules(pinLockRules);

export const CheckedForgetfulPinLock = ForgetfulPinLock.rules(pinLockRules);
// [!endregion strict-machine]

// [!region broken-story]
const forgetfulActor = actorRef(CheckedForgetfulPinLock, "main");

const forgetfulSetup = runtimeSetup({
  app: app({ id: "guide/forgetful-pin-lock", machines: { lock: CheckedForgetfulPinLock } }),
});

export const catchesForgetfulLock = Story.app(forgetfulSetup, {
  id: "guide-rules/forgetful",
  fixtures: [],
  runRules: [],
})
  .ensure(forgetfulActor)
  .send(forgetfulActor, PinLock.E.Fail())
  .rules({
    expectBroken: [
      CheckedForgetfulPinLock.rules.LockedMeansFailed,
      CheckedForgetfulPinLock.rules.FailCountsOne,
    ],
  });
// [!endregion broken-story]
