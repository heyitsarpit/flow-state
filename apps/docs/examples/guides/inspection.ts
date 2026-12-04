// Inspection guide
// [!region full]
import assert from "node:assert/strict";
import { Effect, Result, Schema } from "effect";
import { actorRef, app, definition, machine, runtimeSetup } from "flow-state";
import { attachInspector, inspect, render, trace } from "flow-state/inspect";
import { bankSetup, Deposit, depositActor } from "../bank/index.ts";
import { dismissesUnsure, lostDeposit } from "../bank/parts/stories.ts";
import { Story } from "flow-state/testing";

// [!region promise-adapter]
export class InspectionFailed extends Schema.TaggedError<InspectionFailed>()("InspectionFailed", {
  message: Schema.String,
}) {}

// FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: inspect, drain, dispose and Story.run return Promises
const settled = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (error) => new InspectionFailed({ message: String(error) }),
  });
// [!endregion promise-adapter]

// [!region static-inspect]
// The Bank has inline function guards, which static inspection skips (TypeFactsUnavailable),
// so this section inspects a small guard-free Lamp app instead.
export const Lamp = definition({
  id: "Guide/Lamp",
  states: ["OFF", "ON"],
  events: { Flip: {} },
  memory: {},
});

export const LampMachine = machine(Lamp, ({ S }) => ({
  default: S.OFF,
  states: { OFF: { on: { Flip: S.ON } }, ON: { on: { Flip: S.OFF } } },
}));

const lampApp = app({ id: "guide/lamp", machines: { lamp: LampMachine } });

const describeApp = settled(() => inspect(lampApp)).pipe(
  Effect.map((model) => render(model, "text")), // [!code hl]
);
// [!endregion static-inspect]

// [!region runtime-cut]
const stuckWrites = Effect.gen(function* () {
  const runtime = bankSetup.construct();
  yield* runtime.ready();
  runtime.ensureActor(depositActor).send(Deposit.E.Send({ cents: 500 }));

  const cut = inspect(runtime); // [!code hl]
  yield* runtime.dispose();

  return cut;
});
// [!endregion runtime-cut]

// [!region inspector-buffer]
const recordTurns = Effect.gen(function* () {
  const runtime = bankSetup.construct();
  const buffer = attachInspector(runtime, { capacity: 128 }); // [!code hl]
  yield* runtime.ready();
  runtime.ensureActor(depositActor).send(Deposit.E.Send({ cents: 500 }));

  yield* settled(() => buffer.drain());
  const records = buffer.snapshot().records; // [!code hl]
  yield* settled(() => buffer.dispose());
  yield* runtime.dispose();

  return records;
});
// [!endregion inspector-buffer]

// [!region trace-compare]
const compareRuns = Effect.gen(function* () {
  const lost = yield* settled(() => lostDeposit.run());
  const dismissed = yield* settled(() => dismissesUnsure.run());

  const bytes = trace.export(lost.trace); // [!code hl]
  const reloaded = trace.import(bytes);
  const summary = trace.summary(lost.trace);
  const sections = trace.sections(lost.trace);
  const compared = trace.compare(lost.trace, dismissed.trace);

  return { reloaded, summary, sections, compared };
});
// [!endregion trace-compare]

// [!region trace-coverage]
const lampActor = actorRef(LampMachine, "main");

const lampStory = Story.app(runtimeSetup({ app: lampApp }), {
  id: "guide/lamp",
  fixtures: [],
  runRules: [],
})
  .ensure(lampActor)
  .send(lampActor, Lamp.E.Flip())
  .checkpoint("on");

const lampCoverage = Effect.gen(function* () {
  const model = yield* settled(() => inspect(lampApp));
  const run = yield* settled(() => lampStory.run());

  return trace.coverage(model, [run.trace]);
});
// [!endregion trace-coverage]
// [!endregion full]

export const proveInspection = Effect.gen(function* () {
  assert.ok((yield* describeApp).includes("Guide/Lamp"));
  assert.equal((yield* stuckWrites).lifecycle, "Open");
  assert.ok((yield* recordTurns).length > 0);

  const compared = yield* compareRuns;
  assert.ok(compared.reloaded.events.length > 0);
  assert.equal(compared.summary.outcome, "completed");
  assert.ok(compared.sections.transitions.length > 0);
  assert.ok(Result.isSuccess(compared.compared));

  assert.ok((yield* lampCoverage).transitions.length > 0);
});
