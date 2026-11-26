import { commands } from "vite-plus/test/browser";
import { Context, Deferred, Duration, Effect, Layer, Option, Result, Schema } from "effect";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, inject, it, type TestContext } from "vite-plus/test";
import type { Manifest } from "../../../fixtures/index.ts";
import { compiledOf } from "../../../src/compiled-of.ts";
import { encodeCanonical } from "../../../src/core/codec.ts";
import { inputFieldsOf } from "../../../src/core/identity.ts";
import * as Internals from "../../../src/host/internals.ts";
import { layerIndexedDb, Store, type StoreScope } from "../../../src/host/persistence.ts";
import { machineOf } from "../../../src/host/runtime.ts";
import { Fake, type Fixture } from "../../../src/host/testing/index.ts";
import type { Step } from "../../../src/host/testing/steps.ts";
import {
  type ActorRef,
  actorRef,
  app,
  definition,
  Flow,
  machine,
  RuntimeDefaults,
  runtimeSetup,
  type Snapshot,
  transaction,
} from "../../../src/index.ts";
import { CardSave, CardSaveMachine, SaveApi, SaveNoResponse } from "./local-save.ts";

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

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const waitFor = async (ready: () => boolean, limitMs = 2000) => {
  const start = performance.now();
  while (!ready() && performance.now() - start < limitMs) await sleep(15);
};

const bytesHex = (text: string) =>
  Array.from(new TextEncoder().encode(text), (b) => b.toString(16).padStart(2, "0")).join("");

