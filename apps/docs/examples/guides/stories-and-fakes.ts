// Stories and fakes guide
// [!region full]
import { Layer } from "effect";
import { Fake, Story } from "flow-state/testing";
import { balanceFeed, BankApi } from "../bank/parts/api.ts";
import { Deposit, QuickPreset, QuickPresetMachine } from "../bank/parts/deposit.ts";
import { BankFake } from "../bank/parts/fake.ts";
import { VerifyCode } from "../bank/parts/fragments.ts";
import { noUnhandled } from "../bank/parts/stories.ts";
import { bankSetup, depositActor } from "../bank/index.ts";

// [!region settled-and-advance]
export const settledAndReset = Story.app(bankSetup, {
  id: "guide-stories/settled",
  fixtures: [BankFake],
  runRules: [noUnhandled],
})
  .ensure(depositActor)
  .send(depositActor, Deposit.E.Send({ cents: 500 }))
  .checkpoint("settled", { at: { settled: Deposit.O.deposit } }) // [!code hl]
  .advance({ next: { actor: depositActor, schedule: "autoReset" } }) // [!code hl]
  .checkpoint("reset");
// [!endregion settled-and-advance]

// [!region machine-and-fragment]
export const presetArms = Story.machine(QuickPresetMachine, {
  id: "guide-stories/preset-alone",
  props: { cents: 500, disabled: false },
  runRules: [noUnhandled],
})
  .send(QuickPreset.E.Click())
  .checkpoint("armed");

export const verifiedCode = Story.fragment(VerifyCode, {
  id: "guide-stories/verify-code",
  runRules: [noUnhandled],
})
  .enter({})
  .send(VerifyCode.E.Sent())
  .send(VerifyCode.E.Submit({ code: "1234" }))
  .checkpoint("verified");
// [!endregion machine-and-fragment]

// [!region fake-stream]
export const fakeFeed = Fake.stream(balanceFeed);

export const feedReconnects = Story.app(bankSetup, {
  id: "guide-stories/feed",
  fixtures: [Layer.mergeAll(BankFake, fakeFeed.layer(BankApi))],
  runRules: [noUnhandled],
})
  .ensure(depositActor)
  .world(fakeFeed.live({ account: "main" }, { proof: "connected" })) // [!code hl]
  .world(fakeFeed.emit({ account: "main" }, { cents: 1_200 })) // [!code hl]
  .checkpoint("updated")
  .world(fakeFeed.fail({ account: "main" }, new Error("closed")))
  .checkpoint("closed");
// [!endregion fake-stream]

// [!endregion full]
