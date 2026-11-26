import { commands } from "vite-plus/test/browser";
import { Context, Deferred, Duration, Effect, Layer, Result, Schema } from "effect";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, inject, it, type TestContext } from "vite-plus/test";
import type { Manifest } from "../../../fixtures/index.ts";
import { compiledOf } from "../../../src/compiled-of.ts";
import { encodeCanonical } from "../../../src/core/codec.ts";
import { inputFieldsOf } from "../../../src/core/identity.ts";
import * as Internals from "../../../src/host/internals.ts";
import { layerIndexedDb, Store } from "../../../src/host/persistence.ts";
import { machineOf } from "../../../src/host/runtime.ts";
import { Fake } from "../../../src/host/testing/index.ts";
import {
  actorRef,
  app,
  definition,
  Flow,
  machine,
  RuntimeDefaults,
  runtimeSetup,
  transaction,
} from "../../../src/index.ts";

declare module "vite-plus/test" {
  // oxlint-disable-next-line lint-bomb/use-consistent-type-definitions -- Vitest's provided values are declared by merging into its interface
  interface ProvidedContext {
    readonly flowBrowserAttended: boolean;
  }
}

declare module "vitest/internal/browser" {
  // oxlint-disable-next-line lint-bomb/use-consistent-type-definitions -- Vitest's commands are declared by merging into its interface
  interface BrowserCommands {
    readonly hidePage: () => Promise<void>;
    readonly showPage: () => Promise<void>;
  }
}

const REACT_ENTRY = "../../../src/react/index.ts";
const CHECKOUT_VIEW = "../../../fixtures/shop/pending/checkout-view.tsx";
const ORDER_VIEW = "../../../fixtures/number-input/pending/order-view.tsx";
const WORKSPACE_VIEW = "../../../fixtures/session/pending/workspace-view.tsx";
const GRACE_WAIT_MS = Duration.toMillis(RuntimeDefaults.freeGrace) + 50;

const loadReact = async () =>
  // @vite-ignore
  await import(/* @vite-ignore */ REACT_ENTRY);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const bytesHex = (text: string) =>
  Array.from(new TextEncoder().encode(text), (b) => b.toString(16).padStart(2, "0")).join("");

const shownAtStart = (context: TestContext) => {
  if (document.visibilityState === "hidden" && !inject("flowBrowserAttended"))
    context.skip("display-bound: the page starts hidden, so the display is asleep or locked");

  expect(`the page starts ${document.visibilityState}`).toBe("the page starts visible");
};

const renderDom = async (element: React.ReactElement) => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  let root: ReturnType<typeof createRoot> | undefined;

  await act(async () => {
    root = createRoot(container);
    root.render(element);
  });

  return {
    container,
    rerender: async (next: React.ReactElement) => {
      await act(async () => {
        root?.render(next);
      });
    },
    unmount: async () => {
      await act(async () => {
        root?.unmount();
      });
      container.remove();
    },
  };
};

// ── 1. Canonical UTF-8 bytes parity (Inspection O2; Package C1) ─────────────────────────────
describe("codec canonical UTF-8 byte parity across hosts (Inspection O2; Package C1)", () => {
  const NODE_VECTORS = {
    unicodeProto:
      "7b2261223a7b225f5f70726f746f5f5f223a7b226b223a22f09d849e227d2c2279223a5b302c2d312c322e352c747275652c6e756c6c5d2c227a223a22636166c3a9227d2c2262223a317d",
    order:
      "7b226c696e6573223a5b7b2270726f64756374223a226170706c6573222c227175616e74697479223a337d2c7b2270726f64756374223a227065617273222c227175616e74697479223a327d5d2c226f72646572223a226f2d31227d",
    deep: "7b2269223a33392c226e657874223a7b2269223a33382c226e657874223a7b2269223a33372c226e657874223a7b2269223a33362c226e657874223a7b2269223a33352c226e657874223a7b2269223a33342c226e657874223a7b2269223a33332c226e657874223a7b2269223a33322c226e657874223a7b2269223a33312c226e657874223a7b2269223a33302c226e657874223a7b2269223a32392c226e657874223a7b2269223a32382c226e657874223a7b2269223a32372c226e657874223a7b2269223a32362c226e657874223a7b2269223a32352c226e657874223a7b2269223a32342c226e657874223a7b2269223a32332c226e657874223a7b2269223a32322c226e657874223a7b2269223a32312c226e657874223a7b2269223a32302c226e657874223a7b2269223a31392c226e657874223a7b2269223a31382c226e657874223a7b2269223a31372c226e657874223a7b2269223a31362c226e657874223a7b2269223a31352c226e657874223a7b2269223a31342c226e657874223a7b2269223a31332c226e657874223a7b2269223a31322c226e657874223a7b2269223a31312c226e657874223a7b2269223a31302c226e657874223a7b2269223a392c226e657874223a7b2269223a382c226e657874223a7b2269223a372c226e657874223a7b2269223a362c226e657874223a7b2269223a352c226e657874223a7b2269223a342c226e657874223a7b2269223a332c226e657874223a7b2269223a322c226e657874223a7b2269223a312c226e657874223a7b2269223a302c226e657874223a6e756c6c7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d7d",
  } as const;

  it("Inspection O2; Package C1: encodeCanonical produces identical UTF-8 bytes in real browser and Node", () => {
    const unicodeProto = JSON.parse(
      '{"b":1,"a":{"z":"caf\\u00e9","y":[0,-1,2.5,true,null],"__proto__":{"k":"\\ud834\\udd1e"}}}',
    );
    const order = {
      lines: [
        { product: "apples", quantity: 3 },
        { product: "pears", quantity: 2 },
      ],
      order: "o-1",
    };
    const deep = Array.from({ length: 40 }).reduce<unknown>(
      (acc, _, i) => ({ next: acc, i }),
      null,
    );

    expect(bytesHex(Result.getOrThrow(encodeCanonical(unicodeProto)))).toBe(
      NODE_VECTORS.unicodeProto,
    );
    expect(bytesHex(Result.getOrThrow(encodeCanonical(order)))).toBe(NODE_VECTORS.order);
    expect(bytesHex(Result.getOrThrow(encodeCanonical(deep)))).toBe(NODE_VECTORS.deep);
  });
});

