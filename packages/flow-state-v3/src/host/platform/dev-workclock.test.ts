import { Context, Duration, Effect, Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { RuntimeDefaults } from "../../core/defaults.ts";
import { attachInspector } from "../inspect.ts";
import { Evidence } from "../internals.ts";
import { Host } from "../host.ts";
import { browserPlatform, devPlatform } from "./browser.ts";
import { buildRuntime } from "../runtime.ts";
import { Fake } from "../testing/index.ts";
import { actorRef, app, definition, Flow, machine } from "../../index.ts";

const pauseMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const Slow = definition({
  id: "DevClock/Slow",
  persist: true,
  states: ["IDLE"],
  events: { Burn: { ms: Schema.Number } },
  memory: { runs: Flow.initial(Schema.Number, 0) },
});

const SlowMachine = machine(Slow, ({ S }) => ({
  default: S.IDLE,
  on: {
    Burn: {
      updateMemory: ({ event, memory }) => {
        const until = performance.now() + event.ms;

        while (performance.now() < until) {
          // Synchronous turn work exceeding RuntimeDefaults.slowWorkBudget (16 ms).
        }

        return { runs: memory.runs + 1 };
      },
    },
  },
}));

const slowRef = actorRef(SlowMachine, "s");

describe("a dev host work clock fires SlowWork outside tests (Diagnostics R11, I11)", () => {
  it("Diagnostics R11: devPlatform supplies a live monotonic workClock so slow turns emit SlowWork with real timing while browserPlatform emits none", async () => {
    const platform = devPlatform();

    expect(Option.isSome(Context.get(platform, Host).workClock)).toBe(true);
    expect(Option.isNone(Context.get(browserPlatform(), Host).workClock)).toBe(true);

    const budget = Duration.toMillis(RuntimeDefaults.slowWorkBudget) + 6;
    const devSeen: Array<Evidence> = [];

    const { runtime: devRuntime } = buildRuntime(
      { app: app({ id: "dev-slow", machines: { slow: SlowMachine } }) },
      platform,
      () => undefined,
      Option.none(),
    );

    attachInspector(devRuntime, (e) => void devSeen.push(e));

    try {
      await Effect.runPromise(devRuntime.ready());
      devRuntime.ensureActor(slowRef).send(Slow.E.Burn({ ms: budget }));
      await pauseMs(25);
    } finally {
      await Effect.runPromise(devRuntime.dispose());
    }

    const slowTurn = devSeen.filter(Evidence.$is("SlowWork")).filter((e) => e.work === "turn");
    expect(slowTurn.length).toBeGreaterThanOrEqual(1);
    expect(slowTurn[0] !== undefined && slowTurn[0].ms > slowTurn[0].budgetMs).toBe(true);

    // Negative guard: browserPlatform emits zero SlowWork for the identical slow turn.
    const prodSeen: Array<Evidence> = [];

    const { runtime: prodRuntime } = buildRuntime(
      { app: app({ id: "prod-slow", machines: { slow: SlowMachine } }) },
      browserPlatform(),
      () => undefined,
      Option.none(),
    );

    attachInspector(prodRuntime, (e) => void prodSeen.push(e));

    try {
      await Effect.runPromise(prodRuntime.ready());
      prodRuntime.ensureActor(slowRef).send(Slow.E.Burn({ ms: budget }));
      await pauseMs(25);
    } finally {
      await Effect.runPromise(prodRuntime.dispose());
    }

    expect(prodSeen.filter(Evidence.$is("SlowWork"))).toEqual([]);
  });

  it("Diagnostics R11, I11: devPlatform also records SlowWork for a capture step exceeding the slow-work budget", async () => {
    const basePlatform = devPlatform();
    const baseHost = Context.get(basePlatform, Host);
    let nowMs = 0;

    const steppedHost = Host.of({
      ...baseHost,
      workClock: Option.some(() => {
        nowMs += Duration.toMillis(RuntimeDefaults.slowWorkBudget) + 8;

        return nowMs;
      }),
    });

    const timedPlatform = Context.add(basePlatform, Host, steppedHost);

    const seen: Array<Evidence> = [];

    const { runtime } = buildRuntime(
      {
        app: app({ id: "dev-slow-capture", machines: { slow: SlowMachine } }),
        scope: "s",
        persistence: { captureMs: 0 },
        services: Fake.storage.layer(),
      },
      timedPlatform,
      () => undefined,
      Option.none(),
    );

    attachInspector(runtime, (e) => void seen.push(e));

    try {
      await Effect.runPromise(runtime.ready());
      runtime.ensureActor(slowRef).send(Slow.E.Burn({ ms: 0 }));
      await pauseMs(25);
    } finally {
      await Effect.runPromise(runtime.dispose());
    }

    expect(seen.some((e) => Evidence.$is("SlowWork")(e) && e.work === "capture")).toBe(true);
  });
});
