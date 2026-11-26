import { existsSync, readdirSync, readFileSync } from "node:fs";
import { Deferred, Duration, Effect, Layer, Option, Predicate, Schema } from "effect";
import { Window } from "happy-dom";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vite-plus/test";
import { compiledOf } from "../../../src/compiled-of.ts";
import { StepperMachine } from "../../../fixtures/number-input/machines/stepper.ts";
import { Pager, PagerMachine } from "../../../fixtures/search/machines/pager.ts";
import { Org, OrgMachine } from "../../../fixtures/session/machines/org.ts";
import { RuntimeDefaults } from "../../../src/core/defaults.ts";
import { Input, Stored } from "../../../src/core/input.ts";
import { Life } from "../../../src/core/life.ts";
import { Alarm } from "../../../src/core/alarms.ts";
import { alarmDrift } from "../../../src/core/alarm-drift.ts";
import { type Env, step } from "../../../src/core/step.ts";
import { actorKey, emptyWorld } from "../../../src/core/world.ts";
import { attachInspector, type Evidence } from "../../../src/host/inspect.ts";
import { Store } from "../../../src/host/persistence.ts";
import { Fake, Story } from "../../../src/host/testing/index.ts";
import { StepData } from "../../../src/host/testing/steps.ts";
import {
  actorRef,
  app,
  definition,
  Flow,
  type LocalActor,
  machine,
  runtimeSetup,
  type Snapshot,
  subroutine,
} from "../../../src/index.ts";
import {
  CardSave,
  CardSaveMachine,
  SaveApi,
  SaveFake,
  SaveNoResponse,
  SaveServer,
} from "./local-save.ts";

const PACKAGE = new URL("../../../", import.meta.url);
const REACT_ENTRY = "../../../src/react/index.ts";
const GRACE_WAIT_MS = Duration.toMillis(RuntimeDefaults.freeGrace) + 50;

const loadReactBinding = async () =>
  // @vite-ignore
  await import(/* @vite-ignore */ REACT_ENTRY);

const pauseMs = async (ms: number) =>
  await new Promise<void>((resolve) => {
    globalThis.setTimeout(resolve, ms);
  });

const waitUntil = async (done: () => boolean, limitMs = 1500) => {
  const start = performance.now();
  while (!done() && performance.now() - start < limitMs) await pauseMs(10);
};

const collectSourceFiles = (dir: URL): Array<URL> =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const next = new URL(entry.isDirectory() ? `${entry.name}/` : entry.name, dir);
    return entry.isDirectory()
      ? collectSourceFiles(next)
      : /\.(?:ts|tsx)$/u.test(entry.name)
        ? [next]
        : [];
  });

class Boundary extends React.Component<
  { readonly children?: React.ReactNode },
  { readonly error: Error | null }
> {
  override state: { readonly error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override render() {
    if (this.state.error !== null)
      return React.createElement("div", { "data-boundary": "caught" }, this.state.error.message);

    return this.props.children;
  }
}

const renderInDom = async (element: React.ReactElement) => {
  const win = new Window({ url: "https://flow.example/" });
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    navigator: globalThis.navigator,
  };

  Object.assign(globalThis, { window: win, document: win.document, navigator: win.navigator });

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
      Object.assign(globalThis, prev);
      await win.close();
    },
  };
};

// ── 1. Package route & minimal export surface (Package O1; React O1–O4) ─────────────────
describe("the minimal React binding route (Package O1; React O1)", () => {
  it("Package O1: package.json exports ./react, src/react/index.ts starts with 'use client' and exposes the minimal binding", async () => {
    const pkg = JSON.parse(readFileSync(new URL("package.json", PACKAGE), "utf8")) as {
      exports?: Record<string, unknown>;
    };

    expect(pkg.exports?.["./react"]).toEqual({
      types: "./dist/react/index.d.mts",
      import: "./dist/react/index.mjs",
    });

    const entryUrl = new URL("src/react/index.ts", PACKAGE);
    expect(existsSync(entryUrl)).toBe(true);
    expect(readFileSync(entryUrl, "utf8").trimStart().startsWith('"use client"')).toBe(true);

    const mod = await loadReactBinding();
    expect(Object.keys(mod).toSorted()).toEqual([
      "FlowProvider",
      "useActor",
      "useActorByRef",
      "useView",
    ]);
  });
});

