import { existsSync, readdirSync, readFileSync } from "node:fs";
import { Deferred, Effect, Layer, Option, Ref, Schema } from "effect";
import * as React from "react";
import { act } from "react";
import { describe, expect, it } from "vite-plus/test";
import { Evidence } from "../../src/host/internals.ts";
import { StepperMachine } from "../../fixtures/number-input/machines/stepper.ts";
import { Pager, PagerMachine } from "../../fixtures/search/machines/pager.ts";
import { Org, OrgMachine } from "../../fixtures/session/machines/org.ts";
import { onEvidence } from "../../src/host/internals.ts";
import { Store } from "../../src/host/persistence.ts";
import { Fake } from "../../src/host/testing/index.ts";
import {
  type Actor,
  actorRef,
  app,
  definition,
  Flow,
  type LocalActor,
  machine,
  runtimeSetup,
  subroutine,
} from "../../src/index.ts";
import * as ReactBinding from "../../src/react/index.ts";
import { FlowProvider, useActor, useActorByRef, useView } from "../../src/react/index.ts";
import { Boundary, GRACE_WAIT_MS, pauseMs, renderInDom, waitUntil } from "./dom.ts";

const PACKAGE = new URL("../../", import.meta.url);

// RETURN_TYPE: recursive directory walk returning URL[].
const collectSourceFiles = (dir: URL): Array<URL> =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const next = new URL(entry.isDirectory() ? `${entry.name}/` : entry.name, dir);

    if (entry.isDirectory()) return collectSourceFiles(next);

    if (/\.(?:ts|tsx)$/u.test(entry.name)) return [next];

    return [];
  });

const PackageExports = Schema.fromJsonString(
  Schema.Struct({
    exports: Schema.Record(
      Schema.String,
      Schema.Union([
        Schema.String,
        Schema.Struct({
          types: Schema.String,
          import: Schema.Union([Schema.String, Schema.Record(Schema.String, Schema.String)]),
        }),
      ]),
    ),
  }),
);

// ── 1. Package route & minimal export surface (Package O1; React O1–O4) ─────────────────
describe("the minimal React binding route (Package O1; React O1)", () => {
  it("Package O1: package.json exports ./react, src/react/index.ts starts with 'use client' and exposes the binding", () => {
    const pkg = Schema.decodeUnknownSync(PackageExports)(
      readFileSync(new URL("package.json", PACKAGE), "utf8"),
    );

    expect(pkg.exports["./react"]).toEqual({
      types: "./dist/react/index.d.mts",
      import: "./dist/react/index.mjs",
    });

    const entryUrl = new URL("src/react/index.ts", PACKAGE);
    expect(existsSync(entryUrl)).toBe(true);
    expect(readFileSync(entryUrl, "utf8").trimStart().startsWith('"use client"')).toBe(true);

    expect(Object.keys(ReactBinding).toSorted()).toEqual([
      "FlowProvider",
      "Hydrate",
      "handle",
      "useActor",
      "useActorByRef",
      "useNow",
      "useOnEmit",
      "useView",
    ]);
  });
});

