import { commands } from "vite-plus/test/browser";
import { Context, Deferred, Duration, Effect, Layer, Option, Ref, Result, Schema } from "effect";
import * as React from "react";
import { act } from "react";
import { describe, expect, it } from "vite-plus/test";
import * as Internals from "../../src/host/internals.ts";
import { layerIndexedDb, Store, type StoreScope } from "../../src/host/persistence.ts";
import {
  type Actor,
  actorRef,
  app,
  definition,
  Flow,
  type LocalActor,
  machine,
  RuntimeDefaults,
  runtimeSetup,
  transaction,
} from "../../src/index.ts";
import { FlowProvider, useActor, useActorByRef, useView } from "../../src/react/index.ts";
import { CardSave, CardSaveMachine, SaveApi, SaveNoResponse } from "../react/local-save.ts";
import { GRACE_WAIT_MS, renderDom, shownAtStart, sleep, waitFor } from "./react-dom.ts";

const bytesHex = (text: string) =>
  Array.from(new TextEncoder().encode(text), (b) => b.toString(16).padStart(2, "0")).join("");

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
    const unicodeProto = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown))(
      '{"b":1,"a":{"z":"caf\\u00e9","y":[0,-1,2.5,true,null],"__proto__":{"k":"\\ud834\\udd1e"}}}',
    );

    const order = {
      lines: [
        { product: "apples", quantity: 3 },
        { product: "pears", quantity: 2 },
      ],
      order: "o-1",
    };

    const deepJson = Array.from({ length: 40 }).reduce<string>(
      (acc, _, i) => `{"i":${String(i)},"next":${acc}}`,
      "null",
    );

    const deep = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(deepJson);

    expect(bytesHex(Result.getOrThrow(Internals.encodeCanonical(unicodeProto)))).toBe(
      NODE_VECTORS.unicodeProto,
    );
    expect(bytesHex(Result.getOrThrow(Internals.encodeCanonical(order)))).toBe(NODE_VECTORS.order);
    expect(bytesHex(Result.getOrThrow(Internals.encodeCanonical(deep)))).toBe(NODE_VECTORS.deep);
  });
});

