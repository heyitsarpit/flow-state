// Testing guide
import assert from "node:assert/strict";
import { Effect } from "effect";
import { ProofFailed } from "./parts/proof.ts";
// [!region full]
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

// [!region property-run]
const runSeeds = () =>
  propertyTest(bankSamples, { profile: "usual", properties: [noUnhandled], seeds: [1, 2, 3] });
// [!endregion property-run]

// [!region render-story]
function StatusBadge() {
  const actor = useActorByRef(depositActor, {});
  const state = useView(actor, (snap) => snap.state);

  return <span>{state}</span>;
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

// [!region coverage-check]
const coverageOfRun = async () => ruleCoverage([await fullCoverageStory.run()]);
// [!endregion coverage-check]

// [!region trace-view]
const viewOfRun = async () => {
  const run = await fullCoverageStory.run();

  return traceView(run, { step: { from: 0, to: 2 }, actor: "Bank/Deposit" });
};
// [!endregion trace-view]
// [!endregion full]

export const proveTestingGuide = Effect.gen(function* () {
  // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: the helpers return Promises
  const coverage = yield* Effect.tryPromise({
    try: coverageOfRun,
    catch: (error) => new ProofFailed({ message: String(error) }),
  });

  assert.equal(coverage.exercised, coverage.total);
  assert.deepEqual(coverage.unseen, []);

  // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: propertyTest returns a Promise
  const propResult = yield* Effect.tryPromise({
    try: runSeeds,
    catch: (error) => new ProofFailed({ message: String(error) }),
  });

  assert.equal(propResult.completedRuns, 3);

  // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: the helper returns a Promise
  const view = yield* Effect.tryPromise({
    try: viewOfRun,
    catch: (error) => new ProofFailed({ message: String(error) }),
  });

  assert.ok(view.events.length > 0);
});