// ── 2. Hidden tab resumes armed schedule after IndexedDB restore (Persistence O4; Schedules R3, R6) ─
describe("hidden tab resumes after IndexedDB restore (Persistence O4; Schedules R3, R6)", () => {
  const Waiter = definition({
    id: "Browser/Waiter",
    persist: true,
    states: ["IDLE", "WAITING", "FIRED"],
    events: { Arm: {} },
    internalEvents: { Due: {} },
    emits: { Fired: {} },
    schedules: { due: {} },
  });

  const WaiterMachine = machine(Waiter, ({ S, E, emits }) => ({
    default: S.IDLE,
    states: {
      IDLE: {
        on: { Arm: S.WAITING },
      },
      WAITING: {
        schedules: {
          due: { schedule: "150 millis", send: E.Due, armOn: [Flow.entry] },
        },
        on: {
          Due: { target: S.FIRED, emit: [emits.Fired] },
        },
      },
      FIRED: {},
    },
  }));

  it("Persistence O4; Schedules R3, R6: hidden tab flushes armed schedule, restores after close past due, and fires once on resume", async (context) => {
    shownAtStart(context);
    const { FlowProvider, useActorByRef, useView } = await loadReact();
    const database = `hide-restore-${Date.now()}`;
    const waiterApp = app({ id: "browser-hide-restore", machines: { waiter: WaiterMachine } });
    const waiterRef = actorRef(WaiterMachine, "w1");
    const makeSetup = () =>
      runtimeSetup({
        app: waiterApp,
        scope: "s",
        persistence: { captureMs: 0 },
        services: layerIndexedDb({ database }),
      });

    let fired = 0;
    let armHandle: { send: (e: unknown) => void } | undefined;

    const WaiterView = () => {
      const actor = useActorByRef(waiterRef, {});
      armHandle = actor;
      React.useEffect(() => actor.onEmit({ Fired: () => void (fired += 1) }), [actor]);
      const state = useView(actor, (s: { state: string }) => s.state);
      return React.createElement("span", { "data-waiter": state }, state);
    };

    const rt1 = makeSetup().construct();
    let v1: Awaited<ReturnType<typeof renderDom>> | undefined;
    let rt2: ReturnType<ReturnType<typeof makeSetup>["construct"]> | undefined;
    let v2: Awaited<ReturnType<typeof renderDom>> | undefined;

    try {
      await Effect.runPromise(rt1.ready());
      v1 = await renderDom(
        React.createElement(FlowProvider, { runtime: rt1 }, React.createElement(WaiterView)),
      );
      await act(async () => {
        armHandle?.send(Waiter.E.Arm());
        await sleep(30);
      });
      expect(v1.container.querySelector("[data-waiter]")?.textContent).toBe("WAITING");

      // Hide flushes state before closing; wait past 150ms due while closed/hidden, then restore and show.
      await commands.hidePage();
      await v1.unmount();
      v1 = undefined;
      await Effect.runPromise(rt1.dispose());
      await sleep(200);

      rt2 = makeSetup().construct();
      await Effect.runPromise(rt2.ready());
      v2 = await renderDom(
        React.createElement(FlowProvider, { runtime: rt2 }, React.createElement(WaiterView)),
      );
      await commands.showPage();
      for (
        let n = 0;
        n < 30 && v2.container.querySelector("[data-waiter]")?.textContent !== "FIRED";
        n++
      )
        await sleep(20);

      expect(v2.container.querySelector("[data-waiter]")?.textContent).toBe("FIRED");
      expect(fired).toBe(1);
    } finally {
      await commands.showPage().catch(() => undefined);
      await v1?.unmount().catch(() => undefined);
      await v2?.unmount().catch(() => undefined);
      await Effect.runPromise(rt1.dispose()).catch(() => undefined);
      if (rt2 !== undefined) await Effect.runPromise(rt2.dispose()).catch(() => undefined);
    }
  });
});

