import { Story, type Rule } from "flow-state/testing";
import { bankSetup, depositActor } from "../runtime.ts";
import { Deposit } from "./deposit.ts";
import { BankFake, BankServer } from "./fake.ts";

// [!region no-unhandled]
export const noUnhandled: Rule = {
  rule: "Bank/NoUnhandled",
  broken: (_run, index) =>
    (index.byKind.get("Unhandled") ?? []).map((record) => ({
      rule: "Bank/NoUnhandled",
      step: 0,
      tab: { name: "main", open: 1 },
      at: "Bank/Deposit",
      evidence: [],
      summary: `Unhandled ${record._tag}`,
    })),
};
// [!endregion no-unhandled]

const bankStory = (id: string) =>
  Story.app(bankSetup, { id, fixtures: [BankFake], runRules: [noUnhandled] }).ensure(depositActor);

// [!region lost-deposit]
export const lostDeposit = bankStory("bank/lost-deposit")
  .world(BankServer.deposit.drop({ at: "response" }))
  .send(depositActor, Deposit.E.Send({ cents: 500 }))
  .checkpoint("checking");
// [!endregion lost-deposit]

// [!region reconciles]
export const reconcilesOnCheck = bankStory("bank/reconciles-on-check")
  .world(BankServer.deposit.drop({ at: "response" }))
  .send(depositActor, Deposit.E.Send({ cents: 500 }))
  .checkpoint("checking")
  .send(depositActor, Deposit.E.CheckBalance())
  .checkpoint("done");
// [!endregion reconciles]

// [!region idempotent-retry]
export const idempotentRetry = bankStory("bank/idempotent-retry")
  .world(BankServer.deposit.drop({ at: "response" }))
  .send(depositActor, Deposit.E.Send({ cents: 500 }))
  .checkpoint("checking")
  .send(depositActor, Deposit.E.Retry())
  .checkpoint("done");
// [!endregion idempotent-retry]

// [!region auto-resets]
export const autoResets = bankStory("bank/auto-resets")
  .send(depositActor, Deposit.E.Send({ cents: 500 }))
  .checkpoint("done")
  .advance("5 seconds")
  .checkpoint("reset");
// [!endregion auto-resets]

// [!region double-click]
export const doubleClickAbsorbed = bankStory("bank/double-click-absorbed")
  .world(BankServer.deposit.hold())
  .send(depositActor, Deposit.E.Send({ cents: 500 }))
  .checkpoint("pending")
  .send(depositActor, Deposit.E.Send({ cents: 500 }))
  .checkpoint("blocked")
  .world(BankServer.deposit.release())
  .checkpoint("done");
// [!endregion double-click]

// [!region verifies-and-deposits]
export const verifiesAndDeposits = bankStory("bank/verifies-and-deposits")
  .send(depositActor, Deposit.E.Review({ cents: 500 }))
  .send(depositActor, Deposit.E.Verify())
  .send(depositActor, Deposit.E.Sent())
  .send(depositActor, Deposit.E.Submit({ code: "9999" }))
  .checkpoint("retriedCode")
  .send(depositActor, Deposit.E.Submit({ code: "1234" }))
  .checkpoint("done");
// [!endregion verifies-and-deposits]

// [!region dismisses-unsure]
export const dismissesUnsure = bankStory("bank/dismisses-unsure")
  .world(BankServer.deposit.drop({ at: "response" }))
  .send(depositActor, Deposit.E.Send({ cents: 500 }))
  .checkpoint("checking")
  .send(depositActor, Deposit.E.Dismiss())
  .checkpoint("dismissed");
// [!endregion dismisses-unsure]

// [!region rechecks-on-schedule]
export const rechecksAfterThreeSeconds = bankStory("bank/rechecks-on-schedule")
  .world(BankServer.deposit.drop({ at: "response" }))
  .send(depositActor, Deposit.E.Send({ cents: 500 }))
  .checkpoint("checking")
  .advance("3 seconds")
  .checkpoint("done");
// [!endregion rechecks-on-schedule]

// [!region refused]
export const refusedAndDismissed = bankStory("bank/refused")
  .send(depositActor, Deposit.E.Send({ cents: 60_000 }))
  .checkpoint("refused")
  .send(depositActor, Deposit.E.Dismiss())
  .checkpoint("dismissed");
// [!endregion refused]

// The docs cards replay these runs: each seeds $100, reads it, and ends on a checkpoint the card
// reads the bank's own truth from.
const seeded = (id: string) =>
  bankStory(id)
    .world(BankServer.seed({ cents: 10_000 }))
    .send(depositActor, Deposit.E.Refresh())
    .checkpoint("start");

export const SLOW_WIRE = "1500 millis";

const slowDeposit = () => BankServer.deposit.late(SLOW_WIRE);

export const endingOk = seeded("bank/ending-ok")
  .world(slowDeposit())
  .send(depositActor, Deposit.E.Send({ cents: 500 }))
  .advance(SLOW_WIRE)
  .checkpoint("end");

export const endingDeclined = seeded("bank/ending-declined")
  .world(slowDeposit())
  .send(depositActor, Deposit.E.Send({ cents: 60_000 }))
  .advance(SLOW_WIRE)
  .checkpoint("end");

export const endingClickedTwice = seeded("bank/ending-clicked-twice")
  .world(slowDeposit())
  .send(depositActor, Deposit.E.Send({ cents: 500 }))
  .advance("400 millis")
  .send(depositActor, Deposit.E.Send({ cents: 500 }))
  .advance("1100 millis")
  .checkpoint("end");

export const endingReplyLost = seeded("bank/ending-reply-lost")
  .world(BankServer.deposit.hold())
  .send(depositActor, Deposit.E.Send({ cents: 500 }))
  .advance(SLOW_WIRE)
  .world(BankServer.deposit.lose())
  .checkpoint("landed")
  .advance("3 seconds")
  .checkpoint("end");

export const leavesBeforeTheTimer = seeded("bank/leaves-before-the-timer")
  .world(slowDeposit())
  .send(depositActor, Deposit.E.Send({ cents: 500 }))
  .advance(SLOW_WIRE)
  .checkpoint("done")
  .advance("2 seconds")
  .send(depositActor, Deposit.E.Reset())
  .checkpoint("left")
  .advance("4 seconds")
  .checkpoint("end");