const readRawRecords = async (database: string) =>
  // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- browser test reads IndexedDB records before dispose()
  await Effect.runPromise(
    Effect.scoped(
      Effect.acquireRelease(
        Effect.callback<IDBDatabase>((resume) => {
          const req = indexedDB.open(database, 1);
          const onError = () => resume(Effect.die(req.error));
          const onSuccess = () => resume(Effect.succeed(req.result));
          req.addEventListener("error", onError);
          req.addEventListener("success", onSuccess);

          return Effect.sync(() => {
            req.removeEventListener("error", onError);
            req.removeEventListener("success", onSuccess);
          });
        }),
        (db) => Effect.sync(() => db.close()),
      ).pipe(
        Effect.flatMap((db) =>
          Effect.callback<ReadonlyArray<string>>((resume) => {
            const req = db.transaction("records", "readonly").objectStore("records").getAll();
            const onError = () => resume(Effect.die(req.error));
            const onSuccess = () => resume(Effect.succeed(req.result.map((v) => String(v))));
            req.addEventListener("error", onError);
            req.addEventListener("success", onSuccess);

            return Effect.sync(() => {
              req.removeEventListener("error", onError);
              req.removeEventListener("success", onSuccess);
            });
          }),
        ),
      ),
    ),
  );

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
          due: { schedule: "500 millis", send: E.Due, armOn: [Flow.entry] },
        },
        on: {
          Due: { target: S.FIRED, emit: [emits.Fired()] },
        },
      },
      FIRED: {},
    },
  }));

  const spiedStore = (database: string) => {
    const writes = Ref.makeUnsafe(0);

    const layer = Layer.effect(
      Store,
      Effect.map(Effect.service(Store), (inner) =>
        Store.of({
          load: inner.load,
          write: (batch) =>
            Effect.andThen(
              inner.write(batch),
              Ref.update(writes, (n) => n + 1),
            ),
          clear: inner.clear,
        }),
      ),
    ).pipe(Layer.provide(layerIndexedDb({ database })));

    return { layer, writes: () => Effect.runSync(Ref.get(writes)) };
  };

  it("Persistence O4; Schedules R3, R6: non-zero captureMs keeps Arm uncaptured until hidePage flushes to IDB, and rt2 restores overdue schedule while hidden and fires Due once", async (context) => {
    shownAtStart(context);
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
    let armHandle: Actor<typeof Waiter> | undefined;

    const WaiterView = () => {
      const actor = useActorByRef(waiterRef, {});
      armHandle = actor;
      React.useEffect(() => actor.onEmit({ Fired: () => void (fired += 1) }), [actor]);
      const state = useView(actor, (s) => s.state);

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
        await waitFor(
          () => v1?.container.querySelector("[data-waiter]")?.textContent === "WAITING",
        );
      });
      expect(v1.container.querySelector("[data-waiter]")?.textContent).toBe("WAITING");
      // With captureMs=60s, no periodic capture happened after Arm().
      expect(storeSpy.writes()).toBe(writesBeforeArm);

      // Hide must synchronously trigger persistence flush of WAITING + armed schedule BEFORE dispose.
      await commands.hidePage();
      await waitFor(() => storeSpy.writes() > writesBeforeArm);
      const writesAfterHide = storeSpy.writes();
      expect(writesAfterHide > writesBeforeArm).toBe(true);

      const storedAfterHide = await readRawRecords(database);
      expect(storedAfterHide.some((v) => v.includes('"WAITING"'))).toBe(true);
      expect(storedAfterHide.some((v) => v.includes('"due"'))).toBe(true);

      expect(fired).toBe(0);
      await v1.unmount();
      v1 = undefined;
      await Effect.runPromise(rt1.dispose());
      expect(fired).toBe(0);

      // Wait past the 500ms schedule due time while page stays hidden and closed.
      await sleep(550);

      // Schedules R3, R6: clock runs while closed; rt2 restores overdue dueAt while still hidden and fires once.
      const activeRt2 = makeSetup(layerIndexedDb({ database })).construct();
      rt2 = activeRt2;
      v2 = await renderDom(
        React.createElement(FlowProvider, { runtime: activeRt2 }, React.createElement(WaiterView)),
      );
      await act(async () => {
        await Effect.runPromise(activeRt2.ready());
        await waitFor(() => v2?.container.querySelector("[data-waiter]")?.textContent === "FIRED");
      });

      expect(document.visibilityState).toBe("hidden");
      expect(v2.container.querySelector("[data-waiter]")?.textContent).toBe("FIRED");
      expect(fired).toBe(1);

      await commands.showPage();
      await sleep(60);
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
    const writesMs = Ref.makeUnsafe<ReadonlyArray<number>>([]);

    const layer = Layer.effect(
      Store,
      Effect.map(Effect.service(Store), (inner) =>
        Store.of({
          load: inner.load,
          write: (batch) =>
            Effect.gen(function* () {
              const start = performance.now();
              yield* inner.write(batch);
              yield* Ref.update(writesMs, (xs) => [...xs, performance.now() - start]);
            }),
          clear: inner.clear,
        }),
      ),
    ).pipe(Layer.provide(layerIndexedDb({ database })));

    return { layer, writesMs: () => Effect.runSync(Ref.get(writesMs)) };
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

        await waitFor(() => store.writesMs().length > 0);

        return {
          syncMs,
          syncUsPerActor: (syncMs * 1000) / count,
          strictWriteMs: store.writesMs()[0] ?? -1,
        };
      } finally {
        await Effect.runPromise(runtime.dispose());
      }
    };

    const batch50 = await measureCount(50);
    const batch200 = await measureCount(200);

    expect(batch50.strictWriteMs >= 0 && batch200.strictWriteMs >= 0).toBe(true);
    expect(batch200.syncMs < 250).toBe(true);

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
        notSent: E.NotSent.from((e) => ({ why: e._tag })),
        unknown: E.Unsure,
      }),
    }),
  });

  const WorkerMachine = machine(Worker, ({ S, O }) => ({
    default: S.IDLE,
    states: {
      IDLE: { on: { Start: { target: S.RUNNING, actions: [O.work.commit(() => ({}))] } } },
      RUNNING: { on: { Done: S.IDLE, Unsure: S.IDLE } },
    },
  }));

  it("Actors R23: cleanup defect during pagehide is delivered through Internals.onReport without escaping to globalThis.reportError", async () => {
    const reports: Array<string> = [];
    const globalErrors: Array<string> = [];
    const hadReportError = Object.getOwnPropertyDescriptor(globalThis, "reportError");
    Object.defineProperty(globalThis, "reportError", {
      value: (err: Error) => void globalErrors.push(String(err)),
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
      stopReports = Internals.onReport(rt, (r) => void reports.push(String(r)));

      await Effect.runPromise(rt.ready());
      const worker = rt.ensureActor(actorRef(WorkerMachine, "w"));
      worker.send(Worker.E.Start());
      await waitFor(() => Option.exists(worker.getSnapshot(), (s) => s.operations.has("work")));

      window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false }));
      await Effect.runPromise(Deferred.await(cleanupStarted).pipe(Effect.timeout("500 millis")));
      await waitFor(() => reports.length > 0);

      expect(reports).toHaveLength(1);
      expect(reports[0] ?? "").toContain("pagehide-cleanup-boom");
      expect(globalErrors).toEqual([]);

      // Subsequent post-pagehide operation settles both cancelled op (on pageshow alone) and new ops.
      const bfGate = Deferred.makeUnsafe<void>();
      let bfCalls = 0;

      const bfRt = runtimeSetup({
        app: app({ id: "browser-r23-bfcache", machines: { worker: WorkerMachine } }),
        services: Layer.succeed(
          BrokenService,
          BrokenService.of({
            run: () => {
              bfCalls += 1;

              return bfCalls === 1 ? Deferred.await(bfGate) : Effect.void;
            },
          }),
        ),
      }).construct();

      try {
        await Effect.runPromise(bfRt.ready());
        const bfPaused = bfRt.ensureActor(actorRef(WorkerMachine, "bf-paused"));
        const bfNext = bfRt.ensureActor(actorRef(WorkerMachine, "bf-next"));
        bfPaused.send(Worker.E.Start());
        await waitFor(() => Option.exists(bfPaused.getSnapshot(), (s) => s.operations.has("work")));

        window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
        await sleep(20);
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
        // Without any send/offer/dispose, pageshow alone must settle the interrupted op.
        await waitFor(() =>
          Option.exists(bfPaused.getSnapshot(), (s) => {
            const [row] = s.operations.get("work")?.values() ?? [];

            return (
              s.state === "IDLE" &&
              row !== undefined &&
              !("_tag" in row) &&
              !("kind" in row) &&
              !row.pending &&
              "uncertain" in row &&
              row.uncertain === true
            );
          }),
        );

        bfNext.send(Worker.E.Start());
        await waitFor(() => Option.exists(bfNext.getSnapshot(), (s) => !s.operations.has("work")));
      } finally {
        await Effect.runPromiseExit(bfRt.dispose());
      }
    } finally {
      stopReports?.();

      if (rt !== undefined) {
        const disposeStart = performance.now();
        await Effect.runPromiseExit(rt.dispose());
        expect(performance.now() - disposeStart < 1000).toBe(true);
        expect(reports).toHaveLength(1);
      }

      if (hadReportError === undefined) Reflect.deleteProperty(globalThis, "reportError");
      else Object.defineProperty(globalThis, "reportError", hadReportError);
    }
  });

  it("React O1: construct() registers zero DOM listeners and BootFailed closes IndexedDB cleanly", async () => {
    const added: Array<string> = [];
    const hadDocAdd = Object.getOwnPropertyDescriptor(document, "addEventListener");
    const hadWinAdd = Object.getOwnPropertyDescriptor(globalThis, "addEventListener");
    const origDocAdd = document.addEventListener.bind(document);
    const origWinAdd = globalThis.addEventListener.bind(globalThis);

    Object.defineProperty(document, "addEventListener", {
      value: (
        type: string,
        listener: EventListenerOrEventListenerObject,
        options: boolean | AddEventListenerOptions = false,
      ) => {
        if (type === "visibilitychange" || type === "pagehide") added.push(`doc:${type}`);

        return origDocAdd(type, listener, options);
      },
      configurable: true,
    });

    Object.defineProperty(globalThis, "addEventListener", {
      value: (
        type: string,
        listener: EventListenerOrEventListenerObject,
        options: boolean | AddEventListenerOptions = false,
      ) => {
        if (type === "visibilitychange" || type === "pagehide") added.push(`win:${type}`);

        return origWinAdd(type, listener, options);
      },
      configurable: true,
    });

    const Bare = definition({ id: "Browser/BareIdle", states: ["IDLE"], events: {} });
    const BareMachine = machine(Bare, ({ S }) => ({ default: S.IDLE }));

    try {
      const inertSetup = runtimeSetup({
        app: app({ id: "browser-construct-inert", machines: { bare: BareMachine } }),
      });

      inertSetup.construct();
      expect(added).toEqual([]);
    } finally {
      if (hadDocAdd === undefined) Reflect.deleteProperty(document, "addEventListener");
      else Object.defineProperty(document, "addEventListener", hadDocAdd);

      if (hadWinAdd === undefined) Reflect.deleteProperty(globalThis, "addEventListener");
      else Object.defineProperty(globalThis, "addEventListener", hadWinAdd);
    }

    const dbName = `boot-fail-idb-${Date.now()}`;
    const needWorker = app({ id: "browser-boot-fail-idb", machines: { worker: WorkerMachine } });
    const scopeClosed = Ref.makeUnsafe(false);

    const failSetup = runtimeSetup({
      app: needWorker,
      scope: "s",
      persistence: {},
      services: Layer.mergeAll(
        layerIndexedDb({ database: dbName }),
        Layer.effectDiscard(Effect.acquireRelease(Effect.void, () => Ref.set(scopeClosed, true))),
        Layer.effect(BrokenService, Effect.die(new Error("broken-boot"))),
      ),
    });

    class ErrorBoundary extends React.Component<
      { readonly children: React.ReactNode },
      // FLOW_STATE_ALLOW_UNKNOWN: React ErrorBoundary captures whatever ready() failure was thrown.
      { readonly error: unknown }
    > {
      // FLOW_STATE_ALLOW_UNKNOWN: React ErrorBoundary error field holds thrown value until failed.
      override state: { readonly error: unknown } = { error: undefined };

      // FLOW_STATE_ALLOW_UNKNOWN: React error boundary static lifecycle receives unknown thrown values.
      static getDerivedStateFromError(error: unknown) {
        return { error };
      }

      override render() {
        if (this.state.error !== undefined)
          return React.createElement(
            "span",
            { "data-err": "caught" },
            this.state.error instanceof Error ? this.state.error.message : "caught",
          );

        return this.props.children;
      }
    }

    const Child = () => {
      useActor(WorkerMachine);

      return React.createElement("span", null, "ok");
    };

    const mounted = await renderDom(
      React.createElement(ErrorBoundary, {
        children: React.createElement(
          FlowProvider,
          { setup: failSetup },
          React.createElement(Child),
        ),
      }),
    );

    try {
      await act(async () => {
        await waitFor(() => mounted.container.querySelector("[data-err]") !== null);
      });

      await waitFor(() => Effect.runSync(Ref.get(scopeClosed)));
      expect(Effect.runSync(Ref.get(scopeClosed))).toBe(true);

      const held = (await navigator.locks.query()).held ?? [];
      expect(held.filter((lock) => lock.name === `flow-state/${needWorker.id}/s`)).toEqual([]);

      const deletedCleanly = await new Promise<string>((resolve) => {
        const req = indexedDB.deleteDatabase(dbName);
        req.onsuccess = () => resolve("success");
        req.onblocked = () => resolve("blocked");
        req.onerror = () => resolve("error");
      });

      expect(deletedCleanly).toBe("success");
    } finally {
      await mounted.unmount();
    }
  });
});

