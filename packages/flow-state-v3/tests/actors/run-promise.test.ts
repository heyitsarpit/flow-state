import assert from "node:assert/strict";
import { Cause, Context, Effect, Layer, Option, Schema } from "effect";
import { describe, it } from "vite-plus/test";
import {
  app,
  definition,
  deny,
  Flow,
  FlowError,
  machine,
  Outcome,
  runtimeSetup,
  transaction,
} from "../../src/index.ts";

// runtime.runPromise over the public route (Actors R22, R27; Diagnostics R8, O3; Operations R9,
// I17): it runs an Effect with the app's services, refuses after dispose, and an aborted signal or
// the Runtime's disposal interrupts what it runs, its rejection keeping the whole Cause.

class Bell extends Context.Service<
  Bell,
  { readonly ring: (tone: string) => Effect.Effect<string> }
>()("flow-state-v3/tests/actors/run-promise/Bell") {}

const ring = transaction({
  id: "Test/ring",
  input: { tone: Schema.String.check(Schema.isNonEmpty()) },
  key: [],
  concurrency: "reject",
  services: [Bell],
  commit: (input) =>
    Effect.flatMap(Effect.service(Bell), (bell) => bell.ring(input.tone)).pipe(
      Effect.catch((e) => Outcome.unknown(e)),
    ),
});

const Door = definition({
  id: "Test/Door",
  states: ["SHUT", "OPEN", "GONE"],
  events: { Push: {}, Name: { label: Schema.String }, Ring: { tone: Schema.String } },
  internalEvents: { Rang: {}, RingNotSent: { why: Schema.String }, RingUnsure: Flow.uncertain({}) },
  memory: { label: Flow.initial(Schema.String, ""), notSent: Flow.initial(Schema.String, "") },
  operations: ({ E }) => ({
    ring: ring.outcomes({
      success: E.Rang,
      failure: {},
      notSent: E.RingNotSent.from((e) => ({ why: e._tag })),
      unknown: E.RingUnsure,
    }),
  }),
});

const DoorMachine = machine(Door, ({ S, O }) => ({
  default: S.SHUT,
  on: {
    Name: { updateMemory: ({ event }) => ({ label: event.label }) },
    Ring: {
      actions: [
        O.ring.commit(({ event }) => ({
          tone: event.tone,
        })),
      ],
    },
    Rang: {},
    RingUnsure: {},
    RingNotSent: { updateMemory: ({ event }) => ({ notSent: event.why }) },
  },
  states: {
    SHUT: { on: { Push: { target: S.OPEN } } },
    OPEN: {
      on: {
        Push: [
          { guard: [({ memory }) => memory.label !== "stuck" || deny("Stuck")], target: S.GONE },
        ],
      },
    },
  },
}));

const bellFor = (rings: Array<string>) =>
  Layer.succeed(Bell, Bell.of({ ring: (tone) => Effect.sync(() => (rings.push(tone), tone)) }));

const bell = bellFor([]);

const doors = app({ id: "test", machines: { door: DoorMachine } });

const ready = (services: Layer.Layer<Bell> = bell) => {
  const runtime = runtimeSetup({ app: doors, services }).construct();
  Effect.runSync(runtime.ready());

  return runtime;
};

// A FlowError's code, or none for anything else.
// FLOW_STATE_ALLOW_UNKNOWN: whatever a call rejected or failed with.
const codeOf = (e: unknown) => (e instanceof FlowError ? Option.some(e.code) : Option.none());

// The whole Cause a FlowError keeps, printed.
// FLOW_STATE_ALLOW_UNKNOWN: whatever a call rejected or failed with.
const causeOf = (e: unknown) =>
  e instanceof FlowError && Cause.isCause(e.cause) ? Cause.pretty(e.cause) : "";

// What a promise rejected with.
// FLOW_STATE_ALLOW_UNKNOWN: whatever a promise rejected with.
const rejection = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (e: unknown) => e,
  );

// Whether a promise settles within a hundred of the Runtime's tasks: an Effect the signal never
// reaches runs on, and the row fails on its assertion, not its time limit.
const settlesSoon = async (promise: Promise<unknown>) => {
  const seen = { settled: false };

  void promise.finally(() => {
    seen.settled = true;
  });

  for (let n = 0; n < 100 && !seen.settled; n += 1) await Effect.runPromise(Effect.yieldNow);

  return seen.settled;
};

