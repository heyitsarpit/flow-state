// The flow command line

// [!region full]
import assert from "node:assert/strict";
import { Schema } from "effect";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "flow-state";
import { defineConfig, Story } from "flow-state/testing";

// Prose: TBD

// Example: an app and a Story the command line can find
export const Counter = definition({
  id: "Docs/CliCounter",
  states: ["IDLE"],
  events: { Add: { by: Schema.Number } },
  memory: { total: Flow.initial(Schema.Number, 0) },
});

export const CounterMachine = machine(Counter, ({ S }) => ({
  default: S.IDLE,
  states: {
    IDLE: {
      on: { Add: { updateMemory: ({ memory, event }) => ({ total: memory.total + event.by }) } },
    },
  },
}));

export const counter = actorRef(CounterMachine, "counter");
export const counterApp = app({ id: "counter", machines: { counter: CounterMachine } });

export const addsUp = Story.app(runtimeSetup({ app: counterApp }), {
  id: "counter/adds-up",
  fixtures: [],
  runRules: [],
})
  .ensure(counter)
  .send(counter, Counter.E.Add({ by: 2 }))
  .checkpoint("added");

// Prose: TBD

// Example: flow.config.ts, the project's apps and where their Stories are
export const config = defineConfig({
  apps: [{ app: counterApp, stories: ["stories/*.ts"] }],
});

assert.equal(config.apps[0]?.app.id, "counter");

// Prose: TBD

// Example: check every app in the config
// flow check
// flow check --app counter --format json

// Prose: TBD

// Example: explain a code, a machine or a state's handling of an event
// flow explain SchemaValidation
// flow explain Docs/CliCounter
// flow explain Docs/CliCounter IDLE Add

// Prose: TBD

// Example: print an app's structure as text, JSON or Mermaid
// flow graph --app counter
// flow graph --app counter --format mermaid

// Prose: TBD

// Example: list, describe and run Stories
// flow story list
// flow story describe counter/adds-up
// flow story run counter/adds-up

// Prose: TBD

// Example: print a Story's trace, narrowed to a step, an actor or its issues
// flow trace counter/adds-up
// flow trace counter/adds-up --step 2
// flow trace counter/adds-up --actor counter --format json
// flow trace counter/adds-up --issues
// [!endregion full]
