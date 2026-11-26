import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { Effect, Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../../../src/index.ts";
import { Story } from "../../../src/host/testing/index.ts";

// The binding's first condition (React O1, O3): render is inert, the Runtime included. A Provider
// may construct its Runtime in a render React discards, so `construct()` must start nothing a
// dropped Runtime leaves running: no timer, no task, nothing reachable. These hold today (guards);
// `react-binding.test.ts` and browser DOM suites build on them.

const Tally = definition({
  id: "Inert/Tally",
  states: ["COUNTING"],
  events: { Bump: {} },
  memory: { count: Flow.initial(Schema.Number, 0) },
});

const TallyMachine = machine(Tally, ({ S }) => ({
  default: S.COUNTING,
  on: { Bump: { updateMemory: ({ memory }) => ({ count: memory.count + 1 }) } },
}));

const tallies = app({ id: "inert", machines: { tally: TallyMachine } });
const tally = actorRef(TallyMachine, "t");

const scheduled = () => {
  const spies = [
    vi.spyOn(globalThis, "setTimeout"),
    vi.spyOn(globalThis, "setInterval"),
    vi.spyOn(globalThis, "setImmediate"),
    vi.spyOn(globalThis, "queueMicrotask"),
    vi.spyOn(MessagePort.prototype, "postMessage"),
  ];

  return () => spies.reduce((n, spy) => n + spy.mock.calls.length, 0);
};

afterEach(() => void vi.restoreAllMocks());

describe("a constructed Runtime starts nothing (React O1, binding condition 1)", () => {
  it("React O1: construct() schedules no timer, task or microtask, so a Runtime a discarded render built leaves nothing running", () => {
    const setup = runtimeSetup({ app: tallies });
    const count = scheduled();

    for (let n = 0; n < 100; n++) setup.construct();

    expect(count()).toBe(0);
  });

  it("React O1: a hundred constructed Runtimes, dropped unreadied, are all collected: nothing of theirs stays reachable", async () => {
    setFlagsFromString("--expose-gc");
    // SAFETY: the flag above makes `gc` a global of a new context.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the collector's handle, exposed by the flag
    const gc = runInNewContext("gc") as () => void;
    const setup = runtimeSetup({ app: tallies });
    const collected = { count: 0 };
    const registry = new FinalizationRegistry(() => void (collected.count += 1));

    for (let n = 0; n < 100; n++) registry.register(setup.construct(), n);

    for (let round = 0; round < 10 && collected.count < 100; round++) {
      gc();
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    expect(collected.count).toBe(100);
  });

  it("React O1: a constructed Runtime never readied is disposed with nothing to close, and its dispose still ends", async () => {
    const runtime = runtimeSetup({ app: tallies }).construct();
    const count = scheduled();
    const dropped = runtimeSetup({ app: tallies }).construct();

    try {
      expect(count()).toBe(0);
      await Effect.runPromise(dropped.dispose());
      await Effect.runPromise(runtime.ready());
      runtime.ensureActor(tally).send(Tally.E.Bump());
    } finally {
      await Effect.runPromise(runtime.dispose());
    }
  });
});

describe("Strict Mode's effect, cleanup, effect is attach, detach, attach (React O3, binding condition 4)", () => {
  it("React O3: an attach, a detach and an attach in one task keep one incarnation: the grace alarm is set and cleared, nothing ends", async () => {
    const run = await Story.app(runtimeSetup({ app: tallies }), {
      id: "inert/strict-mode",
      fixtures: [],
    })
      .ensure(tally)
      .send(tally, Tally.E.Bump())
      .detach(tally)
      .ensure(tally)
      .advance("1 second")
      .checkpoint("after")
      .run();

    // Not persisted: a new incarnation after an end would count from 0 again and emit another Incarnated.
    expect([...run.checkpoints.after.published.values()].map((s) => s.memory)).toEqual([
      { count: 1 },
    ]);
    expect(run.evidence.filter((e) => e._tag === "Incarnated")).toHaveLength(1);
    expect(run.evidence.filter((e) => e._tag === "Finished")).toEqual([]);
  });
});
