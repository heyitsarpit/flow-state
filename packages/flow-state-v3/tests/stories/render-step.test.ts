import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import * as React from "react";
import { renderToString } from "react-dom/server";
import { ChecklistBar } from "../../fixtures/kanban/board-view.tsx";
import { Board } from "../../fixtures/kanban/machines/board.ts";
import { SuspendedChecklist } from "../../fixtures/kanban/bar-harness.tsx";
import { kanbanToldSetup, roadmap } from "../../fixtures/kanban/told-app.ts";
import { toldFilled } from "../../fixtures/kanban/stories/told.ts";
import { runRules } from "../../fixtures/rules.ts";
import { SearchPage } from "../../fixtures/search/machines/search-page.ts";
import { PageBoundary } from "../../fixtures/search/page-boundary.tsx";
import { page, searchResultsSetup } from "../../fixtures/search/results-app.ts";
import { SearchFake } from "../../fixtures/search/server/layer.ts";
import { trace } from "../../src/host/inspect.ts";
import { Evidence } from "../../src/host/internals.ts";
import {
  forkReloads,
  Step,
  Story,
  StoryFailed,
  type StoryRun,
  Tab,
  traceView,
} from "../../src/host/testing/index.ts";
import { render as renderTrace, TraceRecord } from "../../src/host/trace.ts";
import { actorRef, app, definition, machine, runtimeSetup } from "../../src/index.ts";
import { FlowProvider, useActorByRef, useNow, useOnEmit } from "../../src/react/index.ts";
import { cli } from "../cli/run.ts";
import { countingHostTimers } from "./timers.ts";

// Story render step over live Surface (`FrameContext = null`), Heard evidence, cleanup across
// reload/closeTab/disposeRuntime/faults, emitAt redaction, SelectorThrow trace projection, and
// flow trace text/JSON commit lines (Stories R31, I34, I35, I37).

const projectRoot = fileURLToPath(new URL("../..", import.meta.url));
const at = ["--project-root", projectRoot];

const heardOf = (run: StoryRun) => run.evidence.filter(Evidence.$is("Heard"));

const selectorThrowsOf = (run: StoryRun) =>
  run.trace.events.flatMap((event) =>
    TraceRecord.$is("SelectorThrow")(event.record) ? [event.record] : [],
  );

