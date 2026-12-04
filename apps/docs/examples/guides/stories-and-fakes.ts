// Stories and fakes guide
// [!region full]
import assert from "node:assert/strict";
import { Layer, Schema } from "effect";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "flow-state";
import { Fake, Story } from "flow-state/testing";
import { balanceFeed, BankApi, BankLive } from "../bank/parts/api.ts";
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

export const BalanceWatcher = definition({
  id: "Guide/BalanceWatcher",
  states: ["CLOSED", "OPEN"],
  events: { Close: {} },
  internalEvents: { BalanceChanged: { cents: Schema.Number }, Offline: {} },
  memory: { balanceCents: Flow.initial(Schema.Number, 0) },
  operations: ({ E }) => ({
    feed: balanceFeed.outcomes({
      value: E.BalanceChanged.from((b) => ({ cents: b.cents })),
      failure: { Closed: E.Offline, Defect: E.Offline, Interrupted: E.Offline },
    }),
  }),
});

export const BalanceWatcherMachine = machine(BalanceWatcher, ({ S, O }) => ({
  default: S.OPEN,
  on: {
    BalanceChanged: { updateMemory: ({ event }) => ({ balanceCents: event.cents }) },
    Offline: S.CLOSED,
  },
  states: {
    CLOSED: {},
    OPEN: {
      activities: [O.feed.subscribe(() => ({ account: "main" }))],
      on: { Close: S.CLOSED },
    },
  },
}));

export const watcherActor = actorRef(BalanceWatcherMachine, "main");

export const watcherSetup = runtimeSetup({
  app: app({ id: "guide/stories-watcher", machines: { watcher: BalanceWatcherMachine } }),
  services: BankLive,
});

// [!region fake-stream]
export const fakeFeed = Fake.stream(balanceFeed);

export const feedReconnects = Story.app(watcherSetup, {
  id: "guide-stories/feed",
  fixtures: [Layer.mergeAll(BankFake, fakeFeed.layer(BankApi))],
  runRules: [noUnhandled],
})
  .ensure(watcherActor)
  .world(fakeFeed.live({ account: "main" }, { proof: "connected" })) // [!code hl]
  .world(fakeFeed.emit({ account: "main" }, { cents: 1_200 })) // [!code hl]
  .checkpoint("updated")
  .world(fakeFeed.fail({ account: "main" }, new Error("closed")))
  .checkpoint("closed");
// [!endregion fake-stream]

assert.equal(noUnhandled.rule, "Bank/NoUnhandled");
// [!endregion full]