// ── 2. Condition 4 & Provider lifecycle (React O1; Binding Condition 4) ─────────────────
describe("Provider grace as a core alarm & FlowProvider lifecycle (React O1; Binding Condition 4)", () => {
  const providerInputs = () => {
    const acquire =
      Predicate.hasProperty(Input, "ProviderAcquire") && Predicate.isFunction(Input.ProviderAcquire)
        ? (Input.ProviderAcquire as () => Input)
        : undefined;
    const release =
      Predicate.hasProperty(Input, "ProviderRelease") && Predicate.isFunction(Input.ProviderRelease)
        ? (Input.ProviderRelease as (o: { readonly graceMs: number }) => Input)
        : undefined;

    return { acquire, release };
  };

  it("React O1: Input.ProviderAcquire / ProviderRelease and Alarm.ProviderGrace live in the core alarm loop", () => {
    expect([
      Predicate.hasProperty(Input, "ProviderAcquire"),
      Predicate.hasProperty(Input, "ProviderRelease"),
      Predicate.hasProperty(Alarm, "ProviderGrace"),
    ]).toEqual([true, true, true]);
  });

  it("React O1, Condition 4: ProviderAcquire/ProviderRelease transition cleanly across Booting, Open, and Disposed worlds and Tick disposes only at deadline", () => {
    const Tally = definition({
      id: "ProviderGrace/Tally",
      states: ["A"],
      events: { Bump: {} },
      memory: { n: Flow.initial(Schema.Number, 0) },
    });
    const TallyMachine = machine(Tally, ({ S }) => ({
      default: S.A,
      on: { Bump: { updateMemory: ({ memory }) => ({ n: memory.n + 1 }) } },
    }));

    const { acquire, release } = providerInputs();
    expect(acquire).toBeTypeOf("function");
    expect(release).toBeTypeOf("function");

    const machines = new Map([[Tally.id, compiledOf(TallyMachine)]]);
    const defaultMs = Duration.toMillis(RuntimeDefaults.freeGrace);
    const hasProviderGrace = (w: ReturnType<typeof emptyWorld>) =>
      [...w.alarms.values()].some((a) => String(a.alarm._tag) === "ProviderGrace");

    const envAt = (now: number): Env => ({
      now,
      seed: "0".repeat(32),
      admit: <A>(v: A) => v,
      step: () => Option.none(),
    });

    // Inert: ProviderAcquire -> ProviderRelease(0ms) -> Tick leaves Inert clean (dueAt deferred until Boot, zero alarmDrift).
    // Then Start -> Boot (with no re-acquire!) arms ProviderGrace at dueAt, and Tick disposes to Disposed.
    const inertAcquired = step(machines, emptyWorld(false), acquire!(), envAt(400)).world;
    expect(alarmDrift(inertAcquired)).toEqual([]);
    const inertReleased = step(machines, inertAcquired, release!({ graceMs: 0 }), envAt(400)).world;
    expect(hasProviderGrace(inertReleased)).toBe(false);
    expect(Option.isNone(inertReleased.wake)).toBe(true);
    expect(alarmDrift(inertReleased)).toEqual([]);
    const inertAfterTick = step(machines, inertReleased, Input.Tick(), envAt(400)).world;
    expect(Life.$is("Inert")(inertAfterTick.life)).toBe(true);
    expect(hasProviderGrace(inertAfterTick)).toBe(false);
    expect(Option.isNone(inertAfterTick.wake)).toBe(true);
    expect(alarmDrift(inertAfterTick)).toEqual([]);
    const inertBooting = step(machines, inertAfterTick, Input.Start(), envAt(400)).world;
    const inertBooted = step(
      machines,
      inertBooting,
      Input.Boot({ stored: Stored.Loaded({ records: new Map() }) }),
      envAt(400),
    ).world;
    expect(hasProviderGrace(inertBooted)).toBe(true);
    expect(alarmDrift(inertBooted)).toEqual([]);
    const inertBootedDisposed = step(machines, inertBooted, Input.Tick(), envAt(400)).world;
    expect(Life.$is("Disposed")(inertBootedDisposed.life)).toBe(true);
    expect(hasProviderGrace(inertBootedDisposed)).toBe(false);
    expect(Option.isNone(inertBootedDisposed.wake)).toBe(true);
    expect(alarmDrift(inertBootedDisposed)).toEqual([]);

    // Booting: pre-Boot Tick is dropped without alarmDrift, and Boot (without re-acquire) arms deferred ProviderGrace so Tick disposes.
    const bootingPreTick = step(machines, emptyWorld(false), Input.Start(), envAt(500)).world;
    expect(Life.$is("Booting")(bootingPreTick.life)).toBe(true);
    const bootRelPreTick = step(
      machines,
      step(machines, bootingPreTick, acquire!(), envAt(500)).world,
      release!({ graceMs: 0 }),
      envAt(500),
    ).world;
    expect(hasProviderGrace(bootRelPreTick)).toBe(false);
    expect(Option.isNone(bootRelPreTick.wake)).toBe(true);
    expect(alarmDrift(bootRelPreTick)).toEqual([]);
    const bootPreTickDropped = step(machines, bootRelPreTick, Input.Tick(), envAt(500)).world;
    expect(Life.$is("Booting")(bootPreTickDropped.life)).toBe(true);
    expect(hasProviderGrace(bootPreTickDropped)).toBe(false);
    expect(alarmDrift(bootPreTickDropped)).toEqual([]);
    const bootOpenFromDeferred = step(
      machines,
      bootPreTickDropped,
      Input.Boot({ stored: Stored.Loaded({ records: new Map() }) }),
      envAt(500),
    ).world;
    expect(hasProviderGrace(bootOpenFromDeferred)).toBe(true);
    expect(alarmDrift(bootOpenFromDeferred)).toEqual([]);
    const bootPreTickDisposed = step(
      machines,
      bootOpenFromDeferred,
      Input.Tick(),
      envAt(500),
    ).world;
    expect(Life.$is("Disposed")(bootPreTickDisposed.life)).toBe(true);
    expect(hasProviderGrace(bootPreTickDisposed)).toBe(false);
    expect(Option.isNone(bootPreTickDisposed.wake)).toBe(true);
    expect(alarmDrift(bootPreTickDisposed)).toEqual([]);

    // BootFailed clears any deferred dueAt so alarmDrift remains clean.
    const bootingForFail = step(machines, emptyWorld(false), Input.Start(), envAt(500)).world;
    const bootRelBeforeFail = step(
      machines,
      step(machines, bootingForFail, acquire!(), envAt(500)).world,
      release!({ graceMs: 5000 }),
      envAt(500),
    ).world;
    expect(hasProviderGrace(bootRelBeforeFail)).toBe(false);
    expect(alarmDrift(bootRelBeforeFail)).toEqual([]);
    const bootFailed = step(machines, bootRelBeforeFail, Input.BootFailed(), envAt(600)).world;
    expect(Life.$is("Failed")(bootFailed.life)).toBe(true);
    expect(hasProviderGrace(bootFailed)).toBe(false);
    expect(Option.isNone(bootFailed.wake)).toBe(true);
    expect(alarmDrift(bootFailed)).toEqual([]);

    // Inert -> Acquire -> Release(0ms) -> Acquire keeps open across Start -> Boot -> Tick.
    const inertAcqKeep = step(machines, emptyWorld(false), acquire!(), envAt(400)).world;
    const inertRelKeep = step(machines, inertAcqKeep, release!({ graceMs: 0 }), envAt(400)).world;
    const inertReacquired = step(machines, inertRelKeep, acquire!(), envAt(400)).world;
    expect(hasProviderGrace(inertReacquired)).toBe(false);
    expect(alarmDrift(inertReacquired)).toEqual([]);
    const started = step(machines, inertReacquired, Input.Start(), envAt(500)).world;
    const booted = step(
      machines,
      started,
      Input.Boot({ stored: Stored.Loaded({ records: new Map() }) }),
      envAt(1000),
    ).world;
    expect(Life.$is("Open")(booted.life)).toBe(true);
    const bootedTick = step(machines, booted, Input.Tick(), envAt(1000)).world;
    expect(Life.$is("Open")(bootedTick.life)).toBe(true);
    expect(hasProviderGrace(bootedTick)).toBe(false);
    expect(alarmDrift(bootedTick)).toEqual([]);

    // Drop provider.uses from 1 -> 0 before acquiring twice to exercise providerUses: 2 -> 1 -> 0 cleanly.
    const releasedToZero = step(machines, bootedTick, release!({ graceMs: 0 }), envAt(1000)).world;
    expect(hasProviderGrace(releasedToZero)).toBe(true);
    expect(alarmDrift(releasedToZero)).toEqual([]);

    // Two Providers sharing one Runtime (providerUses: 2 -> 1 -> 0): first Release keeps Open; second arms ProviderGrace.
    const twoAcquires = step(
      machines,
      step(machines, releasedToZero, acquire!(), envAt(1000)).world,
      acquire!(),
      envAt(1000),
    ).world;
    expect(hasProviderGrace(twoAcquires)).toBe(false);
    expect(alarmDrift(twoAcquires)).toEqual([]);
    const firstReleased = step(machines, twoAcquires, release!({ graceMs: 0 }), envAt(1000)).world;
    expect(hasProviderGrace(firstReleased)).toBe(false);
    expect(alarmDrift(firstReleased)).toEqual([]);
    const stillOpenPastZero = step(machines, firstReleased, Input.Tick(), envAt(1001)).world;
    expect(Life.$is("Open")(stillOpenPastZero.life)).toBe(true);
    expect(alarmDrift(stillOpenPastZero)).toEqual([]);

    const secondReleased = step(
      machines,
      stillOpenPastZero,
      release!({ graceMs: 0 }),
      envAt(1001),
    ).world;
    expect(hasProviderGrace(secondReleased)).toBe(true);
    expect(alarmDrift(secondReleased)).toEqual([]);

    const reacquiredBeforeTick = step(machines, secondReleased, acquire!(), envAt(1001)).world;
    expect(hasProviderGrace(reacquiredBeforeTick)).toBe(false);
    expect(alarmDrift(reacquiredBeforeTick)).toEqual([]);

    const afterTickKept = step(machines, reacquiredBeforeTick, Input.Tick(), envAt(1002)).world;
    expect(Life.$is("Open")(afterTickKept.life)).toBe(true);
    expect(alarmDrift(afterTickKept)).toEqual([]);

    // Open: grace=freeGrace keeps Open before deadline and Disposes at deadline.
    const releasedDefault = step(
      machines,
      afterTickKept,
      release!({ graceMs: defaultMs }),
      envAt(1002),
    ).world;
    expect(hasProviderGrace(releasedDefault)).toBe(true);
    expect(alarmDrift(releasedDefault)).toEqual([]);
    const beforeDeadline = step(
      machines,
      releasedDefault,
      Input.Tick(),
      envAt(1002 + Math.max(0, defaultMs - 1)),
    ).world;
    expect(Life.$is("Open")(beforeDeadline.life)).toBe(true);
    expect(alarmDrift(beforeDeadline)).toEqual([]);

    const atDeadline = step(machines, beforeDeadline, Input.Tick(), envAt(1002 + defaultMs)).world;
    expect(Life.$is("Disposed")(atDeadline.life)).toBe(true);
    expect(hasProviderGrace(atDeadline)).toBe(false);
    expect(Option.isNone(atDeadline.wake)).toBe(true);
    expect(alarmDrift(atDeadline)).toEqual([]);

    // Disposed: ProviderRelease does not re-arm ProviderGrace.
    const afterDisposedRelease = step(
      machines,
      atDeadline,
      release!({ graceMs: 0 }),
      envAt(1003 + defaultMs),
    ).world;
    expect(Life.$is("Disposed")(afterDisposedRelease.life)).toBe(true);
    expect(alarmDrift(afterDisposedRelease)).toEqual([]);
    expect(hasProviderGrace(afterDisposedRelease)).toBe(false);
  });

  it("React O1, Condition 4 (wrong-ending check): switching FlowProvider scope preserves within grace, disposes past grace, and reuses same-scope new setup objects", async () => {
    const { FlowProvider, useActorByRef, useView } = await loadReactBinding();

    let loadsAlice = 0;
    const countingLayer = () =>
      Layer.effect(
        Store,
        Effect.map(Effect.service(Store), (inner) =>
          Store.of({
            load: Effect.tap(inner.load, () => Effect.sync(() => void (loadsAlice += 1))),
            write: inner.write,
            clear: inner.clear,
          }),
        ),
      ).pipe(Layer.provide(Fake.storage.layer()));

    const aliceApp = app({ id: "grace-switch-a", machines: { org: OrgMachine } });
    const sharedServices = countingLayer();
    const makeAliceSetup = () =>
      runtimeSetup({
        app: aliceApp,
        scope: "alice",
        persistence: { captureMs: 0 },
        services: sharedServices,
      });

    const aliceSetup = makeAliceSetup();
    const bobSetup = runtimeSetup({
      app: app({ id: "grace-switch-b", machines: { org: OrgMachine } }),
    });
    const aliceOrgRef = actorRef(OrgMachine, "alice");

    let latestSend: ((e: unknown) => void) | undefined;

    const OrgProbe = () => {
      const org = useActorByRef(aliceOrgRef, {});
      latestSend = org.send;
      const name = useView(org, (s: { memory: { name: string } }) => s.memory.name);
      return React.createElement("span", { "data-org": name }, name);
    };

    const view = await renderInDom(
      React.createElement(FlowProvider, { setup: aliceSetup }, React.createElement(OrgProbe)),
    );
    try {
      await waitUntil(() => loadsAlice >= 1);
      await act(async () => {
        latestSend?.(Org.E.Rename({ name: "Acme" }));
        await pauseMs(20);
      });
      expect(view.container.querySelector("[data-org]")?.textContent).toBe("Acme");
      expect(loadsAlice).toBe(1);

      // Re-rendering with a fresh setup object of the SAME app & scope reuses the live Runtime.
      const aliceSetupCopy = makeAliceSetup();
      await view.rerender(
        React.createElement(FlowProvider, { setup: aliceSetupCopy }, React.createElement(OrgProbe)),
      );
      await pauseMs(20);
      expect(loadsAlice).toBe(1);
      expect(view.container.querySelector("[data-org]")?.textContent).toBe("Acme");

      // Switch to bob and back inside grace preserves Alice's in-memory state.
      await view.rerender(
        React.createElement(
          FlowProvider,
          { setup: bobSetup },
          React.createElement("span", null, "bob"),
        ),
      );
      await view.rerender(
        React.createElement(FlowProvider, { setup: aliceSetup }, React.createElement(OrgProbe)),
      );
      expect(view.container.querySelector("[data-org]")?.textContent).toBe("Acme");
      expect(loadsAlice).toBe(1);

      // Staying on bob past freeGrace disposes alice; returning boots a fresh Runtime.
      await view.rerender(
        React.createElement(
          FlowProvider,
          { setup: bobSetup },
          React.createElement("span", null, "bob"),
        ),
      );
      await act(async () => {
        await pauseMs(GRACE_WAIT_MS);
      });
      await view.rerender(
        React.createElement(FlowProvider, { setup: aliceSetup }, React.createElement(OrgProbe)),
      );
      await waitUntil(() => loadsAlice >= 2);
      expect(loadsAlice).toBe(2);

      // Two sibling Providers sharing (app.id, scope): unmounting one keeps Runtime alive past grace.
      await view.rerender(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(FlowProvider, { setup: aliceSetup }, React.createElement(OrgProbe)),
          React.createElement(FlowProvider, { setup: aliceSetup }, React.createElement(OrgProbe)),
        ),
      );
      await act(async () => {
        latestSend?.(Org.E.Rename({ name: "SharedTwo" }));
        await pauseMs(20);
      });
      expect(loadsAlice).toBe(2);

      await view.rerender(
        React.createElement(FlowProvider, { setup: aliceSetup }, React.createElement(OrgProbe)),
      );
      await act(async () => {
        await pauseMs(GRACE_WAIT_MS);
      });
      expect(loadsAlice).toBe(2);
      expect(view.container.querySelector("[data-org]")?.textContent).toBe("SharedTwo");
    } finally {
      await view.unmount();
    }
  });

  it("React O1: external runtime= prop is never disposed when FlowProvider unmounts past freeGrace", async () => {
    const { FlowProvider, useActorByRef, useView } = await loadReactBinding();
    const orgRef = actorRef(OrgMachine, "ext");
    const setup = runtimeSetup({
      app: app({ id: "react-external-runtime", machines: { org: OrgMachine } }),
    });
    const external = setup.construct();
    await Effect.runPromise(external.ready());

    const OrgProbe = () => {
      const org = useActorByRef(orgRef, {});
      const name = useView(org, (s: { memory: { name: string } }) => s.memory.name);
      return React.createElement("span", { "data-ext": name }, name);
    };

    const mounted = await renderInDom(
      React.createElement(FlowProvider, { runtime: external }, React.createElement(OrgProbe)),
    );
    try {
      await act(async () => {
        external.ensureActor(orgRef).send(Org.E.Rename({ name: "KeptOutside" }));
        await pauseMs(20);
      });
      expect(mounted.container.querySelector("[data-ext]")?.textContent).toBe("KeptOutside");

      await mounted.unmount();
      await pauseMs(GRACE_WAIT_MS);

      // External runtime stays Open and serves work after Provider unmount + grace.
      external.ensureActor(orgRef).send(Org.E.Rename({ name: "StillAlive" }));
      await pauseMs(20);
      expect(Option.map(external.ensureActor(orgRef).getSnapshot(), (s) => s.memory.name)).toEqual(
        Option.some("StillAlive"),
      );
    } finally {
      await Effect.runPromise(external.dispose());
    }
  });

  it("React O1: FlowProvider renders without suspending while ready() pends, and surfaces ready() failure to React ErrorBoundary", async () => {
    const { FlowProvider, useActorByRef, useView } = await loadReactBinding();
    const orgRef = actorRef(OrgMachine, "boot");

    const loadGate = Deferred.makeUnsafe<void>();
    const slowStore = Layer.effect(
      Store,
      Effect.map(Effect.service(Store), (inner) =>
        Store.of({
          load: Effect.andThen(Deferred.await(loadGate), inner.load),
          write: inner.write,
          clear: inner.clear,
        }),
      ),
    ).pipe(Layer.provide(Fake.storage.layer()));

    const slowSetup = runtimeSetup({
      app: app({ id: "react-pending-ready", machines: { org: OrgMachine } }),
      scope: "slow",
      persistence: {},
      services: slowStore,
    });

    const Probe = () => {
      const org = useActorByRef(orgRef, {});
      const name = useView(org, (s: { memory: { name: string } }) => s.memory.name);
      return React.createElement("span", { "data-ready-probe": name }, name || "initial");
    };

    const slowView = await renderInDom(
      React.createElement(
        React.Suspense,
        { fallback: React.createElement("span", { "data-suspended": "yes" }, "loading") },
        React.createElement(FlowProvider, { setup: slowSetup }, React.createElement(Probe)),
      ),
    );
    try {
      expect(slowView.container.querySelector("[data-suspended]")).toBeNull();
      expect(slowView.container.querySelector("[data-ready-probe]")?.textContent).toBe("initial");
      Deferred.doneUnsafe(loadGate, Effect.void);
      await pauseMs(20);
    } finally {
      await slowView.unmount();
    }

    const failingStore = Layer.succeed(
      Store,
      Store.of({
        load: Effect.die(new Error("boot-storage-boom")),
        write: () => Effect.void,
        clear: Effect.void,
      }),
    );
    const failSetup = runtimeSetup({
      app: app({ id: "react-fail-ready", machines: { org: OrgMachine } }),
      scope: "fail",
      persistence: {},
      services: failingStore,
    });

    const failView = await renderInDom(
      React.createElement(
        Boundary,
        null,
        React.createElement(FlowProvider, { setup: failSetup }, React.createElement(Probe)),
      ),
    );
    try {
      await waitUntil(() => failView.container.querySelector("[data-boundary]") !== null);
      expect(failView.container.querySelector("[data-boundary]")?.textContent).toContain(
        "boot-storage-boom",
      );
    } finally {
      await failView.unmount();
    }
  });
});

