// Testing guide
// [!region full]
import assert from "node:assert/strict";
import { Effect } from "effect";
import { useActorByRef, useView } from "flow-state/react";
import { propertyTest, ruleCoverage, samplesOf, Story, traceView } from "flow-state/testing";
import { bankSetup, Deposit, depositActor, DepositMachine } from "../bank/index.ts";
import { BankFake, BankServer } from "../bank/parts/fake.ts";
import { noUnhandled } from "../bank/parts/stories.ts";

// [!region expect-broken]
export const expectsNegativeRule = Story.app(bankSetup, {
  id: "guide-testing/negative",
  fixtures: [BankFake],
  runRules: [noUnhandled],
})
  .ensure(depositActor)
  .send(depositActor, Deposit.E.Review({ cents: -100 }))
  .rules({ expectBroken: [DepositMachine.rules.AmountNeverNegative] }); // [!code hl]
// [!endregion expect-broken]

// [!region coverage-run]
export const fullCoverageStory = Story.app(bankSetup, {
  id: "guide-testing/coverage",
  fixtures: [BankFake],
  runRules: [noUnhandled],
})
  .ensure(depositActor)
  .send(depositActor, Deposit.E.Send({ cents: 500 }))
  .checkpoint("done")
  .send(depositActor, Deposit.E.Reset())
  .checkpoint("reset");
// [!endregion coverage-run]

// [!region property-samples]
export const bankSamples = samplesOf({
  id: "guide-testing-bank",
  story: Story.app(bankSetup, {
    id: "guide-testing/samples",
    fixtures: [BankFake],
    runRules: [],
  }),
  names: { setup: "bankSetup", fixtures: ["BankFake"] },
  actors: { depositActor },
  servers: { BankServer },
  failures: [],
  landedFailures: [],
  controls: [],
  values: { send500: Deposit.E.Send({ cents: 500 }), reset: Deposit.E.Reset() },
  steps: (story) =>
    story
      .ensure(depositActor)
      .send(depositActor, Deposit.E.Send({ cents: 500 }))
      .send(depositActor, Deposit.E.Reset()),
});
// [!endregion property-samples]

// [!region render-story]
function StatusBadge() {
  const actor = useActorByRef(depositActor, {});
  const state = useView(actor, (snap) => snap.state);

  return <span data-testid="badge">{state}</span>;
}

export const renderedUiStory = Story.app(bankSetup, {
  id: "guide-testing/render",
  fixtures: [BankFake],
  runRules: [noUnhandled],
})
  .ensure(depositActor)
  .render(<StatusBadge />) // [!code hl]
  .send(depositActor, Deposit.E.Send({ cents: 500 }))
  .checkpoint("settled");
// [!endregion render-story]

export const proveTestingGuide = Effect.gen(function* () {
  // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: Story.run returns a Promise
  const valid = yield* Effect.tryPromise({
    try: () => fullCoverageStory.run(),
    catch: (error) => new Error(String(error)),
  });

  const coverage = ruleCoverage([valid]); // [!code hl]
  assert.equal(coverage.exercised, coverage.total);
  assert.deepEqual(coverage.unseen, []);

  // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: propertyTest returns a Promise
  const propResult = yield* Effect.tryPromise({
    try: () =>
      propertyTest(bankSamples, {
        profile: "usual",
        properties: [],
        seeds: [1, 2, 3],
      }),
    catch: (error) => new Error(String(error)),
  });

  assert.equal(propResult.completedRuns, 3);

  // [!region trace-view]
  const view = traceView(valid, { step: { from: 0, to: 2 }, actor: "Bank/Deposit" }); // [!code hl]
  assert.ok(view.events.length > 0);
  // [!endregion trace-view]
});
// [!endregion full]