describe("Story.render step lifecycle, trace, and redaction (Stories R31, I34, I35, I37)", () => {
  it("Stories R31, I37: mounts in happy-dom over live Surface, records numeric handler Heard, and prints commit beside turn in text, JSON, and flow trace CLI", async () => {
    const received: Array<{ readonly text: string; readonly keys: ReadonlyArray<string> }> = [];

    const onChecked = (text: string, keys: ReadonlyArray<string>) => {
      received.push({ text, keys });
    };

    const base = toldFilled("kanban/bar-checked").render(
      React.createElement(SuspendedChecklist, {
        open: true,
        showBar: true,
        strict: false,
        cards: ["c1", "c3"],
        onChecked,
      }),
    );

    const run = await base
      .send(roadmap, Board.E.CheckAll({ card: "c3" }))
      .checkpoint("checked")
      .run();

    const heard = heardOf(run);
    const view = traceView(run);
    const traceAllText = renderTrace(run.trace, "text", { all: true, limit: 0 });
    const traceJson = renderTrace(run.trace, "json");

    expect(received).toEqual([{ text: "Bisect", keys: ["doing", "c3", "i1"] }]);
    expect(heard).toHaveLength(1);
    expect(heard[0]?.name).toBe("Checked");
    expect(heard[0]?.address).toBe("lanes[doing]/stack[c3]/checklist[i1]");
    expect(heard[0]?.handler).toBeGreaterThanOrEqual(1);
    expect(heard[0] && heard[0].turn > 0).toBe(true);
    expect(heard[0] && heard[0].commit > heard[0].turn).toBe(true);
    expect(view.events.some((e) => e.kind === "commit")).toBe(true);
    expect(view.events.some((e) => e.kind === "heard")).toBe(true);
    expect(/turn[\s\S]*commit[\s\S]*heard/u.test(traceAllText)).toBe(true);
    expect(traceJson).toContain('"kind":"commit"');
    expect(traceJson).toContain('"kind":"heard"');

    // Verify exported trace artifact works end-to-end through `flow trace <artifact>` in text & JSON.
    const artifact = join(mkdtempSync(join(tmpdir(), "flow-render-trace-")), "bar.flowtrace");
    writeFileSync(artifact, trace.export(run.trace));

    const [cliText, cliAllText, cliJson] = await Promise.all([
      cli(["trace", artifact, ...at]),
      cli(["trace", artifact, "--all", "--limit", "0", ...at]),
      cli(["trace", artifact, "--format", "json", ...at]),
    ]);

    expect(cliText.code).toBe(0);
    expect(cliText.stdout).toContain("CheckAll");
    expect(cliAllText.code).toBe(0);
    expect(/turn[\s\S]*commit/u.test(cliAllText.stdout)).toBe(true);
    expect(cliJson.code).toBe(0);
    expect(cliJson.stdout).toContain('"commit"');
  });

  it("Stories R31, I34: StrictMode double-renders hear once, replays match equally, and zero host timers leak on end or fault", async () => {
    const noop = () => undefined;

    const make = () =>
      toldFilled("kanban/bar-strict-reload")
        .render(
          React.createElement(SuspendedChecklist, {
            open: true,
            showBar: true,
            strict: true,
            cards: ["c1", "c3"],
            onChecked: noop,
          }),
        )
        .send(roadmap, Board.E.CheckAll({ card: "c3" }))
        .reload()
        .render(
          React.createElement(SuspendedChecklist, {
            open: true,
            showBar: false,
            strict: true,
            cards: ["c1", "c3"],
            onChecked: noop,
          }),
        )
        .send(roadmap, Board.E.CheckAll({ card: "c1" }));

    const { result, calls } = await countingHostTimers(async () => {
      const first = await make().run();
      const second = await make().run();

      return { first, second };
    });

    expect(calls).toEqual({ timeout: 0, interval: 0, immediate: 0 });
    expect(heardOf(result.first)).toHaveLength(1);
    expect(result.second.evidence).toEqual(result.first.evidence);
    expect(result.second.frames.length).toBe(result.first.frames.length);

    // Fault teardown guarantee: broken run still tears down happy-dom window & leaks zero timers.
    const BrokenOnRender = () => {
      // oxlint-disable-next-line lint-bomb/no-throw-in-core -- uncaught render throw verifies guaranteed S10 teardown
      throw new Error("render boom");
    };

    const faultRun = toldFilled("kanban/bar-fault-teardown").render(
      React.createElement(BrokenOnRender),
    );

    const faultResult = await countingHostTimers(() =>
      faultRun.run().then(
        () => false,
        () => true,
      ),
    );

    expect(faultResult.result).toBe(true);
    expect(faultResult.calls).toEqual({ timeout: 0, interval: 0, immediate: 0 });
  });

  it("Stories R31, I35: server renderToString of ChecklistBar under FlowProvider hears zero emits even on CheckAll, beside mounted Story hearing once", async () => {
    const serverHeard: Array<string> = [];
    const mountedHeard: Array<string> = [];

    const setup = kanbanToldSetup;
    const rt = setup.construct();
    await Effect.runPromise(rt.ready());

    try {
      const markup = renderToString(
        React.createElement(
          FlowProvider,
          { runtime: rt },
          React.createElement(ChecklistBar, {
            cards: ["c3"],
            onChecked: (text) => {
              serverHeard.push(text);
            },
          }),
        ),
      );

      expect(markup).toContain('data-columns=""');
      expect(markup).toContain("Check all on");
      expect(serverHeard).toEqual([]);
    } finally {
      await Effect.runPromise(rt.dispose());
    }

    const mounted = toldFilled("kanban/bar-client-control")
      .render(
        React.createElement(ChecklistBar, {
          cards: ["c3"],
          onChecked: (text) => {
            mountedHeard.push(text);
          },
        }),
      )
      .send(roadmap, Board.E.CheckAll({ card: "c3" }));

    const run = await mounted.run();

    expect(serverHeard).toEqual([]);
    expect(mountedHeard).toEqual(["Bisect"]);
    expect(run.evidence.filter(Evidence.$is("Emitted")).length).toBeGreaterThanOrEqual(1);
    expect(heardOf(run)).toHaveLength(1);
  });

  it("Stories R31, I34, I35: closeTab, disposeRuntime, and subtree unmount stop Heard delivery and isolate tabs", async () => {
    const mainHeard: Array<string> = [];
    const tabTwoHeard: Array<string> = [];

    // 1. closeTab isolates tabs & tears down tab "second" without touching "main".
    const secondTab = Tab("second");

    const multiTab = toldFilled("kanban/bar-tabs")
      .openTab(secondTab, (tab) =>
        tab.render(
          React.createElement(ChecklistBar, {
            cards: ["c3"],
            onChecked: (text) => {
              tabTwoHeard.push(text);
            },
          }),
        ),
      )
      .render(
        React.createElement(ChecklistBar, {
          cards: ["c1"],
          onChecked: (text) => {
            mainHeard.push(text);
          },
        }),
      )
      .closeTab(secondTab)
      .send(roadmap, Board.E.CheckAll({ card: "c1" }))
      .send(roadmap, Board.E.CheckAll({ card: "c3" }));

    const { result: tabRun, calls: tabCalls } = await countingHostTimers(() => multiTab.run());

    expect(tabCalls).toEqual({ timeout: 0, interval: 0, immediate: 0 });
    expect(tabTwoHeard).toEqual([]);
    expect(mainHeard).toEqual(["Draft", "Review", "Publish", "Bisect"]);
    expect(heardOf(tabRun)).toHaveLength(4);

    // 2. disposeRuntime tears down mount and prevents any post-disposal Heard.
    const disposed = await toldFilled("kanban/bar-disposed")
      .render(React.createElement(ChecklistBar, { cards: ["c3"], onChecked: () => undefined }))
      .disposeRuntime()
      .run();

    expect(heardOf(disposed)).toEqual([]);

    // 3. Unmount (showBar: false) delivers zero Heard for subsequent emits.
    const unmountedHeard: Array<string> = [];

    const unmounted = toldFilled("kanban/bar-unmounted")
      .render(
        React.createElement(SuspendedChecklist, {
          open: true,
          showBar: true,
          strict: false,
          cards: ["c3"],
          onChecked: (text) => {
            unmountedHeard.push(text);
          },
        }),
      )
      .render(
        React.createElement(SuspendedChecklist, {
          open: true,
          showBar: false,
          strict: false,
          cards: ["c3"],
          onChecked: (text) => {
            unmountedHeard.push(text);
          },
        }),
      )
      .send(roadmap, Board.E.CheckAll({ card: "c3" }));

    const unmountedRun = await unmounted.run();

    expect(unmountedHeard).toEqual([]);
    expect(heardOf(unmountedRun)).toEqual([]);
  });

  it("Stories R31, I37: Heard redacts Flow.private emit payloads via emitAt and projects SelectorThrow cleanly", async () => {
    const SECRET = "s3cr3t-heard-token";

    const Vault = definition({
      id: "Test/Vault",
      states: ["READY"],
      events: { Issue: {} },
      emits: { TokenIssued: { token: Schema.String.annotate({ sensitive: true }) } },
    });

    const VaultMachine = machine(Vault, ({ S, emits }) => ({
      default: S.READY,
      on: { Issue: { emit: [emits.TokenIssued.from(() => ({ token: SECRET }))] } },
    }));

    const vaultRef = actorRef(VaultMachine, "v1");

    const vaultSetup = runtimeSetup({
      app: app({ id: "vault", machines: { vault: VaultMachine } }),
    });

    const VaultListener = () => {
      const vault = useActorByRef(vaultRef, {});

      useOnEmit(vault, { TokenIssued: () => undefined });

      return React.createElement("span", null, "vault");
    };

    const vaultRun = await Story.app(vaultSetup, { id: "vault/redacted", fixtures: [], runRules })
      .ensure(vaultRef)
      .render(React.createElement(VaultListener))
      .send(vaultRef, Vault.E.Issue())
      .run();

    const artifact = join(mkdtempSync(join(tmpdir(), "flow-render-redact-")), "vault.flowtrace");
    writeFileSync(artifact, trace.export(vaultRun.trace));

    expect(renderTrace(vaultRun.trace, "text")).not.toContain(SECRET);
    expect(renderTrace(vaultRun.trace, "json")).not.toContain(SECRET);
    expect(readFileSync(artifact, "utf8")).not.toContain(SECRET);
    expect(heardOf(vaultRun)).toHaveLength(1);
    expect(StoryFailed).toBeDefined();

    // SelectorThrow appears in `all: true` traceView without leaking raw exception message text.
    const selectorRun = await Story.app(searchResultsSetup, {
      id: "search/selector-trace-view",
      fixtures: [SearchFake],
      runRules,
    })
      .ensure(page)
      .render(React.createElement(PageBoundary, { resetKey: 0 }))
      .send(page, SearchPage.E.Search({ q: "flow" }))
      .send(page, SearchPage.E.Page({ page: 3 }))
      .run();

    const selectorThrows = selectorThrowsOf(selectorRun);

    expect(selectorThrows.length).toBeGreaterThanOrEqual(1);
    expect(selectorThrows[0]?.cached).toBe(false);
    expect(selectorThrows.some((t) => t.cached)).toBe(true);
    expect(
      traceView(selectorRun, { all: true }).events.some((e) => e.kind === "selectorThrow"),
    ).toBe(true);
    expect(trace.summary(selectorRun.trace).actors.map((a) => a.actor)).toContain(
      selectorThrows[0] ? `${selectorThrows[0].actor.machine}/${selectorThrows[0].actor.name}` : "",
    );
    expect(renderTrace(selectorRun.trace, "text")).not.toContain("Page 3 unavailable");
  });

  it("Stories R31: forkReloads unmounts mounted render views inside act before tearing down happy-dom windows", async () => {
    let cleanupRuns = 0;

    const EffectCleanupView = () => {
      React.useEffect(() => {
        return () => {
          cleanupRuns += 1;
        };
      }, []);

      return React.createElement("span", null, "mounted");
    };

    const story = toldFilled("kanban/fork-reloads-cleanup")
      .render(React.createElement(EffectCleanupView))
      .send(roadmap, Board.E.CheckAll({ card: "c3" }));

    const own = await Effect.runPromise(
      forkReloads(story, (_at, fork) => fork(Step.reload(), []).pipe(Effect.asVoid)),
    );

    expect(own.steps.length).toBeGreaterThanOrEqual(2);
    expect(cleanupRuns).toBeGreaterThanOrEqual(1);
  });

  it("Stories R31: concurrent open tabs isolate DOM globals during interleaved commits and advances", async () => {
    const secondTab = Tab("second");
    const mainSawTabAttr: Array<string | null> = [];
    const secondSawTabAttr: Array<string | null> = [];

    const MainClockView = () => {
      const now = useNow("1 second");

      React.useLayoutEffect(() => {
        mainSawTabAttr.push(
          // oxlint-disable-next-line flow-state/no-host-apis -- Story R31 regression directly verifies global document belongs to main tab
          globalThis.document.querySelector("[data-tab-root]")?.getAttribute("data-tab-root") ??
            null,
        );
      });

      return React.createElement("div", { "data-tab-root": "main" }, String(now));
    };

    const SecondTabView = () => {
      const now = useNow("1 second");

      React.useLayoutEffect(() => {
        secondSawTabAttr.push(
          // oxlint-disable-next-line flow-state/no-host-apis -- Story R31 regression directly verifies global document belongs to second tab
          globalThis.document.querySelector("[data-tab-root]")?.getAttribute("data-tab-root") ??
            null,
        );
      });

      return React.createElement("div", { "data-tab-root": "second" }, String(now));
    };

    const run = await toldFilled("kanban/concurrent-tabs-dom-isolation")
      .render(React.createElement(MainClockView))
      .openTab(secondTab, (tab) => tab.render(React.createElement(SecondTabView)))
      .advance("2 seconds")
      .run();

    expect(run.trace.events.length).toBeGreaterThan(0);
    expect(mainSawTabAttr.length).toBeGreaterThanOrEqual(2);
    expect(secondSawTabAttr.length).toBeGreaterThanOrEqual(2);
    expect(mainSawTabAttr.every((tag) => tag === "main")).toBe(true);
    expect(secondSawTabAttr.every((tag) => tag === "second")).toBe(true);
  });
});
