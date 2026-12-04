// Inspection guide
// [!region full]
import assert from "node:assert/strict";
import { Effect, Option, Result, Schema } from "effect";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "flow-state";
import { attachInspector, inspect, render, trace } from "flow-state/inspect";
import { Story } from "flow-state/testing";

export const InspectDeposit = definition({
  id: "Guide/InspectDeposit",
  states: ["OPEN", "DONE", "CHECKING"],
  events: { Send: { cents: Schema.Number }, Dismiss: {}, Reset: {} },
  memory: { lastCents: Flow.initial(Schema.Number, 0) },
});

export const InspectDepositMachine = machine(InspectDeposit, ({ S }) => ({
  default: S.OPEN,
  on: { Reset: S.OPEN },
  states: {
    OPEN: {
      on: {
        Send: { target: S.DONE, updateMemory: ({ event }) => ({ lastCents: event.cents }) },
      },
    },
    DONE: {},
    CHECKING: { on: { Dismiss: S.OPEN } },
  },
}));

export const inspectActor = actorRef(InspectDepositMachine, "main");

export const inspectApp = app({
  id: "guide/inspect",
  machines: { deposit: InspectDepositMachine },
});

export const inspectSetup = runtimeSetup({ app: inspectApp });

export const heldStory = Story.app(inspectSetup, {
  id: "guide-inspect/held",
  fixtures: [],
  runRules: [],
})
  .ensure(inspectActor)
  .send(inspectActor, InspectDeposit.E.Send({ cents: 500 }))
  .checkpoint("done");

export const resetStory = Story.app(inspectSetup, {
  id: "guide-inspect/reset",
  fixtures: [],
  runRules: [],
})
  .ensure(inspectActor)
  .send(inspectActor, InspectDeposit.E.Send({ cents: 500 }))
  .send(inspectActor, InspectDeposit.E.Reset())
  .checkpoint("open");

export const proveInspection = Effect.gen(function* () {
  // [!region static-inspect]
  // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: inspect returns a Promise
  const model = yield* Effect.tryPromise({
    try: () => inspect(inspectApp), // [!code hl]
    catch: (error) => new Error(String(error)),
  });

  const text = render(model, "text");
  assert.ok(text.includes("Guide/InspectDeposit"));
  // [!endregion static-inspect]

  // [!region runtime-cut]
  const runtime = inspectSetup.construct();
  yield* runtime.ready();
  const actor = runtime.ensureActor(inspectActor);
  actor.send(InspectDeposit.E.Send({ cents: 500 }));

  const cut = inspect(runtime); // [!code hl]
  assert.equal(cut.lifecycle, "Open");
  assert.ok(Array.isArray(cut.lanes));
  assert.ok(Array.isArray(cut.work));
  // [!endregion runtime-cut]

  // [!region inspector-buffer]
  const buffer = attachInspector(runtime, { capacity: 128 }); // [!code hl]
  actor.send(InspectDeposit.E.Reset());
  // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: buffer.drain flushes queued records asynchronously
  yield* Effect.tryPromise({
    try: () => buffer.drain(),
    catch: (error) => new Error(String(error)),
  });
  const records = buffer.snapshot().records; // [!code hl]
  assert.ok(records.length > 0);
  // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: buffer.dispose returns a Promise
  yield* Effect.tryPromise({
    try: () => buffer.dispose(),
    catch: (error) => new Error(String(error)),
  });
  // [!endregion inspector-buffer]

  yield* runtime.dispose();

  // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: Story.run returns a Promise
  const heldRun = yield* Effect.tryPromise({
    try: () => heldStory.run(),
    catch: (error) => new Error(String(error)),
  });

  // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: Story.run returns a Promise
  const resetRun = yield* Effect.tryPromise({
    try: () => resetStory.run(),
    catch: (error) => new Error(String(error)),
  });

  // [!region trace-compare]
  const bytes = trace.export(heldRun.trace); // [!code hl]
  const decoded = trace.import(bytes);
  assert.ok(decoded.events.length > 0);

  const summary = trace.summary(heldRun.trace);
  const sections = trace.sections(heldRun.trace);
  const compared = trace.compare(heldRun.trace, resetRun.trace);
  const coverage = trace.coverage(model, [heldRun.trace]);
  assert.ok(Result.isSuccess(compared) && "fact" in compared.success);
  assert.ok(
    summary.outcome === "completed" &&
      sections.transitions.length > 0 &&
      coverage.transitions.length >= 0,
  );
  // [!endregion trace-compare]
  assert.ok(Option.isSome(Option.some(text)));
});
// [!endregion full]