// ── 3. Hide-handler sync timing + strict durability IDB latency (WriteAhead R10, I12) ────────
describe("hide-handler timing and strict durability against Node (WriteAhead I12; Host R5)", () => {
  const Counter = definition({
    id: "Browser/DirtyActor",
    persist: true,
    states: ["OPEN"],
    events: { Bump: {} },
    memory: { n: Flow.initial(Schema.Number, 0) },
  });

  const CounterMachine = machine(Counter, ({ S }) => ({
    default: S.OPEN,
    on: { Bump: { updateMemory: ({ memory }) => ({ n: memory.n + 1 }) } },
  }));

  const counterApp = app({ id: "hide-timing-app", machines: { counter: CounterMachine } });

  const timedLayer = (database: string) => {
    const writesMs: Array<number> = [];

    const layer = Layer.effect(
      Store,
      Effect.map(Effect.service(Store), (inner) =>
        Store.of({
          load: inner.load,
          write: (batch) =>
            Effect.gen(function* () {
              const start = performance.now();
              yield* inner.write(batch);
              writesMs.push(performance.now() - start);
            }),
          clear: inner.clear,
        }),
      ),
    ).pipe(Layer.provide(layerIndexedDb({ database })));

    return { layer, writesMs };
  };

  it("WriteAhead I12: synchronous pagehide handler timing per dirty actor (50 & 200 actors) and strict IDB write latency stay bounded", async () => {
    const measureCount = async (count: number) => {
      const database = `hide-timing-${count}-${Date.now()}`;
      const store = timedLayer(database);
      const setup = runtimeSetup({
        app: counterApp,
        scope: "s",
        persistence: { captureMs: Duration.toMillis(RuntimeDefaults.captureInterval) },
        services: store.layer,
      });

      const runtime = setup.construct();
      try {
        await Effect.runPromise(runtime.ready());

        for (let i = 0; i < count; i++) {
          const handle = runtime.ensureActor(actorRef(CounterMachine, `a-${i}`));
          handle.send(Counter.E.Bump());
        }
        await sleep(10);

        const syncStart = performance.now();
        window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false }));
        const syncMs = performance.now() - syncStart;

        for (let n = 0; n < 40 && store.writesMs.length === 0; n++) await sleep(20);

        return {
          syncMs,
          syncUsPerActor: (syncMs * 1000) / count,
          strictWriteMs: store.writesMs[0] ?? -1,
        };
      } finally {
        await Effect.runPromise(runtime.dispose());
      }
    };

    const batch50 = await measureCount(50);
    const batch200 = await measureCount(200);

    expect(
      batch50.strictWriteMs >= 0 && batch200.strictWriteMs >= 0,
      `strict IDB writes failed: 50=${JSON.stringify(batch50)}, 200=${JSON.stringify(batch200)}`,
    ).toBe(true);
    expect(
      batch200.syncMs < 250,
      `200 dirty actors sync hide too slow (${batch200.syncUsPerActor.toFixed(2)} us/actor, ${batch200.syncMs.toFixed(2)} ms total, strictIDB=${batch200.strictWriteMs.toFixed(2)} ms; 50=${batch50.syncUsPerActor.toFixed(2)} us/actor)`,
    ).toBe(true);
  });
});

