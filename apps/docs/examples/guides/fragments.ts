// Fragments guide
// [!region full]
import { Story } from "flow-state/testing";
import { BankFake, bankSetup, Deposit, depositActor, VerifyCode } from "../bank/index.ts";
import { noUnhandled } from "../bank/parts/stories.ts";

// [!region verify-alone]
export const verifyAlone = Story.fragment(VerifyCode, {
  id: "guide-fragments/verify-alone",
  runRules: [noUnhandled],
})
  .enter({})
  .send(VerifyCode.E.Sent())
  .send(VerifyCode.E.Submit({ code: "1234" })) // [!code hl]
  .checkpoint("verified");
// [!endregion verify-alone]

// [!region cancel-alone]
export const cancelAlone = Story.fragment(VerifyCode, {
  id: "guide-fragments/cancel-alone",
  runRules: [noUnhandled],
})
  .enter({})
  .send(VerifyCode.E.Sent())
  .send(VerifyCode.E.Cancel()) // [!code hl]
  .checkpoint("cancelled");
// [!endregion cancel-alone]

// [!region lock-alone]
export const lockAlone = Story.fragment(VerifyCode, {
  id: "guide-fragments/lock-alone",
  runRules: [noUnhandled],
})
  .enter({})
  .send(VerifyCode.E.Sent())
  .send(VerifyCode.E.Submit({ code: "0000" }))
  .send(VerifyCode.E.Submit({ code: "0000" }))
  .send(VerifyCode.E.Submit({ code: "0000" }))
  .send(VerifyCode.E.Submit({ code: "0000" }))
  .send(VerifyCode.E.Submit({ code: "0000" }))
  .checkpoint("locked")
  .send(VerifyCode.E.Cancel()) // [!code hl]
  .checkpoint("left");
// [!endregion lock-alone]

// [!region host-cancels]
export const hostCancels = Story.app(bankSetup, {
  id: "guide-fragments/host-cancels",
  fixtures: [BankFake],
  runRules: [noUnhandled],
})
  .ensure(depositActor)
  .send(depositActor, Deposit.E.Review({ cents: 500 }))
  .send(depositActor, Deposit.E.Verify())
  .send(depositActor, Deposit.E.Sent())
  .send(depositActor, Deposit.E.Cancel()) // [!code hl]
  .checkpoint("editing");
// [!endregion host-cancels]
// [!endregion full]