// ── 2. FlowProvider lifecycle (React O1; Binding Condition 4) ─────────────────────────
describe("FlowProvider lifecycle (React O1; Binding Condition 4)", () => {
  it("React O1, Condition 4 (wrong-ending check): switching FlowProvider scope preserves within grace, disposes past grace, and reuses same-scope new setup objects", async () => {
    const loadsAlice = Ref.makeUnsafe(0);

    const countingLayer = () =>
      Layer.effect(
        Store,
        Effect.map(Effect.service(Store), (inner) =>
          Store.of({
            load: Effect.tap(inner.load, () => Ref.update(loadsAlice, (n) => n + 1)),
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

    let latestOrg: Actor<typeof Org> | undefined;

    const OrgProbe = () => {
      const org = useActorByRef(aliceOrgRef, {});
      latestOrg = org;
      const name = useView(org, (s) => s.memory.name);

      return React.createElement("span", { "data-org": name }, name);
    };

    const view = await renderInDom(
      React.createElement(FlowProvider, { setup: aliceSetup }, React.createElement(OrgProbe)),
    );

    try {
      await waitUntil(() => Effect.runSync(Ref.get(loadsAlice)) >= 1);
      await act(async () => {
        latestOrg?.send(Org.E.Rename({ name: "Acme" }));
        await pauseMs(20);
      });
      expect(view.container.querySelector("[data-org]")?.textContent).toBe("Acme");
      expect(Effect.runSync(Ref.get(loadsAlice))).toBe(1);

      // Re-rendering with a fresh setup object of the SAME app & scope reuses the live Runtime.
      const aliceSetupCopy = makeAliceSetup();
      await view.rerender(
        React.createElement(FlowProvider, { setup: aliceSetupCopy }, React.createElement(OrgProbe)),
      );
      await pauseMs(20);
      expect(Effect.runSync(Ref.get(loadsAlice))).toBe(1);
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
      expect(Effect.runSync(Ref.get(loadsAlice))).toBe(1);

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
      await waitUntil(() => Effect.runSync(Ref.get(loadsAlice)) >= 2);
      expect(Effect.runSync(Ref.get(loadsAlice))).toBe(2);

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
        latestOrg?.send(Org.E.Rename({ name: "SharedTwo" }));
        await pauseMs(20);
      });
      expect(Effect.runSync(Ref.get(loadsAlice))).toBe(2);

      await view.rerender(
        React.createElement(FlowProvider, { setup: aliceSetup }, React.createElement(OrgProbe)),
      );
      await act(async () => {
        await pauseMs(GRACE_WAIT_MS);
      });
      expect(Effect.runSync(Ref.get(loadsAlice))).toBe(2);
      expect(view.container.querySelector("[data-org]")?.textContent).toBe("SharedTwo");
    } finally {
      await view.unmount();
    }
  });

  it("React O1: external runtime= prop is never disposed when FlowProvider unmounts past freeGrace", async () => {
    const orgRef = actorRef(OrgMachine, "ext");

    const setup = runtimeSetup({
      app: app({ id: "react-external-runtime", machines: { org: OrgMachine } }),
    });

    const external = setup.construct();
    await Effect.runPromise(external.ready());

    const OrgProbe = () => {
      const org = useActorByRef(orgRef, {});
      const name = useView(org, (s) => s.memory.name);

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
      const name = useView(org, (s) => s.memory.name);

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
      states: [{ STEP: HopSub }, "DONE"],
      events: { Go: {}, Side: {} },
      memory: {
        hops: Flow.initial(Schema.Number, 0),
        side: Flow.initial(Schema.Number, 0),
      },
    });

    const ChainMachine = machine(Chain, ({ S, E }) => ({
      default: S.STEP,
      on: {
        Side: { updateMemory: ({ memory }) => ({ side: memory.side + 1 }) },
      },
      states: {
        STEP: {
          on: {
            Go: {
              raise: [E.STEP.Hop],
            },
          },
          exits: {
            Done: {
              target: S.DONE,
              updateMemory: ({ memory }) => ({ hops: memory.hops + 2 }),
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
    let latestHandle: Actor<typeof Chain> | undefined;

    const Counter = () => {
      renders += 1;
      const actor = useActorByRef(chainRef, {});
      latestHandle = actor;
      const hops = useView(actor, (s) => s.memory.hops);

      return React.createElement("output", { "data-hops": hops }, String(hops));
    };

    const SameSlice = () => {
      sideViewRenders += 1;
      const actor = useActorByRef(chainRef, {});
      const side = useView(actor, (s) => s.memory.side);

      return React.createElement("span", { "data-side": side }, String(side));
    };

    const Sibling = () => {
      siblingRenders += 1;
      const actor = useActorByRef(siblingRef, {});
      const hops = useView(actor, (s) => s.memory.hops);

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
      expect(renders - beforeRenders <= 2).toBe(true);
      expect(sideViewRenders - sideBefore).toBe(0);
      expect(siblingRenders - siblingBefore).toBe(0);
    } finally {
      await mounted.unmount();
    }
  });

  it("React O1, O2, O3: discarded render produces zero trace/load, useView rejects ForeignActorRef, and pre-attach snapshot/FIFO sends/single replaceable setProps work", async () => {
    // 1. Discarded render leaves zero load/trace.
    const loads = Ref.makeUnsafe(0);

    const loadSpy = Layer.effect(
      Store,
      Effect.map(Effect.service(Store), (inner) =>
        Store.of({
          load: Effect.tap(inner.load, () => Ref.update(loads, (n) => n + 1)),
          write: inner.write,
          clear: inner.clear,
        }),
      ),
    ).pipe(Layer.provide(Fake.storage.layer()));

    const orgRef = actorRef(OrgMachine, "discarded");

    const discardSetup = runtimeSetup({
      app: app({
        id: "react-discard-trace",
        machines: { org: OrgMachine, stepper: StepperMachine },
      }),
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
      const name = useView(org, (s) => s.memory.name);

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
      expect(Effect.runSync(Ref.get(loads))).toBe(0);
    } finally {
      await discarded.unmount();
    }

    // Inspector confirms zero Incarnated/Turn trace events emitted from discarded render pass.
    const traceRt = discardSetup.construct();
    await Effect.runPromise(traceRt.ready());
    const discardTrace: Array<Evidence> = [];
    const stopDiscardInspect = onEvidence(traceRt, (e) => void discardTrace.push(e));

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
      const name = useView(foreignHandle, (s) => s.memory.name);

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
      const boundaryText =
        foreignView.container.querySelector("[data-boundary]")?.textContent ?? "";

      expect(/ForeignActorRef|foreign/iu.test(boundaryText)).toBe(true);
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
    let pagerTurns = 0;

    const inspector = onEvidence(rt, (e: Evidence) => {
      if (Evidence.$is("Turn")(e) && e.actor.machine === Pager.id) pagerTurns += 1;
    });

    let preSnapTotal: number | undefined;

    const PreAttachProbe = () => {
      const ordered = useActorByRef(orderedRef, {});
      const pager: LocalActor<typeof Pager> = useActor(PagerMachine);

      if (preSnapTotal === undefined)
        preSnapTotal = Option.getOrUndefined(pager.getSnapshot())?.props.total;

      React.useLayoutEffect(() => {
        // Two pre-attach setProps calls: single replaceable slot leaves only total: 2 (never runs Shrunk onProps).
        pager.setProps({ total: 10 });
        pager.setProps({ total: 2, size: 5 });
        // Three pre-attach sends: buffered FIFO [1, 2, 3].
        ordered.send(Ordered.E.Append({ n: 1 }));
        ordered.send(Ordered.E.Append({ n: 2 }));
        ordered.send(Ordered.E.Append({ n: 3 }));
      }, [ordered, pager]);

      const log = useView(ordered, (s) => s.memory.log.join(","));

      const val = useView(pager, (s) => `${String(s.props.total)}/${String(s.props.size)}`);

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
      expect(pagerTurns).toBe(0);
    } finally {
      inspector.dispose();
      await preView.unmount();
      await Effect.runPromise(rt.dispose());
    }
  });

  it("React O1, Condition 2: a local useActor actor never persists across unmount/reload even on a persisted Runtime", async () => {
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

    let latestNote: LocalActor<typeof LocalNote> | undefined;

    const NoteView = () => {
      const actor = useActor(LocalNoteMachine);
      latestNote = actor;
      const text = useView(actor, (s) => s.memory.text);

      return React.createElement("span", { "data-note": text }, text);
    };

    const first = await renderInDom(
      React.createElement(FlowProvider, { setup: makeSetup() }, React.createElement(NoteView)),
    );

    try {
      await act(async () => {
        latestNote?.send(LocalNote.E.Mark());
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

  it("React O1 (Condition 3 — closed binding alphabet): src/react, host/react*, and owners/react-pool use no DisposeActor/DisposeRuntime/Forget/FinalizationRegistry and only allowlisted Input.* calls", () => {
    const reactDir = new URL("src/react/", PACKAGE);
    expect(existsSync(reactDir)).toBe(true);

    const files = [
      ...collectSourceFiles(reactDir),
      new URL("src/host/react.ts", PACKAGE),
      new URL("src/host/react-local.ts", PACKAGE),
      new URL("src/host/react-bridge.ts", PACKAGE),
      new URL("src/host/owners/react-pool.ts", PACKAGE),
    ];

    expect(files.length > 0).toBe(true);

    const allowedInputs = new Set([
      "Ensure",
      "Create",
      "Props",
      "Release",
      "ProviderAcquire",
      "ProviderRelease",
      "Run",
    ]);

    for (const fileUrl of files) {
      const text = readFileSync(fileUrl, "utf8");
      expect(
        /\b(disposeActor|disposeRuntime|Forget|DisposeActor|DisposeRuntime|forget|FinalizationRegistry)\b/u.test(
          text,
        ),
      ).toBe(false);

      for (const match of text.matchAll(/\bInput\.([A-Za-z0-9_]+)/gu))
        expect(allowedInputs.has(match[1] ?? "")).toBe(true);
    }
  });
});