// ── 4. R23 pagehide cleanup failure reporting via Internals.onReport (Actors R23) ────────────
describe("Actors R23 pagehide best-effort cleanup failure reporting in browser", () => {
  class BrokenService extends Context.Service<
    BrokenService,
    { readonly run: () => Effect.Effect<void> }
  >()("browser/BrokenService") {}

  const brokenOp = transaction({
    id: "Browser/BrokenOp",
    input: {},
    key: [],
    concurrency: "reject",
    services: [BrokenService],
    commit: () => BrokenService.use((s) => s.run()),
  });

  const Worker = definition({
    id: "Browser/R23Worker",
    states: ["IDLE", "RUNNING"],
    events: { Start: {} },
    internalEvents: {
      Done: {},
      NotSent: { why: Schema.String },
      Unsure: Flow.uncertain({}),
    },
    operations: ({ E }) => ({
      work: brokenOp.outcomes({
        success: E.Done,
        failure: {},
        notSent: E.NotSent.from((e) => ({ why: e.why })),
        unknown: E.Unsure,
      }),
    }),
  });

  const WorkerMachine = machine(Worker, ({ S, O }) => ({
    default: S.IDLE,
    states: {
      IDLE: { on: { Start: { target: S.RUNNING, actions: [O.work.commit(() => ({}))] } } },
      RUNNING: {},
    },
  }));

  it("Actors R23: cleanup defect during pagehide is delivered through Internals.onReport without escaping to globalThis.reportError", async () => {
    const reports: Array<unknown> = [];
    const globalErrors: Array<unknown> = [];
    const hadReportError = Object.getOwnPropertyDescriptor(globalThis, "reportError");
    Object.defineProperty(globalThis, "reportError", {
      value: (err: unknown) => void globalErrors.push(err),
      configurable: true,
    });

    let stopReports: (() => void) | undefined;
    let rt: ReturnType<ReturnType<typeof runtimeSetup>["construct"]> | undefined;

    try {
      const cleanupStarted = Deferred.makeUnsafe<void>();
      const brokenLayer = Layer.succeed(
        BrokenService,
        BrokenService.of({
          run: () =>
            Effect.acquireUseRelease(
              Effect.void,
              () => Effect.never,
              () =>
                Deferred.succeed(cleanupStarted, undefined).pipe(
                  Effect.andThen(Effect.die(new Error("pagehide-cleanup-boom"))),
                ),
            ),
        }),
      );

      const setup = runtimeSetup({
        app: app({ id: "browser-r23-pagehide", machines: { worker: WorkerMachine } }),
        services: brokenLayer,
      });

      rt = setup.construct();
      const onReport = (
        Internals as {
          readonly onReport?: (runtime: unknown, f: (r: unknown) => void) => () => void;
        }
      ).onReport;

      expect(typeof onReport).toBe("function");
      stopReports = onReport?.(rt, (r) => void reports.push(r));

      await Effect.runPromise(rt.ready());
      const worker = rt.ensureActor(actorRef(WorkerMachine, "w"));
      worker.send(Worker.E.Start());
      await sleep(30);

      window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false }));
      await Effect.runPromise(Deferred.await(cleanupStarted).pipe(Effect.timeout("500 millis")));
      await sleep(50);

      expect(reports.length).toBeGreaterThanOrEqual(1);
      expect(String(reports[0])).toContain("pagehide-cleanup-boom");
      expect(globalErrors).toEqual([]);
    } finally {
      stopReports?.();
      if (rt !== undefined) await Effect.runPromise(rt.dispose());
      if (hadReportError === undefined) Reflect.deleteProperty(globalThis, "reportError");
      else Object.defineProperty(globalThis, "reportError", hadReportError);
    }
  });
});

