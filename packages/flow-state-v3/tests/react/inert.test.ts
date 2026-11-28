import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Evidence } from "../../src/host/internals.ts";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../../src/index.ts";
import { Story } from "../../src/host/testing/index.ts";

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

const measureScheduling = (run: () => void) => {
  /* oxlint-disable flow-state/no-timers -- temporarily wraps global scheduling hooks to prove construct() registers zero timers or tasks */
  const orig = {
    setTimeout: globalThis.setTimeout,
    setInterval: globalThis.setInterval,
    setImmediate: globalThis.setImmediate,
    queueMicrotask: globalThis.queueMicrotask,
    // oxlint-disable-next-line typescript/unbound-method -- captures prototype method to restore cleanly and forward with receiver
    postMessage: MessagePort.prototype.postMessage,
  };

  let calls = 0;

  globalThis.setTimeout = Object.assign((...args: Parameters<typeof setTimeout>) => {
    calls += 1;

    return orig.setTimeout(...args);
  }, orig.setTimeout);
  globalThis.setInterval = Object.assign((...args: Parameters<typeof setInterval>) => {
    calls += 1;

    return orig.setInterval(...args);
  }, orig.setInterval);
  globalThis.setImmediate = Object.assign((...args: Parameters<typeof setImmediate>) => {
    calls += 1;

    return orig.setImmediate(...args);
  }, orig.setImmediate);
  globalThis.queueMicrotask = (fn: VoidFunction) => {
    calls += 1;
    orig.queueMicrotask(fn);
  };

  MessagePort.prototype.postMessage = new Proxy(orig.postMessage, {
    apply: (target, thisArg, argArray) => {
      calls += 1;

      return target.call(thisArg, argArray[0], argArray[1]);
    },
  });

  try {
    run();
  } finally {
    globalThis.setTimeout = orig.setTimeout;
    globalThis.setInterval = orig.setInterval;
    globalThis.setImmediate = orig.setImmediate;
    globalThis.queueMicrotask = orig.queueMicrotask;
    MessagePort.prototype.postMessage = orig.postMessage;
  }
  /* oxlint-enable flow-state/no-timers */

  return calls;
};

describe("a constructed Runtime starts nothing (React O1, binding condition 1)", () => {
  it("React O1: construct() schedules no timer, task or microtask, so a Runtime a discarded render built leaves nothing running", () => {
    const setup = runtimeSetup({ app: tallies });

    const count = measureScheduling(() => {
      for (let n = 0; n < 100; n++) setup.construct();
    });

    expect(count).toBe(0);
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
      await new Promise<void>((resolve) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          channel.port1.close();
          channel.port2.close();
          resolve();
        };

        channel.port2.postMessage(undefined);
      });
    }

    expect(collected.count).toBe(100);
  });

  it("React O1: a constructed Runtime never readied is disposed with nothing to close, and its dispose still ends", async () => {
    const runtime = runtimeSetup({ app: tallies }).construct();
    const dropped = runtimeSetup({ app: tallies }).construct();

    const count = measureScheduling(() => {
      void dropped;
    });

    try {
      expect(count).toBe(0);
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
      runRules: [],
    })
      .ensure(tally)
      .send(tally, Tally.E.Bump())
      .detach(tally)
      .ensure(tally)
      .advance("1 second")
      .checkpoint("after")
      .run();

    expect([...run.checkpoints.after.published.values()].map((s) => s.memory)).toEqual([
      { count: 1 },
    ]);
    expect(run.evidence.filter(Evidence.$is("Incarnated"))).toHaveLength(1);
    expect(run.evidence.filter(Evidence.$is("Finished"))).toEqual([]);
  });
});