describe("runtime.runPromise (Actors R27, R22; Diagnostics R8)", () => {
  it("Actors R27: runPromise runs an Effect with the app's installed services", async () => {
    const rings: Array<string> = [];
    const runtime = ready(bellFor(rings));

    const rang = await runtime.runPromise(
      Effect.flatMap(Effect.service(Bell), (b) => b.ring("ding")),
    );

    assert.equal(rang, "ding");
    assert.deepStrictEqual(rings, ["ding"]);
  });

  it("Actors R4, R27: runPromise before ready rejects RuntimeNotReady and runs nothing", async () => {
    const rings: Array<string> = [];
    const runtime = runtimeSetup({ app: doors, services: bellFor(rings) }).construct();

    const refused = await rejection(
      runtime.runPromise(Effect.flatMap(Effect.service(Bell), (b) => b.ring("ding"))),
    );

    assert.deepStrictEqual(codeOf(refused), Option.some("RuntimeNotReady"));
    assert.deepStrictEqual(rings, []);
  });

  it("Actors R22, R27: runPromise rejects RuntimeDisposed once disposal has started, and runs nothing", async () => {
    const rings: Array<string> = [];
    const runtime = ready(bellFor(rings));
    await Effect.runPromise(runtime.dispose());

    const refused = await rejection(
      runtime.runPromise(Effect.flatMap(Effect.service(Bell), (b) => b.ring("ding"))),
    );

    assert.deepStrictEqual(codeOf(refused), Option.some("RuntimeDisposed"));
    assert.deepStrictEqual(rings, []);
  });

  it("Actors R27, Diagnostics R8: a failed Effect rejects with a FlowError coded RunFailed that keeps its whole Cause", async () => {
    const runtime = ready();
    const failed = await rejection(runtime.runPromise(Effect.fail("the line is busy")));

    assert.ok(failed instanceof FlowError);
    assert.equal(failed.code, "RunFailed");
    assert.equal(failed.diagnostics[0].classification, "Failure");
    assert.ok(causeOf(failed).includes("the line is busy"));
  });

  it("Actors R27, Diagnostics R8: aborting the signal interrupts the Effect, and the rejection keeps its Interruption Cause", async () => {
    const runtime = ready();
    const abort = new AbortController();
    const hungUp: Array<string> = [];

    const running = rejection(
      runtime.runPromise(
        Effect.onInterrupt(Effect.never, () => Effect.sync(() => void hungUp.push("hung up"))),
        { signal: abort.signal },
      ),
    );

    abort.abort();
    assert.ok(await settlesSoon(running), "the aborted Effect ran on");
    const interrupted = await running;

    assert.ok(interrupted instanceof FlowError);
    assert.equal(interrupted.code, "RunFailed");
    assert.equal(interrupted.diagnostics[0].classification, "Interruption");
    assert.deepStrictEqual(hungUp, ["hung up"]);
  });

  it("Actors R22, R27: an Effect runPromise is running is interrupted by the Runtime's disposal, and rejects RunFailed", async () => {
    const runtime = ready();
    const running = rejection(runtime.runPromise(Effect.never));
    await Effect.runPromise(runtime.dispose());
    const interrupted = await running;

    assert.deepStrictEqual(codeOf(interrupted), Option.some("RunFailed"));
  });
});

describe("runPromise across cleanup (Operations R9, I17; Diagnostics O3)", () => {
  it("Diagnostics O3, Operations I17: an aborted Effect whose interrupt cleanup dies keeps the cancellation primary and the cleanup after it, each classed from its own Cause, the interrupt and the die both kept", async () => {
    const runtime = ready();
    const abort = new AbortController();

    const running = rejection(
      runtime.runPromise(
        Effect.onInterrupt(Effect.never, () => Effect.die("the hang-up threw")),
        { signal: abort.signal },
      ),
    );

    abort.abort();
    assert.ok(await settlesSoon(running), "the aborted Effect ran on");
    const failed = await running;

    assert.ok(failed instanceof FlowError);
    assert.deepStrictEqual(
      failed.diagnostics.map((d) => d.classification),
      ["Interruption", "Defect"],
    );
    assert.equal(failed.diagnostics[1]?.code, "CleanupFailed");
    assert.ok(Cause.isCause(failed.cause) && Cause.hasInterrupts(failed.cause));
    assert.ok(causeOf(failed).includes("the hang-up threw"));
  });
});