// ── 3. Conditions 1–3, useSyncExternalStore, sibling isolation, pre-attach, and ForeignActorRef ─
describe("minimal React binding conditions & useSyncExternalStore (React O1–O4; Host R1, R2)", () => {
  it("Host R2; React O2, O4: getSnapshot returns identical object until turn publishes, useView renders once per turn, and unrelated siblings do not re-render", async () => {
    const { FlowProvider, useActorByRef, useView } = await loadReactBinding();

    const HopSub = subroutine(
      {
        id: "ReactSnap/HopSub",
        states: ["RUNNING"],
        default: "RUNNING",
        hostEvents: { Hop: {} },
        exits: { Done: Flow.exit({}) },
      },
      ({ exits }) => ({
        on: { Hop: exits.Done },
      }),
    );

    const Chain = definition({
      id: "ReactSnap/Chain",
      states: ["IDLE", { STEP: HopSub }, "DONE"],
      events: { Go: {}, Side: {} },
      memory: {
        hops: Flow.initial(Schema.Number, 0),
        side: Flow.initial(Schema.Number, 0),
      },
    });

    const ChainMachine = machine(Chain, ({ S, E }) => ({
      default: S.IDLE,
      on: {
        Side: { updateMemory: ({ memory }) => ({ side: memory.side + 1 }) },
      },
      states: {
        IDLE: {
          on: {
            Go: {
              target: S.STEP,
              updateMemory: ({ memory }) => ({ hops: memory.hops + 1 }),
              raise: [E.STEP.Hop],
            },
          },
        },
        STEP: {
          exits: {
            Done: {
              target: S.DONE,
              updateMemory: ({ memory }) => ({ hops: memory.hops + 1 }),
            },
          },
        },
        DONE: {},
      },
    }));

    const chainRef = actorRef(ChainMachine, "c");
    const siblingRef = actorRef(ChainMachine, "sibling");
    const setup = runtimeSetup({
      app: app({ id: "react-snap", machines: { chain: ChainMachine } }),
    });

    let renders = 0;
    let sideViewRenders = 0;
    let siblingRenders = 0;
    let latestHandle: { send: (e: unknown) => void; getSnapshot: () => unknown } | undefined;

    const Counter = () => {
      renders += 1;
      const actor = useActorByRef(chainRef, {});
      latestHandle = actor;
      const hops = useView(actor, (s: { memory: { hops: number } }) => s.memory.hops);

      return React.createElement("output", { "data-hops": hops }, String(hops));
    };

    const SameSlice = () => {
      sideViewRenders += 1;
      const actor = useActorByRef(chainRef, {});
      const side = useView(actor, (s: { memory: { side: number } }) => s.memory.side);
      return React.createElement("span", { "data-side": side }, String(side));
    };

    const Sibling = () => {
      siblingRenders += 1;
      const actor = useActorByRef(siblingRef, {});
      const hops = useView(actor, (s: { memory: { hops: number } }) => s.memory.hops);
      return React.createElement("span", { "data-sib": hops }, String(hops));
    };

    const mounted = await renderInDom(
      React.createElement(
        React.StrictMode,
        null,
        React.createElement(
          FlowProvider,
          { setup },
          React.createElement(Counter),
          React.createElement(SameSlice),
          React.createElement(Sibling),
        ),
      ),
    );
    try {
      const beforeRenders = renders;
      const sideBefore = sideViewRenders;
      const siblingBefore = siblingRenders;
      const snapBefore = latestHandle?.getSnapshot();
      expect(latestHandle?.getSnapshot()).toBe(snapBefore);

      await act(async () => {
        latestHandle?.send(Chain.E.Go());
        await pauseMs(30);
      });

      expect(mounted.container.querySelector("output")?.textContent).toBe("2");
      expect(renders - beforeRenders).toBeLessThanOrEqual(2);
      expect(sideViewRenders - sideBefore).toBe(0);
      expect(siblingRenders - siblingBefore).toBe(0);
    } finally {
      await mounted.unmount();
    }
  });

  it("React O1, O2, O3: discarded render produces zero trace/load, useView rejects ForeignActorRef, and pre-attach snapshot/FIFO sends/single replaceable setProps work", async () => {
    const { FlowProvider, useActor, useActorByRef, useView } = await loadReactBinding();

    // 1. Discarded render leaves zero load/trace.
    let loads = 0;
    const loadSpy = Layer.effect(
      Store,
      Effect.map(Effect.service(Store), (inner) =>
        Store.of({
          load: Effect.tap(inner.load, () => Effect.sync(() => void (loads += 1))),
          write: inner.write,
          clear: inner.clear,
        }),
      ),
    ).pipe(Layer.provide(Fake.storage.layer()));

    const orgRef = actorRef(OrgMachine, "discarded");
    const discardSetup = runtimeSetup({
      app: app({ id: "react-discard-trace", machines: { org: OrgMachine } }),
      scope: "discard",
      persistence: {},
      services: loadSpy,
    });
    const Thrower = () => {
      throw new Error("render-aborted");
    };
    const Probe = () => {
      const org = useActorByRef(orgRef, {});
      useActor(StepperMachine);
      const name = useView(org, (s: { memory: { name: string } }) => s.memory.name);
      return React.createElement("span", null, name);
    };

    const discarded = await renderInDom(
      React.createElement(
        Boundary,
        null,
        React.createElement(
          FlowProvider,
          { setup: discardSetup },
          React.createElement(Probe),
          React.createElement(Thrower),
        ),
      ),
    );
    try {
      await pauseMs(20);
      expect(discarded.container.querySelector("[data-boundary]")?.textContent).toContain(
        "render-aborted",
      );
      expect(loads).toBe(0);
    } finally {
      await discarded.unmount();
    }

    // Inspector confirms zero Incarnated/Turn trace events emitted from discarded render pass.
    const traceRt = discardSetup.construct();
    await Effect.runPromise(traceRt.ready());
    const discardTrace: Array<Evidence> = [];
    const stopDiscardInspect = attachInspector(traceRt, (e) => void discardTrace.push(e));
    const discardedWithInspect = await renderInDom(
      React.createElement(
        Boundary,
        null,
        React.createElement(
          FlowProvider,
          { runtime: traceRt },
          React.createElement(Probe),
          React.createElement(Thrower),
        ),
      ),
    );
    try {
      await pauseMs(20);
      expect(discardTrace).toEqual([]);
    } finally {
      stopDiscardInspect.dispose();
      await discardedWithInspect.unmount();
      await Effect.runPromise(traceRt.dispose());
    }

    // 2. ForeignActorRef passed into useView under a different FlowProvider throws cleanly.
    const appA = runtimeSetup({ app: app({ id: "foreign-a", machines: { org: OrgMachine } }) });
    const appB = runtimeSetup({ app: app({ id: "foreign-b", machines: { org: OrgMachine } }) });
    const rtForeign = appB.construct();
    await Effect.runPromise(rtForeign.ready());
    const foreignHandle = rtForeign.ensureActor(actorRef(OrgMachine, "foreign"));

    const ForeignReader = () => {
      const name = useView(foreignHandle, (s: { memory: { name: string } }) => s.memory.name);
      return React.createElement("span", null, name);
    };
    const foreignView = await renderInDom(
      React.createElement(
        Boundary,
        null,
        React.createElement(FlowProvider, { setup: appA }, React.createElement(ForeignReader)),
      ),
    );
    try {
      expect(foreignView.container.querySelector("[data-boundary]")?.textContent).toMatch(
        /ForeignActorRef|foreign/iu,
      );
    } finally {
      await foreignView.unmount();
      await Effect.runPromise(rtForeign.dispose());
    }

    // 3. Pre-attach snapshot, FIFO send buffering, and single replaceable pre-attach setProps slot.
    const Ordered = definition({
      id: "PreAttach/Ordered",
      states: ["READY"],
      events: { Append: { n: Schema.Number } },
      memory: { log: Flow.initial(Schema.Array(Schema.Number), []) },
    });
    const OrderedMachine = machine(Ordered, ({ S }) => ({
      default: S.READY,
      on: { Append: { updateMemory: ({ event, memory }) => ({ log: [...memory.log, event.n] }) } },
    }));
    const orderedRef = actorRef(OrderedMachine, "ord");

    const preReadyGate = Deferred.makeUnsafe<void>();
    const gatedSetup = runtimeSetup({
      app: app({
        id: "pre-attach-buffer",
        machines: { ordered: OrderedMachine, pager: PagerMachine },
      }),
      scope: "pre",
      persistence: {},
      services: Layer.effect(
        Store,
        Effect.map(Effect.service(Store), (inner) =>
          Store.of({
            load: Effect.andThen(Deferred.await(preReadyGate), inner.load),
            write: inner.write,
            clear: inner.clear,
          }),
        ),
      ).pipe(Layer.provide(Fake.storage.layer())),
    });

    const rt = gatedSetup.construct();
    let shrunkTurns = 0;
    const inspector = attachInspector(rt, (e: Evidence) => {
      if (e._tag === "Turn" && e.actor.machine === Pager.id && e.event === "Shrunk")
        shrunkTurns += 1;
    });
    let preSnapTotal: number | undefined;

    const PreAttachProbe = () => {
      const ordered = useActorByRef(orderedRef, {});
      const pager: LocalActor<typeof Pager> = useActor(PagerMachine);
      if (preSnapTotal === undefined)
        preSnapTotal = Option.getOrUndefined(pager.getSnapshot())?.props.total;

      React.useLayoutEffect(() => {
        // Two pre-attach setProps calls: single replaceable slot leaves only total: 2 (never runs total 10 -> 2 Shrunk onProps).
        pager.setProps({ total: 10 });
        pager.setProps({ total: 2, size: 5 });
        // Three pre-attach sends: buffered FIFO [1, 2, 3].
        ordered.send(Ordered.E.Append({ n: 1 }));
        ordered.send(Ordered.E.Append({ n: 2 }));
        ordered.send(Ordered.E.Append({ n: 3 }));
      }, [ordered, pager]);

      const log = useView(ordered, (s: { memory: { log: ReadonlyArray<number> } }) =>
        s.memory.log.join(","),
      );
      const val = useView(
        pager,
        (s: { props: { total: number; size: number } }) =>
          `${String(s.props.total)}/${String(s.props.size)}`,
      );
      return React.createElement("div", { "data-log": log, "data-props": val });
    };

    const preView = await renderInDom(
      React.createElement(FlowProvider, { runtime: rt }, React.createElement(PreAttachProbe)),
    );
    try {
      expect(preSnapTotal).toBe(0);
      await act(async () => {
        Deferred.doneUnsafe(preReadyGate, Effect.void);
        await Effect.runPromise(rt.ready());
        await pauseMs(30);
      });

      const el = preView.container.querySelector("[data-log]");
      expect(el?.getAttribute("data-log")).toBe("1,2,3");
      expect(el?.getAttribute("data-props")).toBe("2/5");
      expect(shrunkTurns).toBe(0);
    } finally {
      inspector.dispose();
      await preView.unmount();
      await Effect.runPromise(rt.dispose());
    }
  });

  it("React O1, Condition 2: a local useActor actor never persists across unmount/reload even on a persisted Runtime", async () => {
    const { FlowProvider, useActor, useView } = await loadReactBinding();

    const LocalNote = definition({
      id: "ReactLocal/Note",
      states: ["IDLE", "EDITED"],
      events: { Mark: {} },
      memory: { text: Flow.initial(Schema.String, "") },
    });
    const LocalNoteMachine = machine(LocalNote, ({ S }) => ({
      default: S.IDLE,
      states: {
        IDLE: { on: { Mark: { target: S.EDITED, updateMemory: () => ({ text: "kept-now" }) } } },
        EDITED: {},
      },
    }));

    const store = Fake.storage.layer();
    const makeSetup = () =>
      runtimeSetup({
        app: app({ id: "react-local-nonpersist", machines: { note: LocalNoteMachine } }),
        scope: "s",
        persistence: { captureMs: 0 },
        services: store,
      });

    let latestSend: ((e: unknown) => void) | undefined;
    const NoteView = () => {
      const actor = useActor(LocalNoteMachine);
      latestSend = actor.send;
      const text = useView(actor, (s: { memory: { text: string } }) => s.memory.text);
      return React.createElement("span", { "data-note": text }, text);
    };

    const first = await renderInDom(
      React.createElement(FlowProvider, { setup: makeSetup() }, React.createElement(NoteView)),
    );
    try {
      await act(async () => {
        latestSend?.(LocalNote.E.Mark());
        await pauseMs(30);
      });
      expect(first.container.querySelector("[data-note]")?.textContent).toBe("kept-now");
    } finally {
      await first.unmount();
    }

    const second = await renderInDom(
      React.createElement(FlowProvider, { setup: makeSetup() }, React.createElement(NoteView)),
    );
    try {
      await act(async () => {
        await pauseMs(30);
      });
      expect(second.container.querySelector("[data-note]")?.textContent).toBe("");
    } finally {
      await second.unmount();
    }
  });

  it("React O1 (Condition 3 — closed binding alphabet): src/react uses no DisposeActor/DisposeRuntime/Forget/FinalizationRegistry and only allowlisted Input.* calls", () => {
    const reactDir = new URL("src/react/", PACKAGE);
    expect(existsSync(reactDir)).toBe(true);

    const files = collectSourceFiles(reactDir);
    expect(files.length).toBeGreaterThan(0);

    const allowedInputs = new Set([
      "Ensure",
      "Create",
      "Props",
      "Release",
      "ProviderAcquire",
      "ProviderRelease",
    ]);

    for (const fileUrl of files) {
      const text = readFileSync(fileUrl, "utf8");
      expect(text).not.toMatch(
        /\b(disposeActor|disposeRuntime|Forget|DisposeActor|DisposeRuntime|forget|FinalizationRegistry)\b/u,
      );

      for (const match of text.matchAll(/\bInput\.([A-Za-z0-9_]+)/gu))
        expect(allowedInputs.has(match[1] ?? "")).toBe(true);
    }
  });
});