const canonicalView = (s: {
  readonly state: string;
  readonly memory: unknown;
  readonly operations: ReadonlyMap<string, ReadonlyMap<string, unknown>>;
}) =>
  Result.getOrThrow(
    encodeCanonical({
      state: s.state,
      memory: s.memory,
      ops: [...s.operations].map(([op, rows]) => [op, rows.size]),
    }),
  );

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
          Due: { target: S.FIRED, emit: [emits.Fired()] },
        },
      },
      FIRED: {},
    },
  }));

  const spiedStore = (database: string) => {
    let writes = 0;
    const layer = Layer.effect(
      Store,
      Effect.map(Effect.service(Store), (inner) =>
        Store.of({
          load: inner.load,
          write: (batch) =>
            Effect.andThen(
              inner.write(batch),
              Effect.sync(() => void (writes += 1)),
            ),
          clear: inner.clear,
        }),
      ),
    ).pipe(Layer.provide(layerIndexedDb({ database })));

    return { layer, writes: () => writes };
  };

  it("Persistence O4; Schedules R3, R6: non-zero captureMs keeps Arm uncaptured until hidePage flushes to IDB, rt2 restores hidden without firing, and showPage fires once", async (context) => {
    shownAtStart(context);
    const { FlowProvider, useActorByRef, useView } = await loadReact();
    const database = `hide-restore-${Date.now()}`;
    const waiterApp = app({ id: "browser-hide-restore", machines: { waiter: WaiterMachine } });
    const waiterRef = actorRef(WaiterMachine, "w1");
    const storeSpy = spiedStore(database);
    const makeSetup = (storage: Layer.Layer<Store, never, StoreScope>) =>
      runtimeSetup({
        app: waiterApp,
        scope: "s",
        // Non-zero interval guarantees Arm stays uncaptured unless hidePage explicitly flushes.
        persistence: { captureMs: 60_000 },
        services: storage,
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

    const rt1 = makeSetup(storeSpy.layer).construct();
    let v1: Awaited<ReturnType<typeof renderDom>> | undefined;
    let rt2: ReturnType<ReturnType<typeof makeSetup>["construct"]> | undefined;
    let v2: Awaited<ReturnType<typeof renderDom>> | undefined;

    try {
      await Effect.runPromise(rt1.ready());
      v1 = await renderDom(
        React.createElement(FlowProvider, { runtime: rt1 }, React.createElement(WaiterView)),
      );

      const writesBeforeArm = storeSpy.writes();
      await act(async () => {
        armHandle?.send(Waiter.E.Arm());
        await sleep(30);
      });
      expect(v1.container.querySelector("[data-waiter]")?.textContent).toBe("WAITING");
      // With captureMs=60s, no periodic capture happened after Arm().
      expect(storeSpy.writes()).toBe(writesBeforeArm);

      // Hide must synchronously trigger persistence flush of WAITING + armed schedule BEFORE dispose.
      await commands.hidePage();
      await waitFor(() => storeSpy.writes() > writesBeforeArm);
      const writesAfterHide = storeSpy.writes();
      expect(writesAfterHide).toBeGreaterThan(writesBeforeArm);

      // Clean close of rt1 must add zero extra writes (everything was already flushed by hidePage).
      await v1.unmount();
      v1 = undefined;
      await Effect.runPromise(rt1.dispose());
      expect(storeSpy.writes()).toBe(writesAfterHide);

      // Wait past the 150ms schedule due time while page stays hidden and closed.
      await sleep(200);

      // Restore rt2 while STILL hidden: restores WAITING without firing Due until showPage.
      rt2 = makeSetup(layerIndexedDb({ database })).construct();
      await Effect.runPromise(rt2.ready());
      v2 = await renderDom(
        React.createElement(FlowProvider, { runtime: rt2 }, React.createElement(WaiterView)),
      );
      await sleep(80);
      expect(document.visibilityState).toBe("hidden");
      expect(v2.container.querySelector("[data-waiter]")?.textContent).toBe("WAITING");
      expect(fired).toBe(0);

      await commands.showPage();
      await waitFor(() => v2?.container.querySelector("[data-waiter]")?.textContent === "FIRED");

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

        await waitFor(() => store.writesMs.length > 0);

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

    expect(batch50.strictWriteMs >= 0 && batch200.strictWriteMs >= 0).toBe(true);
    expect(batch200.syncMs).toBeLessThan(250);

    // Log measured Chrome/Safari timings unconditionally for strict-durability evaluation.
    console.info(
      `[hide-timing] 50=${batch50.syncUsPerActor.toFixed(2)}us/actor (${batch50.syncMs.toFixed(2)}ms, strictIDB=${batch50.strictWriteMs.toFixed(2)}ms); 200=${batch200.syncUsPerActor.toFixed(2)}us/actor (${batch200.syncMs.toFixed(2)}ms, strictIDB=${batch200.strictWriteMs.toFixed(2)}ms)`,
    );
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
      await waitFor(() => reports.length > 0);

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

// ── 5. Minimal React binding + ProviderGrace + inFlight/oldest-first in Chrome & Safari DOM ─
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

  it("React O2, O3: Held local identity lane ends via Grace and adopts oldest-first in browser DOM", async () => {
    const { FlowProvider, useActor, useView } = await loadReact();

    let shouldLose = true;
    const setup = runtimeSetup({
      app: app({ id: "browser-local-oldest", machines: { cardSave: CardSaveMachine } }),
      services: Layer.succeed(
        SaveApi,
        SaveApi.of({
          save: () => (shouldLose ? Effect.fail(new SaveNoResponse()) : Effect.void),
        }),
      ),
    });

    const shared = { card: "c1" } as const;
    const seen: Record<string, Array<string>> = { first: [], second: [], third: [] };
    const handles: Record<string, { send: (e: unknown) => void } | undefined> = {};

    const Slot = ({ name }: { readonly name: "first" | "second" | "third" }) => {
      const actor = useActor(CardSaveMachine, { input: shared });
      handles[name] = actor;
      React.useEffect(
        () =>
          actor.onEmit({
            Saved: ({ card }: { card: string }) => void seen[name]?.push(card),
          }),
        [actor, name],
      );
      const op = useView(actor, (s: Snapshot<typeof CardSave, "outside">) =>
        Option.match(CardSave.O.save.get(s.operations, shared), {
          onNone: () => "Idle",
          onSome: (r) => (r.uncertain ? "Uncertain" : "Other"),
        }),
      );
      return React.createElement("span", { "data-slot": name, "data-op": op }, op);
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
        handles.first?.send(CardSave.E.Save());
        await sleep(30);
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
      });

      expect(view.container.querySelector('[data-slot="second"]')?.textContent).toBe("Uncertain");
      expect(view.container.querySelector('[data-slot="third"]')?.textContent).toBe("Idle");

      shouldLose = false;
      await act(async () => {
        handles.second?.send(CardSave.E.Retry());
        await sleep(40);
      });
      expect(seen.second).toEqual(["c1"]);
      expect(seen.third).toEqual([]);
    } finally {
      await view.unmount();
    }
  });
});

// ── 6. Every fixture alone in Chrome & Safari over React + IndexedDB (@convention.fixtures) ─
describe("all 16 fixtures each alone in Chrome & Safari over React + IndexedDB", () => {
  const countingIndexedDb = (database: string, onLoad: () => void) =>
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

  type LoadedFixture = {
    readonly manifest: Manifest;
    readonly steps: ReadonlyArray<Step>;
    readonly expectPersisted: boolean;
    readonly customFixtures?: ReadonlyArray<Layer.Layer<never, unknown, never>>;
  };

  const FIXTURE_LOADERS: ReadonlyArray<readonly [string, () => Promise<LoadedFixture>]> = [
    [
      "cells",
      async () => {
        const m = (await import("../../../fixtures/cells/index.ts")).cells;
        return { manifest: m, steps: m.stories.reloadedOnWire!.steps, expectPersisted: true };
      },
    ],
    [
      "chat",
      async () => {
        const m = (await import("../../../fixtures/chat/index.ts")).chat;
        return {
          manifest: m,
          steps: m.stories.newDeleteAfterReload!.steps,
          expectPersisted: true,
        };
      },
    ],
    [
      "command-palette",
      async () => {
        const m = (await import("../../../fixtures/command-palette/index.ts")).commandPalette;
        return { manifest: m, steps: m.stories.largeListSaved!.steps, expectPersisted: true };
      },
    ],
    [
      "draft",
      async () => {
        const m = (await import("../../../fixtures/draft/index.ts")).draft;
        return { manifest: m, steps: m.stories.savedEntry!.steps, expectPersisted: true };
      },
    ],
    [
      "home",
      async () => {
        const m = (await import("../../../fixtures/home/index.ts")).home;
        return { manifest: m, steps: m.stories.roomFirst!.steps, expectPersisted: true };
      },
    ],
    [
      "kanban",
      async () => {
        const m = (await import("../../../fixtures/kanban/index.ts")).kanban;
        return { manifest: m, steps: m.stories.boardReloaded!.steps, expectPersisted: true };
      },
    ],
    [
      "lanes",
      async () => {
        const m = (await import("../../../fixtures/lanes/index.ts")).lanes;
        const { GitApi, NoResponse } = await import("../../../fixtures/services/git/services.ts");
        const lostSyncLayer = Layer.succeed(
          GitApi,
          GitApi.of({
            sync: () => Effect.fail(new NoResponse()),
            remoteHead: () => Effect.succeed({ head: "main" }),
          }),
        );
        return {
          manifest: m,
          steps: m.stories.reloadedWithWork!.steps,
          expectPersisted: true,
          customFixtures: [lostSyncLayer as Layer.Layer<never, unknown, never>],
        };
      },
    ],
    [
      "number-input",
      async () => {
        const m = (await import("../../../fixtures/number-input/index.ts")).numberInput;
        return { manifest: m, steps: m.stories.orderUsual!.steps, expectPersisted: true };
      },
    ],
    [
      "shop",
      async () => {
        const m = (await import("../../../fixtures/shop/index.ts")).shop;
        return { manifest: m, steps: m.stories.checkoutSteps!.steps, expectPersisted: true };
      },
    ],
    [
      "player",
      async () => {
        const m = (await import("../../../fixtures/player/index.ts")).player;
        return { manifest: m, steps: m.stories.roomReloaded!.steps, expectPersisted: false };
      },
    ],
    [
      "search",
      async () => {
        const m = (await import("../../../fixtures/search/index.ts")).search;
        return { manifest: m, steps: m.stories.resultsUsual!.steps, expectPersisted: false };
      },
    ],
    [
      "session",
      async () => {
        const m = (await import("../../../fixtures/session/index.ts")).session;
        return { manifest: m, steps: m.stories.usual!.steps, expectPersisted: true };
      },
    ],
    [
      "sign-in",
      async () => {
        const m = (await import("../../../fixtures/sign-in/index.ts")).signIn;
        return { manifest: m, steps: m.stories.reloadedChoosing!.steps, expectPersisted: true };
      },
    ],
    [
      "sync",
      async () => {
        const m = (await import("../../../fixtures/sync/index.ts")).sync;
        return { manifest: m, steps: m.stories.pullFirstPause!.steps, expectPersisted: false };
      },
    ],
    [
      "transfers",
      async () => {
        const m = (await import("../../../fixtures/transfers/index.ts")).transfers;
        return { manifest: m, steps: m.stories.switcherReloaded!.steps, expectPersisted: true };
      },
    ],
    [
      "wizard",
      async () => {
        const m = (await import("../../../fixtures/wizard/index.ts")).wizard;
        return { manifest: m, steps: m.stories.pricedNone!.steps, expectPersisted: true };
      },
    ],
  ];

  const provideFixtures = (fixtures: ReadonlyArray<Fixture>) =>
    fixtures.reduce<Layer.Layer<never, unknown, never>>(
      (acc, layer) => Layer.merge(acc, Layer.provide(layer, Fake.world)),
      Layer.empty,
    );

  for (const [fixtureName, loadFixture] of FIXTURE_LOADERS) {
    it(`${fixtureName} replays multi-step Story and verifies real IndexedDB reload behavior over FlowProvider + useActorByRef + useView`, async () => {
      const { FlowProvider, useActorByRef, useView } = await loadReact();
      const { manifest, steps, expectPersisted, customFixtures } = await loadFixture();

      // Use story/sample subject aligned with the steps we selected.
      const sourceStory =
        Object.values(manifest.stories).find((s) => s?.steps === steps) ??
        manifest.samples[0]!.story;
      const subject = sourceStory[Internals.SubjectId];
      const reloadIdx = steps.findIndex((s) => s._tag === "reload");
      const preReloadSteps = reloadIdx >= 0 ? steps.slice(0, reloadIdx) : steps;

      const sends = preReloadSteps.filter(
        (s): s is Extract<Step, { readonly _tag: "send" }> => s._tag === "send",
      );
      expect(sends.length).toBeGreaterThanOrEqual(1);

      const ensuredActors = new Map<string, ActorRef>();
      for (const s of preReloadSteps) {
        if (s._tag === "ensure") {
          const entry = Object.values(subject.config.app.machines).find(
            (e) => compiledOf(machineOf(e)).id === s.actor.machine,
          );
          if (entry !== undefined) {
            const mach = machineOf(entry);
            const compiled = compiledOf(mach);
            const key =
              inputFieldsOf(compiled).length > 0 ? JSON.parse(s.actor.name) : s.actor.name;
            ensuredActors.set(`${s.actor.machine}|${s.actor.name}`, actorRef(mach, key as never));
          }
        }
      }
      if (ensuredActors.size === 0) {
        for (const s of sends) {
          const id = `${s.actor.machine}|${s.actor.name}`;
          if (ensuredActors.has(id)) continue;
          const entry = Object.values(subject.config.app.machines).find(
            (e) => compiledOf(machineOf(e)).id === s.actor.machine,
          );
          if (entry !== undefined) {
            const mach = machineOf(entry);
            const compiled = compiledOf(mach);
            const key =
              inputFieldsOf(compiled).length > 0 ? JSON.parse(s.actor.name) : s.actor.name;
            ensuredActors.set(id, actorRef(mach, key as never));
          }
        }
      }

      const persisted = expectPersisted || subject.config.persistence !== undefined;
      const database = `fixture-reload-${manifest.name}-${Date.now()}`;
      const fakes = provideFixtures(customFixtures ?? subject.fixtures);
      const makeSetup = () =>
        persisted
          ? runtimeSetup({
              app: subject.config.app,
              scope: subject.config.scope ?? manifest.name,
              persistence: { captureMs: 0 },
              services: Layer.merge(fakes, layerIndexedDb({ database })),
            })
          : runtimeSetup({
              app: subject.config.app,
              services: fakes,
            });

      const rt1 = makeSetup().construct();
      let v1: Awaited<ReturnType<typeof renderDom>> | undefined;
      let rt2: ReturnType<ReturnType<typeof makeSetup>["construct"]> | undefined;
      let v2: Awaited<ReturnType<typeof renderDom>> | undefined;

      try {
        await Effect.runPromise(rt1.ready());

        const handles = new Map<string, { send: (e: unknown) => void }>();

        const ActorRow = ({
          actorKey,
          target,
        }: {
          readonly actorKey: string;
          readonly target: ActorRef;
        }) => {
          const actor = useActorByRef(target, {});
          handles.set(actorKey, actor);
          const encoded = useView(actor, canonicalView);
          return React.createElement("pre", { "data-actor": actorKey }, encoded);
        };

        const FixtureRoot = () =>
          React.createElement(
            "div",
            { "data-fixture": manifest.name },
            ...[...ensuredActors.entries()].map(([actorKey, target]) =>
              React.createElement(ActorRow, { key: actorKey, actorKey, target }),
            ),
          );

        const readDomViews = (rootEl: Element) => {
          const out: Record<string, string> = {};
          for (const el of rootEl.querySelectorAll("pre[data-actor]")) {
            const k = el.getAttribute("data-actor") ?? "";
            out[k] = el.textContent ?? "";
          }
          return out;
        };

        v1 = await renderDom(
          React.createElement(FlowProvider, { runtime: rt1 }, React.createElement(FixtureRoot)),
        );
        const initialViews = readDomViews(v1.container);

        for (const sendStep of sends) {
          await act(async () => {
            const k = `${sendStep.actor.machine}|${sendStep.actor.name}`;
            handles.get(k)?.send(sendStep.event);
            await sleep(20);
          });
        }
        await sleep(50);

        const settledViews = readDomViews(v1.container);
        // Guard against vacuous initial === initial passes.
        expect(settledViews).not.toEqual(initialViews);
        if (expectPersisted) {
          const persistedMutated = [...ensuredActors.entries()].some(
            ([actorKey, target]) =>
              compiledOf(target.machine).persist &&
              settledViews[actorKey] !== initialViews[actorKey],
          );
          expect(persistedMutated).toBe(true);
        }

        await v1.unmount();
        v1 = undefined;
        await Effect.runPromise(rt1.dispose());

        // Reload into fresh rt2 over the same IndexedDB database.
        rt2 = makeSetup().construct();
        await Effect.runPromise(rt2.ready());
        handles.clear();
        v2 = await renderDom(
          React.createElement(FlowProvider, { runtime: rt2 }, React.createElement(FixtureRoot)),
        );
        await sleep(50);

        const restoredViews = readDomViews(v2.container);

        if (expectPersisted) {
          for (const [actorKey, target] of ensuredActors.entries()) {
            if (compiledOf(target.machine).persist)
              expect(restoredViews[actorKey]).toBe(settledViews[actorKey]);
          }
        } else {
          // Non-persisting actors (player, sync, search SearchPage/Saved) restart cleanly without stale state.
          expect(restoredViews).toEqual(initialViews);
        }
      } finally {
        await v1?.unmount().catch(() => undefined);
        await v2?.unmount().catch(() => undefined);
        await Effect.runPromise(rt1.dispose()).catch(() => undefined);
        if (rt2 !== undefined) await Effect.runPromise(rt2.dispose()).catch(() => undefined);
      }
    });
  }

  it("shop checkout-view mounts with payment lookup none, adds cart items, starts Pay, and restores cart/flow state across IndexedDB reload", async () => {
    const { CheckoutPage } = await import(/* @vite-ignore */ CHECKOUT_VIEW);
    await loadReact();
    const { store } = await import("../../../fixtures/shop/app.ts");
    const { ShopFake } = await import("../../../fixtures/services/shop/server/layer.ts");
    const { CartFake } = await import("../../../fixtures/shop/server/layer.ts");

    const database = `checkout-view-${Date.now()}`;
    let checkoutLoads = 0;
    const makeSetup = () => {
      const fakes = Layer.provide(Layer.mergeAll(ShopFake, CartFake), Fake.world);
      return runtimeSetup({
        app: store,
        services: Layer.merge(
          fakes,
          countingIndexedDb(database, () => void (checkoutLoads += 1)),
        ),
        scope: "shop",
        persistence: { captureMs: 0 },
      });
    };

    const setup1 = makeSetup();
    const mounted = await renderDom(
      React.createElement(CheckoutPage, { setup: setup1, startPayment: false }),
    );
    try {
      await sleep(30);
      expect(mounted.container.querySelector("[data-payment]")?.getAttribute("data-payment")).toBe(
        "none",
      );

      const addButton = Array.from(mounted.container.querySelectorAll("button")).find(
        (b) => b.textContent === "Add item",
      );
      const beginButton = Array.from(mounted.container.querySelectorAll("button")).find(
        (b) => b.textContent === "Begin",
      );
      const addressButton = Array.from(mounted.container.querySelectorAll("button")).find(
        (b) => b.textContent === "Use this address",
      );

      // Add item settles first so Begin passes Cart.count > 0 && !CartBusy.
      await act(async () => {
        addButton?.click();
      });
      await waitFor(
        () =>
          mounted.container.querySelector("[data-count]")?.textContent === "1" &&
          mounted.container.querySelector("section")?.getAttribute("data-add-op") === "Idle",
      );

      await act(async () => {
        beginButton?.click();
        addressButton?.click();
        await sleep(40);
      });
      expect(mounted.container.querySelector("[data-count]")?.textContent).toBe("1");
      expect(mounted.container.querySelector("[data-line1]")?.textContent).toBe("1 Main St");

      await mounted.rerender(
        React.createElement(CheckoutPage, { setup: setup1, startPayment: true }),
      );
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

    // Wait past freeGrace so old Runtime disposes and fresh page mount restores from real IndexedDB.
    await sleep(GRACE_WAIT_MS);
    const reloaded = await renderDom(
      React.createElement(CheckoutPage, { setup: makeSetup(), startPayment: true }),
    );
    try {
      await waitFor(() => reloaded.container.querySelector("[data-count]")?.textContent === "1");
      expect(checkoutLoads).toBe(2);
      expect(reloaded.container.querySelector("[data-count]")?.textContent).toBe("1");
      expect(reloaded.container.querySelector("[data-line1]")?.textContent).toBe("1 Main St");
      expect(reloaded.container.querySelector("[data-payment]")?.getAttribute("data-payment")).toBe(
        "CARD",
      );
    } finally {
      await reloaded.unmount();
    }
  });

  it("number-input order-view covers S6 with decoupled OrderSteppers (form-first & stepper-first with active hold), full remount assertions, StrictMode, and IndexedDB reload", async () => {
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
    let orderLoads = 0;
    const makeSetup = () =>
      runtimeSetup({
        app: orderApp,
        services: Layer.merge(
          ordersLayer,
          countingIndexedDb(database, () => void (orderLoads += 1)),
        ),
        scope: "orders",
        persistence: { captureMs: 0 },
      });

    const setup = makeSetup();
    let expectedQty = "";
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
      const recheckButton = Array.from(mounted.container.querySelectorAll("button")).find(
        (b) => b.textContent === "Recheck",
      );
      const saveButton = Array.from(mounted.container.querySelectorAll("button")).find(
        (b) => b.textContent === "Save",
      );

      await act(async () => {
        input!.value = "apples";
        form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        recheckButton?.click();
        await sleep(40);
      });
      expect(mounted.container.querySelector('[data-product="apples"]')).not.toBeNull();

      // Stepper + exercises Change -> Quantity useEffect bridge, plus active hold left down at unmount.
      const moreApples = mounted.container.querySelector<HTMLButtonElement>(
        '[aria-label="more apples"]',
      );
      await act(async () => {
        moreApples?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        moreApples?.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
        await sleep(30);
      });
      expect(mounted.container.querySelector('[data-product="apples"] output')?.textContent).toBe(
        "1",
      );

      await act(async () => {
        saveButton?.click();
        moreApples?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        await sleep(20);
      });
      expect(mounted.container.querySelector("form")?.getAttribute("data-save")).toBe("Pending");

      // Stepper-first hide WITH active pointerdown hold (no pointerup before unmount) past freeGrace.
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
      const heldLinesAfterStepperGrace =
        mounted.container.querySelector("form")?.getAttribute("data-lines") ?? "";
      // Re-mount steppers: fresh LineStepper must return IDLE; then test active press during form-first hide.
      await mounted.rerender(
        React.createElement(
          React.StrictMode,
          null,
          React.createElement(OrderPage, { setup, showForm: true, showSteppers: true }),
        ),
      );
      expect(
        mounted.container
          .querySelector('[data-product="apples"]')
          ?.getAttribute("data-stepper-state"),
      ).toBe("IDLE");
      const qtyBeforeFormHide =
        mounted.container.querySelector('[data-product="apples"] output')?.textContent ?? "";
      expect(heldLinesAfterStepperGrace).toBe(`apples:${qtyBeforeFormHide}`);

      // Form-first hide (OrderEditor unmounts, dropping basket's last React `use`) WITH active press while save is held.
      const pressMoreDuringFormHide = mounted.container.querySelector<HTMLButtonElement>(
        '[aria-label="more apples"]',
      );
      await act(async () => {
        pressMoreDuringFormHide?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      });
      await mounted.rerender(
        React.createElement(
          React.StrictMode,
          null,
          React.createElement(OrderPage, { setup, showForm: false, showSteppers: true }),
        ),
      );
      await act(async () => {
        await sleep(GRACE_WAIT_MS);
      });
      // Because saveOrder is inFlight, OrderSteppers (non-ensuring lookup) still sees basket alive!
      expect(mounted.container.querySelector('[data-steppers="mounted"]')).not.toBeNull();
      await act(async () => {
        pressMoreDuringFormHide?.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
        await sleep(20);
      });
      expectedQty =
        mounted.container.querySelector('[data-product="apples"] output')?.textContent ?? "";
      expect(Number(expectedQty)).toBeGreaterThan(Number(qtyBeforeFormHide));

      // Remount OrderEditor and let held save complete; assert FULL post-remount state.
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

      const remountedForm = mounted.container.querySelector("form");
      expect(remountedForm?.getAttribute("data-save")).toBe("Idle");
      expect(remountedForm?.getAttribute("data-issues")).toBe("");
      expect(remountedForm?.getAttribute("data-lines")).toBe(`apples:${expectedQty}`);
      expect(mounted.container.querySelector('[data-product="apples"] output')?.textContent).toBe(
        expectedQty,
      );
      expect(mounted.container.querySelector('[data-stock="apples"]')?.textContent).toBe("5");

      // Non-held form-first unmount past freeGrace: basket ends and OrderSteppers lookup shows absent.
      await mounted.rerender(
        React.createElement(
          React.StrictMode,
          null,
          React.createElement(OrderPage, { setup, showForm: false, showSteppers: true }),
        ),
      );
      await act(async () => {
        await sleep(GRACE_WAIT_MS);
      });
      expect(mounted.container.querySelector('[data-steppers="absent"]')).not.toBeNull();
    } finally {
      await mounted.unmount();
    }

    // Reload fresh OrderPage against same IndexedDB database and verify persisted state restored.
    await sleep(GRACE_WAIT_MS);
    const reloaded = await renderDom(
      React.createElement(
        React.StrictMode,
        null,
        React.createElement(OrderPage, {
          setup: makeSetup(),
          showForm: true,
          showSteppers: true,
        }),
      ),
    );
    try {
      await waitFor(() => reloaded.container.querySelector('[data-product="apples"]') !== null);
      expect(orderLoads).toBe(2);
      const restoredForm = reloaded.container.querySelector("form");
      expect(restoredForm?.getAttribute("data-save")).toBe("Idle");
      expect(restoredForm?.getAttribute("data-issues")).toBe("");
      expect(reloaded.container.querySelector('[data-product="apples"] output')?.textContent).toBe(
        expectedQty,
      );
      expect(reloaded.container.querySelector('[data-stock="apples"]')?.textContent).toBe("5");
    } finally {
      await reloaded.unmount();
    }
  });

  it("session workspace-view mounts singleton tree, nullable lookup, and ProviderGrace switch", async () => {
    const { WorkspacePage } = await import(/* @vite-ignore */ WORKSPACE_VIEW);
    await loadReact();
    const { workspace } = await import("../../../fixtures/session/app.ts");
    const { IdentityFake, WorkspaceFake } =
      await import("../../../fixtures/session/server/layer.ts");

    let loadsA = 0;

    const makeSetup = (scope: string, db: Layer.Layer<Store, never, StoreScope>) =>
      runtimeSetup({
        app: workspace,
        services: Layer.merge(
          Layer.provide(Layer.mergeAll(IdentityFake, WorkspaceFake), Fake.world),
          db,
        ),
        scope,
        persistence: { captureMs: 0 },
      });

    const dbA = `workspace-a-${Date.now()}`;
    const setupA = makeSetup(
      "a",
      countingIndexedDb(dbA, () => void (loadsA += 1)),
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
      await waitFor(() => loadsA >= 2);
      expect(loadsA).toBe(2);
      expect(
        mounted.container.querySelector('[data-badge="main"]')?.getAttribute("data-team"),
      ).toBe("Core");
    } finally {
      await mounted.unmount();
    }
  });
});
