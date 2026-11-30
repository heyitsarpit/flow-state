// FlowError and Diagnostic

// Prose: TBD

import assert from "node:assert/strict";
import { Effect, Layer, Result, Schema } from "effect";
import {
  app,
  definition,
  Diagnostic,
  FlowError,
  Flow,
  machine,
  render,
  renderAll,
  runtimeSetup,
} from "flow-state";

// Prose: TBD

// Example: catch the FlowError a call raises, and print it safely
// every code, its class and its reasons: errors.md
export const Counter = definition({
  id: "Docs/ErrorCounter",
  states: ["IDLE"],
  events: { Add: { by: Schema.Number } },
  memory: { total: Flow.initial(Schema.Number, 0) },
});

export const CounterMachine = machine(Counter, ({ S }) => ({
  default: S.IDLE,
  states: { IDLE: {} },
}));

// @ts-expect-error a string is not a number, and an untyped caller is refused at run time too
const refused = Result.try(() => Counter.E.Add({ by: "two" }));

assert.ok(Result.isFailure(refused));

assert.ok(refused.failure instanceof FlowError);

assert.ok(refused.failure.diagnostics.every((diagnostic) => diagnostic instanceof Diagnostic));

assert.ok(renderAll(refused.failure, "terse").includes(refused.failure.code));

// Prose: TBD

// Example: read a failure at the boundary of a Runtime
export const bootFails = Effect.gen(function* () {
  const setup = runtimeSetup({
    app: app({ id: "counter", machines: { counter: CounterMachine } }),
    services: Layer.effectDiscard(Effect.fail("no database")),
  });

  const error = yield* Effect.flip(setup.construct().ready());

  assert.ok(error instanceof FlowError);
  assert.equal(error.code, "Defect");
  assert.equal(error.diagnostics[0].classification, "Defect");
  assert.match(render(error.diagnostics[0], "terse"), /Defect/u);
});