// ── 4. Local identity oldest-first adoption + inFlight preservation + Story of wrong ending ──
describe("local identity lane adoption oldest-first (React O2, O3)", () => {
  it("React O2, O3: inFlight clears Alarm.Grace so an unmounted predecessor finishes its own work across freeGrace without being stolen", async () => {
    const { FlowProvider, useActor, useView } = await loadReactBinding();

    let releaseGate: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });

    const setup = runtimeSetup({
      app: app({ id: "local-inflight-kept", machines: { cardSave: CardSaveMachine } }),
      services: Layer.succeed(SaveApi, SaveApi.of({ save: () => Effect.promise(() => gate) })),
    });

    const rt = setup.construct();
    const events: Array<Evidence> = [];
    const detachInspector = attachInspector(rt, (e) => void events.push(e));
    await Effect.runPromise(rt.ready());

    const sharedInput = { card: "c1" } as const;
    const seen: Record<string, Array<string>> = { first: [], second: [], third: [] };
    let firstHandle: { send: (e: unknown) => void } | undefined;

    const Slot = ({ slot }: { readonly slot: "first" | "second" | "third" }) => {
      const actor = useActor(CardSaveMachine, { input: sharedInput });
      if (slot === "first") firstHandle = actor;

      React.useEffect(
        () =>
          actor.onEmit({
            Saved: ({ card }: { card: string }) => void seen[slot]?.push(`Saved:${card}`),
          }),
        [actor, slot],
      );

      const uncertain = useView(actor, (s: Snapshot<typeof CardSave, "outside">) =>
        Option.exists(CardSave.O.save.get(s.operations, sharedInput), (r) => r.uncertain),
      );
      return React.createElement("span", {
        "data-slot": slot,
        "data-uncertain": String(uncertain),
      });
    };

    const HostView = ({
      showFirst,
      showThird,
    }: {
      readonly showFirst: boolean;
      readonly showThird: boolean;
    }) =>
      React.createElement(
        FlowProvider,
        { runtime: rt },
        showFirst ? React.createElement(Slot, { slot: "first" }) : null,
        React.createElement(Slot, { slot: "second" }),
        showThird ? React.createElement(Slot, { slot: "third" }) : null,
      );

    const mounted = await renderInDom(
      React.createElement(HostView, { showFirst: true, showThird: false }),
    );
    try {
      await act(async () => {
        firstHandle?.send(CardSave.E.Save());
      });
      await mounted.rerender(React.createElement(HostView, { showFirst: false, showThird: true }));

      // Past freeGrace while write is still on wire: isInFlight clears Grace, so first stays alive.
      await act(async () => {
        await pauseMs(GRACE_WAIT_MS);
      });
      const finishedWhileInFlight = events.filter((e) => e._tag === "Finished");
      expect(finishedWhileInFlight).toEqual([]);
      expect(
        mounted.container.querySelector('[data-slot="second"]')?.getAttribute("data-uncertain"),
      ).toBe("false");

      await act(async () => {
        releaseGate?.();
        await gate;
        await pauseMs(30);
      });

      const savedEmits = events.filter((e) => e._tag === "Emitted" && e.name === "Saved");
      expect(savedEmits).toHaveLength(1);
      const ownerName = savedEmits[0]?._tag === "Emitted" ? savedEmits[0].actor.name : undefined;
      expect(ownerName).toMatch(/^~/u);
      expect(seen.second).toEqual([]);
      expect(seen.third).toEqual([]);

      // Now that inFlight settled and first is still unmounted, freeGrace finishes first.
      await act(async () => {
        await pauseMs(GRACE_WAIT_MS);
      });
      const finishedAfterSettle = events.filter(
        (e) => e._tag === "Finished" && e.actor.name === ownerName,
      );
      expect(finishedAfterSettle).toHaveLength(1);
    } finally {
      detachInspector.dispose();
      await mounted.unmount();
      await Effect.runPromise(rt.dispose());
    }
  });

  it("React O2, O3: when predecessor hits NoResponse (Phase.Held, !isInFlight) and ends on freeGrace, oldest live matching sibling adopts Held and finishes Retry", async () => {
    const { FlowProvider, useActor, useView } = await loadReactBinding();

    let shouldLose = true;
    const setup = runtimeSetup({
      app: app({ id: "local-held-adopt-oldest", machines: { cardSave: CardSaveMachine } }),
      services: Layer.succeed(
        SaveApi,
        SaveApi.of({
          save: () => (shouldLose ? Effect.fail(new SaveNoResponse()) : Effect.void),
        }),
      ),
    });

    const sharedInput = { card: "c1" } as const;
    const seen: Record<string, Array<string>> = { first: [], second: [], third: [] };
    const handles: Record<string, { send: (e: unknown) => void } | undefined> = {};

    const Slot = ({ slot }: { readonly slot: "first" | "second" | "third" }) => {
      const actor = useActor(CardSaveMachine, { input: sharedInput });
      handles[slot] = actor;

      React.useEffect(
        () =>
          actor.onEmit({
            Saved: ({ card }: { card: string }) => void seen[slot]?.push(`Saved:${card}`),
            Unsure: ({ card }: { card: string }) => void seen[slot]?.push(`Unsure:${card}`),
          }),
        [actor, slot],
      );

      const op = useView(actor, (s: Snapshot<typeof CardSave, "outside">) =>
        Option.match(CardSave.O.save.get(s.operations, sharedInput), {
          onNone: () => "Idle",
          onSome: (r) => (r.uncertain ? "Uncertain" : r.pending ? "Pending" : "Done"),
        }),
      );
      return React.createElement("span", { "data-slot": slot, "data-op": op }, op);
    };

    const HostView = ({
      showFirst,
      showThird,
    }: {
      readonly showFirst: boolean;
      readonly showThird: boolean;
    }) =>
      React.createElement(
        FlowProvider,
        { setup },
        showFirst ? React.createElement(Slot, { slot: "first" }) : null,
        React.createElement(Slot, { slot: "second" }),
        showThird ? React.createElement(Slot, { slot: "third" }) : null,
      );

    const mounted = await renderInDom(
      React.createElement(HostView, { showFirst: true, showThird: false }),
    );
    try {
      await act(async () => {
        handles.first?.send(CardSave.E.Save());
        await pauseMs(20);
      });
      expect(seen.first).toEqual(["Unsure:c1"]);

      await mounted.rerender(React.createElement(HostView, { showFirst: false, showThird: true }));
      await act(async () => {
        await pauseMs(GRACE_WAIT_MS);
      });

      // first ended via Grace (!isInFlight on Held): oldest live matching sibling (second) adopts Held; third stays Idle.
      expect(mounted.container.querySelector('[data-slot="second"]')?.textContent).toBe(
        "Uncertain",
      );
      expect(mounted.container.querySelector('[data-slot="third"]')?.textContent).toBe("Idle");

      shouldLose = false;
      await act(async () => {
        handles.second?.send(CardSave.E.Retry());
        await pauseMs(30);
      });

      expect(seen.second).toEqual(["Saved:c1"]);
      expect(seen.third).toEqual([]);
    } finally {
      await mounted.unmount();
    }
  });

  it("React O2, O3 (wrong-ending check): remounting with equal (machine, input) adopts ended predecessor's Held lane, while unequal input stays Idle", async () => {
    const { FlowProvider, useActor, useView } = await loadReactBinding();

    let shouldLose = true;
    const setup = runtimeSetup({
      app: app({ id: "local-held-remount", machines: { cardSave: CardSaveMachine } }),
      services: Layer.succeed(
        SaveApi,
        SaveApi.of({
          save: () => (shouldLose ? Effect.fail(new SaveNoResponse()) : Effect.void),
        }),
      ),
    });

    const sameInput = { card: "c1" } as const;
    const otherInput = { card: "other" } as const;
    const seen = { remounted: [] as Array<string>, other: [] as Array<string> };
    const handles: Record<string, { send: (e: unknown) => void } | undefined> = {};

    const Slot = ({
      phase,
      cardInput,
      bucket,
    }: {
      readonly phase: string;
      readonly cardInput: typeof CardSave.Input.Type;
      readonly bucket: "first" | "remounted" | "other";
    }) => {
      const actor = useActor(CardSaveMachine, { input: cardInput });
      handles[bucket] = actor;

      React.useEffect(
        () =>
          actor.onEmit({
            Saved: ({ card }: { card: string }) => {
              if (bucket !== "first") seen[bucket].push(`Saved:${card}`);
            },
          }),
        [actor, bucket],
      );

      const op = useView(actor, (s: Snapshot<typeof CardSave, "outside">) =>
        Option.match(CardSave.O.save.get(s.operations, cardInput), {
          onNone: () => "Idle",
          onSome: (r) => (r.uncertain ? "Uncertain" : "Other"),
        }),
      );
      return React.createElement("span", { "data-phase": phase, "data-op": op }, op);
    };

    const mounted = await renderInDom(
      React.createElement(
        FlowProvider,
        { setup },
        React.createElement(Slot, { phase: "first", cardInput: sameInput, bucket: "first" }),
        React.createElement(Slot, { phase: "other", cardInput: otherInput, bucket: "other" }),
      ),
    );
    try {
      await act(async () => {
        handles.first?.send(CardSave.E.Save());
        await pauseMs(20);
      });

      await mounted.rerender(
        React.createElement(
          FlowProvider,
          { setup },
          React.createElement(Slot, { phase: "other", cardInput: otherInput, bucket: "other" }),
        ),
      );
      await act(async () => {
        await pauseMs(GRACE_WAIT_MS);
      });
      expect(mounted.container.querySelector('[data-phase="other"]')?.textContent).toBe("Idle");

      await mounted.rerender(
        React.createElement(
          FlowProvider,
          { setup },
          React.createElement(Slot, {
            phase: "remounted",
            cardInput: sameInput,
            bucket: "remounted",
          }),
          React.createElement(Slot, { phase: "other", cardInput: otherInput, bucket: "other" }),
        ),
      );

      expect(mounted.container.querySelector('[data-phase="remounted"]')?.textContent).toBe(
        "Uncertain",
      );
      expect(mounted.container.querySelector('[data-phase="other"]')?.textContent).toBe("Idle");

      shouldLose = false;
      await act(async () => {
        handles.remounted?.send(CardSave.E.Retry());
        await pauseMs(30);
      });

      expect(seen.remounted).toEqual(["Saved:c1"]);
      expect(seen.other).toEqual([]);
    } finally {
      await mounted.unmount();
    }
  });

  // Story of the wrong ending: oldest live local incarnation matching (machine, input) adopts the
  // unbound Held lane after its predecessor ends on freeGrace; wrong ending: newest ~3 or unequal
  // ~4 (or nobody) adopts it, or freeGrace prematurely ends an in-flight local incarnation.
  it("React O2, O3 (Story of the wrong ending): local identity Held lane moves oldest-first across matching incarnations, never to newest or unequal input", async () => {
    const saveSetup = runtimeSetup({
      app: app({ id: "story-local-oldest", machines: { cardSave: CardSaveMachine } }),
      services: Layer.succeed(SaveApi, SaveApi.of({ save: () => Effect.void })),
    });
    const baseStory = Story.app(saveSetup, {
      id: "react-browser/local-oldest-first",
      fixtures: [SaveFake],
    });
    const first = { machine: CardSave.id, name: "~1" } as const;
    const second = { machine: CardSave.id, name: "~2" } as const;
    const third = { machine: CardSave.id, name: "~3" } as const;
    const other = { machine: CardSave.id, name: "~4" } as const;

    const steps = [
      StepData.create({ machine: CardSave.id, input: { card: "c1" }, props: {}, remade: false }),
      StepData.create({ machine: CardSave.id, input: { card: "c1" }, props: {}, remade: false }),
      StepData.create({ machine: CardSave.id, input: { card: "c1" }, props: {}, remade: false }),
      StepData.create({ machine: CardSave.id, input: { card: "other" }, props: {}, remade: false }),
      StepData.world({ words: [SaveServer.save.drop({ at: "response" })] }),
      StepData.send({ actor: first, event: CardSave.E.Save() }),
      StepData.detach({ actor: first }),
      StepData.advance({ duration: RuntimeDefaults.freeGrace }),
      StepData.checkpoint({ name: "adopted" }),
      // Wrong-ending probes: Retry on newest ~3 or unequal ~4 never adopts Held or emits Saved.
      StepData.send({ actor: third, event: CardSave.E.Retry() }),
      StepData.emits({ actor: third, emits: [] }),
      StepData.send({ actor: other, event: CardSave.E.Retry() }),
      StepData.emits({ actor: other, emits: [] }),
      StepData.send({ actor: second, event: CardSave.E.Retry() }),
      StepData.emits({
        actor: second,
        emits: [{ name: "Saved", payload: { card: "c1" }, address: "" }],
      }),
    ];

    const run = await baseStory.run({ steps });
    const heldLanes =
      run.checkpoints.adopted?.inspection.lanes.filter((l) => l.state === "Held") ?? [];
    expect(heldLanes.map((l) => l.actor)).toEqual([actorKey(second)]);
  });

  it("React O2, O3 (Story): inFlight clears Alarm.Grace across freeGrace and finishes on first without stealing", async () => {
    const saveSetup = runtimeSetup({
      app: app({ id: "story-local-inflight", machines: { cardSave: CardSaveMachine } }),
      services: Layer.succeed(SaveApi, SaveApi.of({ save: () => Effect.void })),
    });
    const baseStory = Story.app(saveSetup, {
      id: "react-browser/local-inflight",
      fixtures: [SaveFake],
    });
    const first = { machine: CardSave.id, name: "~1" } as const;
    const second = { machine: CardSave.id, name: "~2" } as const;

    const steps = [
      StepData.create({ machine: CardSave.id, input: { card: "c1" }, props: {}, remade: false }),
      StepData.create({ machine: CardSave.id, input: { card: "c1" }, props: {}, remade: false }),
      StepData.world({ words: [SaveServer.save.hold()] }),
      StepData.send({ actor: first, event: CardSave.E.Save() }),
      StepData.detach({ actor: first }),
      StepData.advance({ duration: RuntimeDefaults.freeGrace }),
      StepData.checkpoint({ name: "stillInFlight" }),
      StepData.world({ words: [SaveServer.save.release()] }),
      StepData.emits({
        actor: first,
        emits: [{ name: "Saved", payload: { card: "c1" }, address: "" }],
      }),
      StepData.emits({ actor: second, emits: [] }),
      StepData.advance({ duration: RuntimeDefaults.freeGrace }),
      StepData.checkpoint({ name: "endedAfterSettle" }),
    ];

    const run = await baseStory.run({ steps });
    expect(
      run.checkpoints.stillInFlight?.inspection.lanes.filter((l) => l.actor === actorKey(first)),
    ).toHaveLength(1);
    expect(
      run.checkpoints.endedAfterSettle?.inspection.actors.some((a) => a.actor === actorKey(first)),
    ).toBe(false);
    expect(
      run.evidence.some((e) => e._tag === "Finished" && actorKey(e.actor) === actorKey(first)),
    ).toBe(true);
  });
});
