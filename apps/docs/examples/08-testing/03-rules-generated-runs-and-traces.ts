// Rules, generated runs and traces

// [!region full]
import assert from "node:assert/strict";
import { Schema } from "effect";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "flow-state";
import {
  print,
  propertyTest,
  PropertyTestFailed,
  ruleCoverage,
  samplesOf,
  Story,
  StoryFailed,
  traceView,
} from "flow-state/testing";

// Prose: TBD

// Example: a machine with a rule that must always hold
export const Meter = definition({
  id: "Docs/RuledMeter",
  states: ["IDLE"],
  events: { Tick: {}, Drop: {} },
  memory: { count: Flow.initial(Schema.Number, 0) },
});

export const MeterMachine = machine(Meter, ({ S }) => ({
  default: S.IDLE,
  states: {
    IDLE: {
      on: {
        Tick: { updateMemory: ({ memory }) => ({ count: memory.count + 1 }) },
        Drop: { updateMemory: ({ memory }) => ({ count: memory.count - 1 }) },
      },
    },
  },
})).rules(() => ({
  invariants: {
    NeverNegative: ({ memory }) => memory.count >= 0,
  },
  turns: {},
}));

export const meter = actorRef(MeterMachine, "meter");

export const meterSetup = runtimeSetup({
  app: app({ id: "meter", machines: { meter: MeterMachine } }),
});

const meterStory = (id: string) =>
  Story.app(meterSetup, { id, fixtures: [], runRules: [] }).ensure(meter);

// Prose: TBD

// Example: a Story fails when a rule breaks, unless it expects the break
const drops = meterStory("meter/drops").send(meter, Meter.E.Drop());

export const dropsExpected = meterStory("meter/drops-expected")
  .rules({ expectBroken: [MeterMachine.rules.NeverNegative] })
  .send(meter, Meter.E.Drop());

// Example: check which of them is judged a failure
await assert.rejects(drops.run(), StoryFailed);

await dropsExpected.run();

// Prose: TBD

// Example: read which rules a set of runs exercised
export const ticks = meterStory("meter/ticks")
  .send(meter, Meter.E.Tick())
  .send(meter, Meter.E.Tick())
  .checkpoint("ticked");

// Example: check the rule was exercised
const ticked = await ticks.run();
const coverage = ruleCoverage([ticked]);

assert.equal(coverage.exercised, coverage.total);

assert.ok(coverage.total > 0);

// Prose: TBD

// Example: say what a person can do, and draw runs from it by seed
export const samples = samplesOf({
  id: "meter",
  story: Story.app(meterSetup, { id: "meter/samples", fixtures: [], runRules: [] }),
  names: { setup: "meterSetup", fixtures: [] },
  actors: { meter },
  servers: {},
  failures: [],
  landedFailures: [],
  controls: [],
  values: { tick: Meter.E.Tick() },
  steps: (story) => story.ensure(meter).send(meter, Meter.E.Tick()),
});

// Example: check every seed passes, and that a broken sample is found
const generated = await propertyTest(samples, {
  profile: "usual",
  properties: [],
  seeds: [1, 2, 3],
});

assert.equal(generated.completedRuns, 3);

export const dropSamples = samplesOf({
  id: "meter-drops",
  story: Story.app(meterSetup, { id: "meter/drop-samples", fixtures: [], runRules: [] }),
  names: { setup: "meterSetup", fixtures: [] },
  actors: { meter },
  servers: {},
  failures: [],
  landedFailures: [],
  controls: [],
  values: {},
  steps: (story) => story.ensure(meter).send(meter, Meter.E.Drop()),
});

await assert.rejects(
  propertyTest(dropSamples, { profile: "usual", properties: [], seeds: [1] }),
  PropertyTestFailed,
);

// Prose: TBD

// Example: print a run as Story code to paste, and read it as data
const printed = print(samples, "meter/printed", ticks.steps);

assert.match(printed, /Story\.app\(meterSetup/u);

assert.match(printed, /\.send\(meter/u);

const view = traceView(ticked);

assert.ok(view.events.some((event) => event.kind === "published"));
// [!endregion full]
