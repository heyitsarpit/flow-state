import { existsSync, readFileSync } from "node:fs";
import { Cause, Duration, Effect, Layer } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { GitFakeCleanupThrows } from "../../fixtures/services/git/server/layer.ts";
import { Git } from "../../fixtures/services/git/server/git.ts";
import { GitApi } from "../../fixtures/services/git/services.ts";
import { client, gitSetup } from "../../fixtures/sync/app.ts";
import { Sync } from "../../fixtures/sync/machines/sync.ts";
import { Story } from "../../src/host/testing/index.ts";
import { RuntimeDefaults } from "../../src/index.ts";
import { runRules } from "../../fixtures/rules.ts";

const PACKAGE = new URL("../../", import.meta.url);

describe("a dying tab reports cleanup failures on pagehide through the host report (Actors R23)", () => {
  it("Actors R23: closeTab with pagehide (hide: true) reports a failing work cleanup through host.report without dispose()", async () => {
    const run = await Story.app(gitSetup, {
      id: "r23/pagehide-close-cleanup-report",
      fixtures: [GitFakeCleanupThrows],
      runRules,
    })
      .ensure(client)
      .world(Git.sync.hold())
      .send(client, Sync.E.SyncRepo({ repo: "main" }))
      .closeTab({ inflight: "abort", hide: true })
      .run();

    expect(Array.isArray(run.reports)).toBe(true);
    expect(run.reports.length).toBeGreaterThanOrEqual(1);
    expect(
      /abort hook threw|CleanupFailed|cleanup/iu.test(
        run.reports.map((r) => Cause.pretty(r)).join("\n"),
      ),
    ).toBe(true);
  });

  it("Actors R23: reload with pagehide (hide: true) reports a failing cleanup; a crash (hide: false) has no pagehide to report it", async () => {
    const withPagehide = await Story.app(gitSetup, {
      id: "r23/pagehide-reload-cleanup-report",
      fixtures: [GitFakeCleanupThrows],
      runRules,
    })
      .ensure(client)
      .world(Git.sync.hold())
      .send(client, Sync.E.SyncRepo({ repo: "main" }))
      .reload({ inflight: "abort", hide: true })
      .run();

    const withoutPagehide = await Story.app(gitSetup, {
      id: "r23/crash-no-pagehide-report",
      fixtures: [GitFakeCleanupThrows],
      runRules,
    })
      .ensure(client)
      .world(Git.sync.hold())
      .send(client, Sync.E.SyncRepo({ repo: "main" }))
      .closeTab({ inflight: "abort", hide: false })
      .run();

    expect(withPagehide.reports.length).toBeGreaterThanOrEqual(1);
    expect(withoutPagehide.reports).toEqual([]);
  });

  it("Actors R23: die() drains async pagehide cleanup fibers into StoryRun.reports before marking tab Gone, while true post-dispose late cleanups keep scriptFault", async () => {
    const asyncYieldCleanup = Layer.succeed(
      GitApi,
      GitApi.of({
        sync: () =>
          Effect.acquireUseRelease(
            Effect.void,
            () => Effect.never,
            () =>
              Effect.yieldNow.pipe(
                Effect.andThen(Effect.die(new Error("async-pagehide-cleanup-boom"))),
              ),
          ),
        remoteHead: () => Effect.succeed({ head: "a1b2c3" }),
      }),
    );

    const asyncRun = await Story.app(gitSetup, {
      id: "r23/async-pagehide-cleanup-drain",
      fixtures: [asyncYieldCleanup],
      runRules,
    })
      .ensure(client)
      .send(client, Sync.E.SyncRepo({ repo: "main" }))
      .closeTab({ inflight: "abort", hide: true })
      .run();

    expect(asyncRun.reports.length).toBeGreaterThanOrEqual(1);
    expect(
      /async-pagehide-cleanup-boom|CleanupFailed|cleanup/iu.test(
        asyncRun.reports.map((r) => String(r)).join("\n"),
      ),
    ).toBe(true);

    const lateAfterDispose = Layer.succeed(
      GitApi,
      GitApi.of({
        sync: () =>
          Effect.acquireUseRelease(
            Effect.void,
            () => Effect.never,
            () =>
              Effect.sleep(
                Duration.millis(Duration.toMillis(RuntimeDefaults.disposalBound) * 2 + 500),
              ).pipe(Effect.andThen(Effect.die(new Error("late-post-dispose-boom")))),
          ),
        remoteHead: () => Effect.succeed({ head: "a1b2c3" }),
      }),
    );

    await expect(
      Story.app(gitSetup, {
        id: "r23/post-dispose-late-cleanup-fault",
        fixtures: [lateAfterDispose],
        runRules,
      })
        .ensure(client)
        .send(client, Sync.E.SyncRepo({ repo: "main" }))
        .disposeRuntime()
        .advance(RuntimeDefaults.disposalBound)
        .advance(RuntimeDefaults.disposalBound)
        .advance(RuntimeDefaults.disposalBound)
        .advance("1000 millis")
        .run(),
    ).rejects.toThrow(/cleanups failed after dispose stopped waiting for them/iu);
  });
});

describe("close cleanup notes and samples line widths", () => {
  it("Actors R23: close.ts and shop/cleanups.test.ts contain no comments naming the retired ref quarantine", () => {
    const closeText = readFileSync(new URL("src/host/close.ts", PACKAGE), "utf8");
    const cleanupsText = readFileSync(new URL("tests/shop/cleanups.test.ts", PACKAGE), "utf8");

    expect(/quarantin/iu.test(closeText)).toBe(false);
    expect(/quarantin/iu.test(cleanupsText)).toBe(false);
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
