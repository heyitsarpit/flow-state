import { existsSync, readFileSync } from "node:fs";
import { Context, Duration, Effect, Layer, Option, Predicate, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { account, bankSetup } from "../../../fixtures/transfers/app.ts";
import { Transfers } from "../../../fixtures/transfers/machines/transfers.ts";
import { Bank } from "../../../fixtures/transfers/server/bank.ts";
import { BankFakeCleanupThrows } from "../../../fixtures/transfers/server/layer.ts";
import { BankApi } from "../../../fixtures/transfers/services.ts";
import { RuntimeDefaults } from "../../../src/core/defaults.ts";
import { attachInspector, type Evidence } from "../../../src/host/inspect.ts";
import * as Internals from "../../../src/host/internals.ts";
import { Host } from "../../../src/host/host.ts";
import * as BrowserPlatform from "../../../src/host/platform/browser.ts";
import { buildRuntime } from "../../../src/host/runtime.ts";
import { Fake, Story } from "../../../src/host/testing/index.ts";
import { actorRef, app, definition, Flow, machine } from "../../../src/index.ts";

const PACKAGE = new URL("../../../", import.meta.url);

// 1. Diagnostics R11: a dev host work clock makes SlowWork fire outside synthetic test clocks for
//    both turns and persisted captures, while the production browserPlatform emits no SlowWork.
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
          // Real synchronous turn work exceeding RuntimeDefaults.slowWorkBudget (16 ms).
        }

        return { runs: memory.runs + 1 };
      },
    },
  },
}));

const slowRef = actorRef(SlowMachine, "s");

describe("a dev host work clock fires SlowWork outside tests (Diagnostics R11, I11)", () => {
  it("Diagnostics R11: devPlatform supplies a live monotonic workClock so slow turns emit SlowWork with real timing while browserPlatform emits none", async () => {
    const devPlatform =
      Predicate.hasProperty(BrowserPlatform, "devPlatform") &&
      Predicate.isFunction(BrowserPlatform.devPlatform)
        ? BrowserPlatform.devPlatform
        : undefined;

    expect(typeof devPlatform).toBe("function");
    const platform = devPlatform!();

    expect(Option.isSome(Context.get(platform, Host).workClock)).toBe(true);
    expect(Option.isNone(Context.get(BrowserPlatform.browserPlatform(), Host).workClock)).toBe(
      true,
    );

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
      await Effect.runPromise(Effect.sleep("30 millis"));
    } finally {
      await Effect.runPromise(devRuntime.dispose());
    }

    const slowTurn = devSeen
      .filter((e): e is Extract<Evidence, { readonly _tag: "SlowWork" }> => e._tag === "SlowWork")
      .filter((e) => e.work === "turn");
    expect(slowTurn.length).toBeGreaterThanOrEqual(1);
    expect(slowTurn[0] !== undefined && slowTurn[0].ms > slowTurn[0].budgetMs).toBe(true);

    // Negative guard: browserPlatform emits zero SlowWork for the identical slow turn.
    const prodSeen: Array<Evidence> = [];
    const { runtime: prodRuntime } = buildRuntime(
      { app: app({ id: "prod-slow", machines: { slow: SlowMachine } }) },
      BrowserPlatform.browserPlatform(),
      () => undefined,
      Option.none(),
    );
    attachInspector(prodRuntime, (e) => void prodSeen.push(e));
    try {
      await Effect.runPromise(prodRuntime.ready());
      prodRuntime.ensureActor(slowRef).send(Slow.E.Burn({ ms: budget }));
      await Effect.runPromise(Effect.sleep("30 millis"));
    } finally {
      await Effect.runPromise(prodRuntime.dispose());
    }
    expect(prodSeen.filter((e) => e._tag === "SlowWork")).toEqual([]);
  });

  it("Diagnostics R11, I11: devPlatform also records SlowWork for a capture step exceeding the slow-work budget", async () => {
    const devPlatform =
      Predicate.hasProperty(BrowserPlatform, "devPlatform") &&
      Predicate.isFunction(BrowserPlatform.devPlatform)
        ? BrowserPlatform.devPlatform
        : undefined;

    expect(typeof devPlatform).toBe("function");

    const basePlatform = devPlatform!();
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
      await Effect.runPromise(Effect.sleep("30 millis"));
    } finally {
      await Effect.runPromise(runtime.dispose());
    }

    expect(seen.some((e) => e._tag === "SlowWork" && e.work === "capture")).toBe(true);
    expect(Internals.Host).toBe(Host);
  });
});