// ── 5. Minimal React binding + ProviderGrace + oldest-first in Chrome & Safari DOM (React O1–O4) ─
describe("minimal React binding in real browser DOM (React O1–O4)", () => {
  it("React O1, O2, O4: getSnapshot identity stays stable per turn, useView renders once per published turn in StrictMode, and ProviderGrace preserves or disposes by grace window", async () => {
    const { FlowProvider, useActorByRef, useView } = await loadReact();

    const Ping = definition({
      id: "BrowserReact/Ping",
      states: ["IDLE", "PINGED"],
      events: { Ping: {} },
      memory: { count: Flow.initial(Schema.Number, 0) },
    });
    const PingMachine = machine(Ping, ({ S }) => ({
      default: S.IDLE,
      on: {
        Ping: { target: S.PINGED, updateMemory: ({ memory }) => ({ count: memory.count + 1 }) },
      },
    }));

    const ref = actorRef(PingMachine, "p1");
    const setupA = runtimeSetup({
      app: app({ id: "browser-react-ping-a", machines: { ping: PingMachine } }),
    });
    const setupB = runtimeSetup({
      app: app({ id: "browser-react-ping-b", machines: { ping: PingMachine } }),
    });

    let renders = 0;
    let handle: { send: (e: unknown) => void; getSnapshot: () => unknown } | undefined;

    const Probe = () => {
      renders += 1;
      const actor = useActorByRef(ref, {});
      handle = actor;
      const count = useView(actor, (s: { memory: { count: number } }) => s.memory.count);
      return React.createElement("output", { "data-count": count }, String(count));
    };

    const view = await renderDom(
      React.createElement(
        React.StrictMode,
        null,
        React.createElement(FlowProvider, { setup: setupA }, React.createElement(Probe)),
      ),
    );
    try {
      const beforeRenders = renders;
      const snap = handle?.getSnapshot();
      expect(handle?.getSnapshot()).toBe(snap);

      await act(async () => {
        handle?.send(Ping.E.Ping());
        await sleep(30);
      });

      expect(view.container.querySelector("output")?.textContent).toBe("1");
      expect(renders - beforeRenders).toBeLessThanOrEqual(2);

      // Immediate Provider switch within grace keeps state; past freeGrace disposes setupA.
      await view.rerender(
        React.createElement(
          FlowProvider,
          { setup: setupB },
          React.createElement("span", null, "b"),
        ),
      );
      await view.rerender(
        React.createElement(FlowProvider, { setup: setupA }, React.createElement(Probe)),
      );
      expect(view.container.querySelector("output")?.textContent).toBe("1");

      await view.rerender(
        React.createElement(
          FlowProvider,
          { setup: setupB },
          React.createElement("span", null, "b"),
        ),
      );
      await act(async () => {
        await sleep(GRACE_WAIT_MS);
      });
      await view.rerender(
        React.createElement(FlowProvider, { setup: setupA }, React.createElement(Probe)),
      );
      expect(view.container.querySelector("output")?.textContent).toBe("0");
    } finally {
      await view.unmount();
    }
  });

  it("React O2: oldest-first local identity lane adoption in real browser DOM", async () => {
    const { FlowProvider, useActor, useView } = await loadReact();
    const { CardMenu, CardMenuMachine } =
      await import("../../../fixtures/kanban/machines/card-menu.ts");
    const { WorkspaceApi } = await import("../../../fixtures/kanban/services.ts");

    let heldResolve: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      heldResolve = resolve;
    });
    const setup = runtimeSetup({
      app: app({ id: "browser-kanban-local", machines: { cardMenu: CardMenuMachine } }),
      services: Layer.succeed(
        WorkspaceApi,
        WorkspaceApi.of({
          boards: () => Effect.succeed([]),
          archive: () => Effect.promise(() => gate),
          restore: () => Effect.void,
        }),
      ),
    });

    const shared = { card: "c1", board: "b1", workspace: "w1" } as const;
    const seen: Record<string, Array<string>> = { first: [], second: [], third: [] };
    let firstHandle: { send: (e: unknown) => void } | undefined;

    const Slot = ({ name }: { readonly name: "first" | "second" | "third" }) => {
      const actor = useActor(CardMenuMachine, { input: shared });
      if (name === "first") firstHandle = actor;
      React.useEffect(
        () =>
          actor.onEmit({ Archived: ({ card }: { card: string }) => void seen[name]?.push(card) }),
        [actor, name],
      );
      const state = useView(actor, (s: { state: string }) => s.state);
      return React.createElement("span", { "data-slot": name }, state);
    };

    const view = await renderDom(
      React.createElement(
        FlowProvider,
        { setup },
        React.createElement(Slot, { name: "first" }),
        React.createElement(Slot, { name: "second" }),
      ),
    );
    try {
      await act(async () => {
        firstHandle?.send(CardMenu.E.Shortcut({ item: "archive" }));
      });
      await view.rerender(
        React.createElement(
          FlowProvider,
          { setup },
          React.createElement(Slot, { name: "second" }),
          React.createElement(Slot, { name: "third" }),
        ),
      );
      await act(async () => {
        await sleep(GRACE_WAIT_MS);
        heldResolve?.();
        await gate;
        await sleep(30);
      });
      expect(seen.first).toEqual([]);
      expect(seen.second).toEqual(["c1"]);
      expect(seen.third).toEqual([]);
    } finally {
      await view.unmount();
    }
  });
});