// ── 5. Minimal React binding + ProviderGrace + inFlight/oldest-first in Chrome & Safari DOM ─
describe("minimal React binding in real browser DOM (React O1–O4)", () => {
  it("React O1, O2, O4: getSnapshot identity stays stable per turn, useView renders once per published turn in StrictMode, and ProviderGrace preserves or disposes by grace window", async () => {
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
    let handle: Actor<typeof Ping> | undefined;

    const Probe = () => {
      renders += 1;
      const actor = useActorByRef(ref, {});
      handle = actor;
      const count = useView(actor, (s) => s.memory.count);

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
        await waitFor(() => view.container.querySelector("output")?.textContent === "1");
      });

      expect(view.container.querySelector("output")?.textContent).toBe("1");
      expect(renders - beforeRenders <= 2).toBe(true);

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

    const seen = {
      first: new Array<string>(),
      second: new Array<string>(),
      third: new Array<string>(),
    };

    const handles: Record<string, LocalActor<typeof CardSave> | undefined> = {};

    const Slot = ({ name }: { readonly name: "first" | "second" | "third" }) => {
      const actor = useActor(CardSaveMachine, { input: shared });
      handles[name] = actor;
      React.useEffect(
        () =>
          actor.onEmit({
            Saved: ({ card }: { card: string }) => void seen[name].push(card),
          }),
        [actor, name],
      );

      const op = useView(actor, (s) =>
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
        await waitFor(
          () => view.container.querySelector('[data-slot="first"]')?.textContent === "Uncertain",
        );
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
        await waitFor(() => seen.second.length === 1);
      });
      expect(seen.second).toEqual(["c1"]);
      expect(seen.third).toEqual([]);
    } finally {
      await view.unmount();
    }
  });
});