// 2. Actors R23: no ref quarantine; a tab dying without dispose() reports each cleanup failure
//    best-effort on pagehide through the host report, and StoryRun exposes `reports`.
describe("a dying tab reports cleanup failures on pagehide through the host report (Actors R23)", () => {
  it("Actors R23: closeTab with pagehide (hide: true) reports a failing work cleanup through host.report without dispose()", async () => {
    const run = await Story.app(bankSetup, {
      id: "r23/pagehide-close-cleanup-report",
      fixtures: [BankFakeCleanupThrows],
    })
      .ensure(account)
      .world(Bank.transfer.hold())
      .send(account, Transfers.E.Send({ transferId: "t-die", cents: 5 }))
      .closeTab({ inflight: "abort", hide: true })
      .run();

    const reports =
      Predicate.hasProperty(run, "reports") && Array.isArray(run.reports) ? run.reports : undefined;

    expect(Array.isArray(reports)).toBe(true);
    expect(reports?.length).toBeGreaterThanOrEqual(1);
    expect(reports?.map((r) => String(r)).join("\n")).toMatch(/CleanupFailed|cleanup/iu);
  });

  it("Actors R23: reload with pagehide (hide: true) reports a failing cleanup; a crash (hide: false) has no pagehide to report it", async () => {
    const withPagehide = await Story.app(bankSetup, {
      id: "r23/pagehide-reload-cleanup-report",
      fixtures: [BankFakeCleanupThrows],
    })
      .ensure(account)
      .world(Bank.transfer.hold())
      .send(account, Transfers.E.Send({ transferId: "t-reload", cents: 5 }))
      .reload({ inflight: "abort", hide: true })
      .run();

    const withoutPagehide = await Story.app(bankSetup, {
      id: "r23/crash-no-pagehide-report",
      fixtures: [BankFakeCleanupThrows],
    })
      .ensure(account)
      .world(Bank.transfer.hold())
      .send(account, Transfers.E.Send({ transferId: "t-crash", cents: 5 }))
      .closeTab({ inflight: "abort", hide: false })
      .run();

    const reported = (run: object) =>
      Predicate.hasProperty(run, "reports") && Array.isArray(run.reports) ? run.reports : undefined;

    expect(reported(withPagehide)?.length).toBeGreaterThanOrEqual(1);
    expect(reported(withoutPagehide)).toEqual([]);
  });

  it("Actors R23: die() drains async pagehide cleanup fibers into StoryRun.reports before marking tab Gone, while true post-dispose late cleanups keep scriptFault", async () => {
    const asyncYieldCleanup = Layer.succeed(
      BankApi,
      BankApi.of({
        transfer: () =>
          Effect.acquireUseRelease(
            Effect.void,
            () => Effect.never,
            () =>
              Effect.yieldNow.pipe(
                Effect.andThen(Effect.die(new Error("async-pagehide-cleanup-boom"))),
              ),
          ),
      }),
    );

    const asyncRun = await Story.app(bankSetup, {
      id: "r23/async-pagehide-cleanup-drain",
      fixtures: [asyncYieldCleanup],
    })
      .ensure(account)
      .send(account, Transfers.E.Send({ transferId: "t-async", cents: 5 }))
      .closeTab({ inflight: "abort", hide: true })
      .run();

    const asyncReports =
      Predicate.hasProperty(asyncRun, "reports") && Array.isArray(asyncRun.reports)
        ? asyncRun.reports
        : undefined;
    expect(asyncReports?.length).toBeGreaterThanOrEqual(1);
    expect(asyncReports?.map((r) => String(r)).join("\n")).toMatch(
      /async-pagehide-cleanup-boom|CleanupFailed|cleanup/iu,
    );

    // Negative guard: post-dispose late cleanup failing after disposal bound keeps scriptFault.
    const lateAfterDispose = Layer.succeed(
      BankApi,
      BankApi.of({
        transfer: () =>
          Effect.acquireUseRelease(
            Effect.void,
            () => Effect.never,
            () =>
              Effect.sleep(
                Duration.millis(Duration.toMillis(RuntimeDefaults.disposalBound) + 500),
              ).pipe(Effect.andThen(Effect.die(new Error("late-post-dispose-boom")))),
          ),
      }),
    );

    await expect(
      Story.app(bankSetup, {
        id: "r23/post-dispose-late-cleanup-fault",
        fixtures: [lateAfterDispose],
      })
        .ensure(account)
        .send(account, Transfers.E.Send({ transferId: "t-late", cents: 5 }))
        .disposeRuntime()
        .advance(Duration.millis(Duration.toMillis(RuntimeDefaults.disposalBound) + 1000))
        .run(),
    ).rejects.toThrow(/cleanups failed after dispose stopped waiting for them/iu);
  });
});

// 3. Close cleanup notes and samples line widths.
describe("close cleanup notes and samples line widths", () => {
  it("Actors R23: close.ts and shop/cleanups.test.ts contain no comments naming the retired ref quarantine", () => {
    const closeText = readFileSync(new URL("src/host/close.ts", PACKAGE), "utf8");
    const cleanupsText = readFileSync(new URL("tests/shop/cleanups.test.ts", PACKAGE), "utf8");

    expect(closeText).not.toMatch(/quarantin/iu);
    expect(cleanupsText).not.toMatch(/quarantin/iu);
  });

  it("every line of src/host/testing/samples.ts is at most 120 characters", () => {
    const path = new URL("src/host/testing/samples.ts", PACKAGE);
    expect(existsSync(path)).toBe(true);
    const over = readFileSync(path, "utf8")
      .split("\n")
      .flatMap((line, idx) => (line.length > 120 ? [`${idx + 1}: len=${line.length}`] : []));

    expect(over).toEqual([]);
  });
});