// ── 6. Every fixture alone in real Chrome & Safari over React + IndexedDB (@convention.fixtures) ─
describe("all 16 fixtures each alone in Chrome & Safari over React + IndexedDB", () => {
  const FIXTURE_LOADERS: ReadonlyArray<readonly [string, () => Promise<Manifest>]> = [
    ["cells", async () => (await import("../../../fixtures/cells/index.ts")).cells],
    ["chat", async () => (await import("../../../fixtures/chat/index.ts")).chat],
    [
      "command-palette",
      async () => (await import("../../../fixtures/command-palette/index.ts")).commandPalette,
    ],
    ["draft", async () => (await import("../../../fixtures/draft/index.ts")).draft],
    ["home", async () => (await import("../../../fixtures/home/index.ts")).home],
    ["kanban", async () => (await import("../../../fixtures/kanban/index.ts")).kanban],
    ["lanes", async () => (await import("../../../fixtures/lanes/index.ts")).lanes],
    [
      "number-input",
      async () => (await import("../../../fixtures/number-input/index.ts")).numberInput,
    ],
    ["shop", async () => (await import("../../../fixtures/shop/index.ts")).shop],
    ["player", async () => (await import("../../../fixtures/player/index.ts")).player],
    ["search", async () => (await import("../../../fixtures/search/index.ts")).search],
    ["session", async () => (await import("../../../fixtures/session/index.ts")).session],
    ["sign-in", async () => (await import("../../../fixtures/sign-in/index.ts")).signIn],
    ["sync", async () => (await import("../../../fixtures/sync/index.ts")).sync],
    ["transfers", async () => (await import("../../../fixtures/transfers/index.ts")).transfers],
    ["wizard", async () => (await import("../../../fixtures/wizard/index.ts")).wizard],
  ];

  const servicesFor = (
    fixtures: ReadonlyArray<Layer.Layer<never, unknown, never>>,
    persists: boolean,
    database: string,
  ) => {
    const fakes = Layer.provide(Layer.mergeAll(Layer.empty, ...fixtures), Fake.world as never);
    return persists ? Layer.merge(fakes, layerIndexedDb({ database })) : fakes;
  };

  for (const [fixtureName, loadManifest] of FIXTURE_LOADERS) {
    it(`${fixtureName} runs alone over FlowProvider + useActorByRef + useView + real IndexedDB`, async () => {
      const { FlowProvider, useActorByRef, useView } = await loadReact();
      const manifest = await loadManifest();

      const sample = manifest.samples[0]!;
      const subject = sample.story[Internals.SubjectId];
      const firstSend = sample.steps.find((s) => s._tag === "send");
      expect(firstSend).toBeDefined();

      const entry = Object.values(subject.config.app.machines).find(
        (e) => compiledOf(machineOf(e)).id === firstSend!.actor.machine,
      )!;
      const mach = machineOf(entry);
      const compiled = compiledOf(mach);
      const key =
        inputFieldsOf(compiled).length > 0
          ? JSON.parse(firstSend!.actor.name)
          : firstSend!.actor.name;
      const ref = actorRef(mach, key as never);

      const persisted = compiled.persist || subject.config.persistence !== undefined;
      const database = `fixture-alone-${manifest.name}-${Date.now()}`;
      const makeSetup = () =>
        runtimeSetup({
          app: subject.config.app,
          services: servicesFor(subject.fixtures as never, persisted, database),
          ...(persisted
            ? { scope: subject.config.scope ?? manifest.name, persistence: { captureMs: 0 } }
            : {}),
        });

      const rt1 = makeSetup().construct();
      let v1: Awaited<ReturnType<typeof renderDom>> | undefined;
      let rt2: ReturnType<ReturnType<typeof makeSetup>["construct"]> | undefined;
      let v2: Awaited<ReturnType<typeof renderDom>> | undefined;

      try {
        await Effect.runPromise(rt1.ready());

        let actorHandle: { send: (e: unknown) => void } | undefined;
        let renders = 0;
        const Probe = () => {
          renders += 1;
          const actor = useActorByRef(ref, {});
          actorHandle = actor;
          const viewJson = useView(
            actor,
            (s: {
              state: string;
              memory: unknown;
              operations: ReadonlyMap<string, ReadonlyMap<string, unknown>>;
            }) =>
              JSON.stringify({
                state: s.state,
                memory: s.memory,
                ops: [...s.operations].map(([op, rows]) => [op, rows.size]),
              }),
          );
          return React.createElement("pre", { "data-fixture": manifest.name }, viewJson);
        };

        v1 = await renderDom(
          React.createElement(FlowProvider, { runtime: rt1 }, React.createElement(Probe)),
        );
        const initialView = v1.container.querySelector("pre")?.textContent;
        const rendersBefore = renders;

        await act(async () => {
          if (firstSend?._tag === "send") actorHandle?.send(firstSend.event);
          await sleep(60);
        });

        const updatedView = v1.container.querySelector("pre")?.textContent;
        expect(updatedView !== initialView || renders > rendersBefore).toBe(true);
        await v1.unmount();
        v1 = undefined;
        await Effect.runPromise(rt1.dispose());

        if (compiled.persist) {
          rt2 = makeSetup().construct();
          await Effect.runPromise(rt2.ready());
          v2 = await renderDom(
            React.createElement(FlowProvider, { runtime: rt2 }, React.createElement(Probe)),
          );
          const restoredView = v2.container.querySelector("pre")?.textContent;
          expect(restoredView).toBe(updatedView);
        }
      } finally {
        await v1?.unmount().catch(() => undefined);
        await v2?.unmount().catch(() => undefined);
        await Effect.runPromise(rt1.dispose()).catch(() => undefined);
        if (rt2 !== undefined) await Effect.runPromise(rt2.dispose()).catch(() => undefined);
      }
    });
  }

  it("shop checkout-view mounts with payment lookup none, adds cart items, and starts Pay over IndexedDB", async () => {
    const { CheckoutPage } = await import(/* @vite-ignore */ CHECKOUT_VIEW);
    await loadReact();
    const { store } = await import("../../../fixtures/shop/app.ts");
    const { ShopFake } = await import("../../../fixtures/services/shop/server/layer.ts");
    const { CartFake } = await import("../../../fixtures/shop/server/layer.ts");

    const database = `checkout-view-${Date.now()}`;
    const fakes = Layer.provide(Layer.mergeAll(ShopFake, CartFake), Fake.world as never);
    const setup = runtimeSetup({
      app: store,
      services: Layer.merge(fakes, layerIndexedDb({ database })),
      scope: "shop",
      persistence: { captureMs: 0 },
    });

    const mounted = await renderDom(
      React.createElement(CheckoutPage, { setup, startPayment: false }),
    );
    try {
      await sleep(30);
      expect(mounted.container.querySelector("[data-payment]")?.getAttribute("data-payment")).toBe(
        "none",
      );

      const addButton = Array.from(mounted.container.querySelectorAll("button")).find(
        (b) => b.textContent === "Add item",
      );
      await act(async () => {
        addButton?.click();
        await sleep(40);
      });
      expect(mounted.container.querySelector("[data-count]")?.textContent).toBe("1");

      await mounted.rerender(React.createElement(CheckoutPage, { setup, startPayment: true }));
      const startButton = Array.from(mounted.container.querySelectorAll("button")).find(
        (b) => b.textContent === "Start payment",
      );
      await act(async () => {
        startButton?.click();
        await sleep(60);
      });

      expect(mounted.container.querySelector("[data-payment]")?.getAttribute("data-payment")).toBe(
        "CARD",
      );
    } finally {
      await mounted.unmount();
    }
  });

  it("number-input order-view covers S6 hide-past-grace stepper-first and form-first, Change->Quantity bridge, and StrictMode", async () => {
    const { OrderPage } = await import(/* @vite-ignore */ ORDER_VIEW);
    await loadReact();
    const { orderApp } = await import("../../../fixtures/number-input/order-app.ts");
    const { OrdersApi } = await import("../../../fixtures/number-input/services.ts");

    let releaseSave: (() => void) | undefined;
    const saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });

    const ordersLayer = Layer.succeed(
      OrdersApi,
      OrdersApi.of({
        stock: () => Effect.succeed({ left: 5 }),
        save: () => Effect.promise(() => saveGate),
      }),
    );

    const database = `order-view-${Date.now()}`;
    const setup = runtimeSetup({
      app: orderApp,
      services: Layer.merge(ordersLayer, layerIndexedDb({ database })),
      scope: "orders",
      persistence: { captureMs: 0 },
    });

    const mounted = await renderDom(
      React.createElement(
        React.StrictMode,
        null,
        React.createElement(OrderPage, { setup, showForm: true, showSteppers: true }),
      ),
    );
    try {
      await sleep(30);

      const input = mounted.container.querySelector<HTMLInputElement>('input[name="product"]');
      expect(input).not.toBeNull();
      const form = mounted.container.querySelector("form");
      const saveButton = Array.from(mounted.container.querySelectorAll("button")).find(
        (b) => b.textContent === "Save",
      );

      await act(async () => {
        input!.value = "apples";
        form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        await sleep(40);
      });
      expect(mounted.container.querySelector('[data-product="apples"]')).not.toBeNull();

      // Stepper + exercises Change -> Quantity useEffect bridge.
      const moreApples = mounted.container.querySelector<HTMLButtonElement>(
        '[aria-label="more apples"]',
      );
      await act(async () => {
        moreApples?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        moreApples?.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
        await sleep(30);
      });
      expect(mounted.container.querySelector('[data-product="apples"] output')?.textContent).toBe(
        "2",
      );

      await act(async () => {
        saveButton?.click();
        await sleep(20);
      });
      expect(mounted.container.querySelector("form")?.getAttribute("data-save")).toBe("Pending");

      // Stepper-first hide past freeGrace, then form-first hide past freeGrace while save is held.
      await mounted.rerender(
        React.createElement(
          React.StrictMode,
          null,
          React.createElement(OrderPage, { setup, showForm: true, showSteppers: false }),
        ),
      );
      await act(async () => {
        await sleep(GRACE_WAIT_MS);
      });
      await mounted.rerender(
        React.createElement(
          React.StrictMode,
          null,
          React.createElement(OrderPage, { setup, showForm: false, showSteppers: false }),
        ),
      );
      await act(async () => {
        await sleep(GRACE_WAIT_MS);
      });
      await mounted.rerender(
        React.createElement(
          React.StrictMode,
          null,
          React.createElement(OrderPage, { setup, showForm: true, showSteppers: true }),
        ),
      );
      await act(async () => {
        releaseSave?.();
        await saveGate;
        await sleep(40);
      });
      expect(mounted.container.querySelector("form")?.getAttribute("data-save")).toBe("Idle");
    } finally {
      await mounted.unmount();
    }
  });

  it("session workspace-view mounts singleton tree, nullable lookup, and ProviderGrace switch", async () => {
    const { WorkspacePage } = await import(/* @vite-ignore */ WORKSPACE_VIEW);
    await loadReact();
    const { workspace } = await import("../../../fixtures/session/app.ts");
    const { IdentityFake, WorkspaceFake } =
      await import("../../../fixtures/session/server/layer.ts");

    let loadsA = 0;
    const countingDb = (database: string, onLoad: () => void) =>
      Layer.effect(
        Store,
        Effect.map(Effect.service(Store), (inner) =>
          Store.of({
            load: Effect.tap(inner.load, () => Effect.sync(onLoad)),
            write: inner.write,
            clear: inner.clear,
          }),
        ),
      ).pipe(Layer.provide(layerIndexedDb({ database })));

    const makeSetup = (scope: string, db: Layer.Layer<Store, never, never>) =>
      runtimeSetup({
        app: workspace,
        services: Layer.merge(
          Layer.provide(Layer.mergeAll(IdentityFake, WorkspaceFake), Fake.world as never),
          db,
        ),
        scope,
        persistence: { captureMs: 0 },
      });

    const dbA = `workspace-a-${Date.now()}`;
    const setupA = makeSetup(
      "a",
      countingDb(dbA, () => void (loadsA += 1)),
    );
    const setupB = makeSetup("b", layerIndexedDb({ database: `workspace-b-${Date.now()}` }));

    const mounted = await renderDom(
      React.createElement(WorkspacePage, { setup: setupA, showBadge: true, ensureGuest: false }),
    );
    try {
      await sleep(30);
      expect(loadsA).toBe(1);
      expect(
        mounted.container.querySelector("[data-guest-badge]")?.getAttribute("data-guest-badge"),
      ).toBe("none");

      const renameTeam = Array.from(mounted.container.querySelectorAll("button")).find(
        (b) => b.textContent === "Name team",
      );
      await act(async () => {
        renameTeam?.click();
        await sleep(40);
      });
      expect(
        mounted.container.querySelector('[data-badge="main"]')?.getAttribute("data-team"),
      ).toBe("Core");

      await mounted.rerender(
        React.createElement(WorkspacePage, { setup: setupA, showBadge: true, ensureGuest: true }),
      );
      await sleep(30);
      expect(
        mounted.container.querySelector("[data-guest-badge]")?.getAttribute("data-guest-badge"),
      ).not.toBe("none");

      // Scope switch within freeGrace keeps live Runtime (loadsA === 1); past freeGrace disposes A,
      // then returning to A boots a fresh Runtime (loadsA === 2) and restores Core from IndexedDB.
      await mounted.rerender(
        React.createElement(WorkspacePage, { setup: setupB, showBadge: true, ensureGuest: false }),
      );
      await mounted.rerender(
        React.createElement(WorkspacePage, { setup: setupA, showBadge: true, ensureGuest: false }),
      );
      expect(loadsA).toBe(1);
      expect(
        mounted.container.querySelector('[data-badge="main"]')?.getAttribute("data-team"),
      ).toBe("Core");

      await mounted.rerender(
        React.createElement(WorkspacePage, { setup: setupB, showBadge: true, ensureGuest: false }),
      );
      await act(async () => {
        await sleep(GRACE_WAIT_MS);
      });
      await mounted.rerender(
        React.createElement(WorkspacePage, { setup: setupA, showBadge: true, ensureGuest: false }),
      );
      await sleep(40);
      expect(loadsA).toBe(2);
      expect(
        mounted.container.querySelector('[data-badge="main"]')?.getAttribute("data-team"),
      ).toBe("Core");
    } finally {
      await mounted.unmount();
    }
  });
});
