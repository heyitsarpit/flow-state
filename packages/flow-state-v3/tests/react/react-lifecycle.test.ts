import {
  Cause,
  Context,
  Deferred,
  Effect,
  Exit,
  Inspectable,
  Layer,
  Option,
  Ref,
  Schema,
} from "effect";
import { Window } from "happy-dom";
import * as React from "react";
import { act } from "react";
import { describe, expect, it } from "vite-plus/test";
import { OrgMachine } from "../../fixtures/session/machines/org.ts";
import { Store } from "../../src/host/persistence.ts";
import {
  actorRef,
  app,
  definition,
  Flow,
  FlowError,
  type LocalActor,
  machine,
  runtimeSetup,
  transaction,
} from "../../src/index.ts";
import { FlowProvider, useActor, useActorByRef, useView } from "../../src/react/index.ts";
import { Boundary, GRACE_WAIT_MS, pauseMs, renderInDom, waitUntil } from "./dom.ts";

// FLOW_STATE_ALLOW_UNKNOWN: globalThis.reportError receives whatever Failure/Cause reached it.
const formatReportedError = (err: unknown) => {
  if (!(err instanceof Error)) return Inspectable.toStringUnknown(err);

  if (err.cause === undefined) return err.message;

  const causeText = Cause.isCause(err.cause)
    ? Cause.pretty(err.cause)
    : Inspectable.toStringUnknown(err.cause);

  return `${err.message}\n${causeText}`;
};

describe("React binding lifecycle edge cases (React O1, O3)", () => {
  it("React O3: useActor across React <Activity mode='hidden'> past freeGrace re-subscribes useView to the new incarnation and preserves props", async () => {
    const Draft = definition({
      id: "ReactActivity/Draft",
      states: ["READY"],
      events: { Bump: {} },
      props: {
        label: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("default"))),
      },
      memory: { count: Flow.initial(Schema.Number, 0) },
    });

    const DraftMachine = machine(Draft, ({ S }) => ({
      default: S.READY,
      on: { Bump: { updateMemory: ({ memory }) => ({ count: memory.count + 1 }) } },
    }));

    const setup = runtimeSetup({
      app: app({ id: "react-activity-grace", machines: { draft: DraftMachine } }),
    });

    let actorHandle: LocalActor<typeof Draft> | undefined;

    const Child = () => {
      const actor = useActor(DraftMachine);
      actorHandle = actor;
      const initialized = React.useRef(false);
      React.useEffect(() => {
        if (!initialized.current) {
          initialized.current = true;
          actor.setProps({ label: "kept" });
        }
      }, [actor]);
      const view = useView(actor, (s) => `${s.props.label}:${String(s.memory.count)}`);

      return React.createElement("span", { "data-draft": view }, view);
    };

    const Host = ({ mode }: { readonly mode: "visible" | "hidden" }) =>
      React.createElement(
        FlowProvider,
        { setup },
        React.createElement(React.Activity, { mode, children: React.createElement(Child) }),
      );

    const mounted = await renderInDom(React.createElement(Host, { mode: "visible" }));

    try {
      await waitUntil(
        () => mounted.container.querySelector("[data-draft]")?.textContent === "kept:0",
      );
      await act(async () => {
        actorHandle?.send(Draft.E.Bump());
      });
      await waitUntil(
        () => mounted.container.querySelector("[data-draft]")?.textContent === "kept:1",
      );

      // First cycle: detach past freeGrace without calling setProps again; pre-existing "kept" survives on ~2.
      await mounted.rerender(React.createElement(Host, { mode: "hidden" }));
      await act(async () => {
        await pauseMs(GRACE_WAIT_MS);
      });
      await mounted.rerender(React.createElement(Host, { mode: "visible" }));
      await waitUntil(
        () => mounted.container.querySelector("[data-draft]")?.textContent === "kept:0",
      );

      // Second cycle: setProps while detached after incarnation ended, then reveal and drive ~3.
      await mounted.rerender(React.createElement(Host, { mode: "hidden" }));
      await act(async () => {
        await pauseMs(GRACE_WAIT_MS);
        actorHandle?.setProps({ label: "after-grace" });
      });
      await mounted.rerender(React.createElement(Host, { mode: "visible" }));
      await waitUntil(
        () => mounted.container.querySelector("[data-draft]")?.textContent === "after-grace:0",
      );

      await act(async () => {
        actorHandle?.send(Draft.E.Bump());
      });
      await waitUntil(
        () => mounted.container.querySelector("[data-draft]")?.textContent === "after-grace:1",
      );
      expect(mounted.container.querySelector("[data-draft]")?.textContent).toBe("after-grace:1");
    } finally {
      await mounted.unmount();
    }
  });

  it("React O1: ProviderGrace expiry delivers failed service finalizer cleanups to host.report", async () => {
    const reported: Array<string> = [];
    const hadReportError = Object.getOwnPropertyDescriptor(globalThis, "reportError");
    Object.defineProperty(globalThis, "reportError", {
      // FLOW_STATE_ALLOW_UNKNOWN: host reportError receives unknown failure values.
      value: (err: unknown) => void reported.push(formatReportedError(err)),
      configurable: true,
    });

    class GraceSvc extends Context.Service<GraceSvc, { readonly ok: boolean }>()(
      "react/GraceSvc",
    ) {}

    const graceOp = transaction({
      id: "React/GraceCheck",
      input: {},
      key: [],
      concurrency: "reject",
      services: [GraceSvc],
      commit: () => GraceSvc.use(() => Effect.void),
    });

    const Ping = definition({
      id: "ReactGraceReport/Ping",
      states: ["IDLE"],
      events: {},
      internalEvents: { Done: {}, Unsure: Flow.uncertain({}) },
      operations: ({ E }) => ({
        op: graceOp.outcomes({ success: E.Done, failure: {}, unknown: E.Unsure }),
      }),
    });

    const PingMachine = machine(Ping, ({ S }) => ({ default: S.IDLE }));

    const failingFinalizerLayer = Layer.effect(
      GraceSvc,
      Effect.acquireRelease(Effect.succeed({ ok: true }), () =>
        Effect.die(new Error("provider-grace-service-boom")),
      ),
    );

    const setup = runtimeSetup({
      app: app({ id: "react-grace-report", machines: { ping: PingMachine } }),
      services: failingFinalizerLayer,
    });

    const Probe = () => {
      useActor(PingMachine);

      return React.createElement("span", { "data-grace-probe": "ready" }, "ready");
    };

    const mounted = await renderInDom(
      React.createElement(FlowProvider, { setup }, React.createElement(Probe)),
    );

    try {
      await waitUntil(() => mounted.container.querySelector("[data-grace-probe]") !== null);
      await mounted.unmount();
      await waitUntil(() => reported.some((msg) => msg.includes("provider-grace-service-boom")));
      expect(reported.some((msg) => msg.includes("provider-grace-service-boom"))).toBe(true);
    } finally {
      if (hadReportError === undefined) Reflect.deleteProperty(globalThis, "reportError");
      else Object.defineProperty(globalThis, "reportError", hadReportError);
    }
  });

  it("React O1: BootFailed inside FlowProvider closes acquired servicesScope immediately without leaking", async () => {
    const acquired = Ref.makeUnsafe(false);
    const closed = Ref.makeUnsafe(false);

    class AcquiredSvc extends Context.Service<AcquiredSvc, { readonly ok: boolean }>()(
      "react/AcquiredSvc",
    ) {}

    class MissingSvc extends Context.Service<MissingSvc, { readonly ok: boolean }>()(
      "react/MissingSvc",
    ) {}

    const needMissing = transaction({
      id: "React/NeedMissing",
      input: {},
      key: [],
      concurrency: "reject",
      services: [MissingSvc],
      commit: () => MissingSvc.use(() => Effect.void),
    });

    const Broken = definition({
      id: "ReactBootLeak/Broken",
      states: ["IDLE"],
      events: {},
      internalEvents: { Done: {}, Unsure: Flow.uncertain({}) },
      operations: ({ E }) => ({
        need: needMissing.outcomes({ success: E.Done, failure: {}, unknown: E.Unsure }),
      }),
    });

    const BrokenMachine = machine(Broken, ({ S }) => ({ default: S.IDLE }));

    const scopedLayer = Layer.effect(
      AcquiredSvc,
      Effect.acquireRelease(Ref.set(acquired, true).pipe(Effect.as({ ok: true })), () =>
        Ref.set(closed, true),
      ),
    );

    const failSetup = runtimeSetup({
      app: app({ id: "react-boot-leak", machines: { broken: BrokenMachine } }),
      services: Layer.merge(
        scopedLayer,
        Layer.effect(MissingSvc, Effect.die(new Error("missing-boot"))),
      ),
    });

    const Child = () => {
      useActor(BrokenMachine);

      return React.createElement("span", null, "never");
    };

    const view = await renderInDom(
      React.createElement(
        Boundary,
        null,
        React.createElement(FlowProvider, { setup: failSetup }, React.createElement(Child)),
      ),
    );

    try {
      await waitUntil(() => view.container.querySelector("[data-boundary]") !== null);
      expect(Ref.getUnsafe(acquired)).toBe(true);
      expect(Ref.getUnsafe(closed)).toBe(true);
    } finally {
      await view.unmount();
    }
  });

  it("React O1: setup.construct() registers zero visibilitychange or pagehide DOM listeners before ready()", () => {
    const win = new Window();
    const hadWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    const hadDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
    const hadAdd = Object.getOwnPropertyDescriptor(globalThis, "addEventListener");
    const hadRemove = Object.getOwnPropertyDescriptor(globalThis, "removeEventListener");

    const added: Array<string> = [];
    const origDocAdd = win.document.addEventListener.bind(win.document);
    const origWinAdd = win.addEventListener.bind(win);

    const trackDocAdd: typeof win.document.addEventListener = (type, listener, options) => {
      if (type === "visibilitychange" || type === "pagehide") added.push(`doc:${type}`);

      return origDocAdd(type, listener, options);
    };

    const trackWinAdd: typeof win.addEventListener = (type, listener, options) => {
      if (type === "visibilitychange" || type === "pagehide") added.push(`win:${type}`);

      return origWinAdd(type, listener, options);
    };

    win.document.addEventListener = trackDocAdd;
    win.addEventListener = trackWinAdd;

    Object.defineProperty(globalThis, "window", { value: win, configurable: true });
    Object.defineProperty(globalThis, "document", { value: win.document, configurable: true });
    Object.defineProperty(globalThis, "addEventListener", {
      value: trackWinAdd,
      configurable: true,
    });
    Object.defineProperty(globalThis, "removeEventListener", {
      value: win.removeEventListener.bind(win),
      configurable: true,
    });

    try {
      const setup = runtimeSetup({
        app: app({ id: "react-construct-no-dom-listeners", machines: { org: OrgMachine } }),
      });

      for (let i = 0; i < 5; i++) setup.construct();
      expect(added).toEqual([]);
    } finally {
      if (hadWindow === undefined) Reflect.deleteProperty(globalThis, "window");
      else Object.defineProperty(globalThis, "window", hadWindow);

      if (hadDocument === undefined) Reflect.deleteProperty(globalThis, "document");
      else Object.defineProperty(globalThis, "document", hadDocument);

      if (hadAdd === undefined) Reflect.deleteProperty(globalThis, "addEventListener");
      else Object.defineProperty(globalThis, "addEventListener", hadAdd);

      if (hadRemove === undefined) Reflect.deleteProperty(globalThis, "removeEventListener");
      else Object.defineProperty(globalThis, "removeEventListener", hadRemove);

      win.close();
    }
  });

  it("Actors R23; React O1: pagehide failing cleanup under FlowProvider setup reports to host.report once even after later ProviderGrace close", async () => {
    const reported: Array<string> = [];
    const hadReportError = Object.getOwnPropertyDescriptor(globalThis, "reportError");
    Object.defineProperty(globalThis, "reportError", {
      // FLOW_STATE_ALLOW_UNKNOWN: host reportError receives unknown failure values.
      value: (err: unknown) => void reported.push(formatReportedError(err)),
      configurable: true,
    });

    class PagehideSvc extends Context.Service<
      PagehideSvc,
      { readonly hold: () => Effect.Effect<void> }
    >()("react/PagehideSvc") {}

    const cleanupStarted = Deferred.makeUnsafe<void>();

    const holdOp = transaction({
      id: "React/PagehideHold",
      input: {},
      key: [],
      concurrency: "reject",
      services: [PagehideSvc],
      commit: () => PagehideSvc.use((s) => s.hold()),
    });

    const M = definition({
      id: "ReactPagehideSingle/M",
      states: ["IDLE", "RUNNING"],
      events: { Start: {}, Ping: {} },
      internalEvents: { Done: {}, Unsure: Flow.uncertain({}) },
      operations: ({ E }) => ({
        op: holdOp.outcomes({ success: E.Done, failure: {}, unknown: E.Unsure }),
      }),
    });

    const MMachine = machine(M, ({ S, O }) => ({
      default: S.IDLE,
      states: {
        IDLE: {
          on: { Start: { target: S.RUNNING, actions: [O.op.commit(() => ({}))] }, Ping: S.IDLE },
        },
        RUNNING: { on: { Ping: S.RUNNING } },
      },
    }));

    const setup = runtimeSetup({
      app: app({ id: "react-pagehide-single-report", machines: { m: MMachine } }),
      services: Layer.succeed(
        PagehideSvc,
        PagehideSvc.of({
          hold: () =>
            Effect.acquireUseRelease(
              Effect.void,
              () => Effect.never,
              () =>
                Deferred.succeed(cleanupStarted, undefined).pipe(
                  Effect.andThen(Effect.die(new Error("pagehide-once-in-provider"))),
                ),
            ),
        }),
      ),
    });

    let handle: LocalActor<typeof M> | undefined;

    const Probe = () => {
      handle = useActor(MMachine);

      return React.createElement("span", { "data-ph-probe": "ready" }, "ready");
    };

    const mounted = await renderInDom(
      React.createElement(FlowProvider, { setup }, React.createElement(Probe)),
    );

    try {
      await waitUntil(() => mounted.container.querySelector("[data-ph-probe]") !== null);
      await act(async () => {
        handle?.send(M.E.Start());
        await pauseMs(20);
      });

      const view = mounted.container.ownerDocument.defaultView;

      if (view !== null) view.dispatchEvent(new view.Event("pagehide"));
      await Effect.runPromise(Deferred.await(cleanupStarted).pipe(Effect.timeout("500 millis")));
      await waitUntil(() => reported.length >= 1);
      expect(reported).toHaveLength(1);

      // Flush settled pagehide op via benign Ping, then unmount past freeGrace: must NOT double-report cleanup.
      await act(async () => {
        handle?.send(M.E.Ping());
      });
      await mounted.unmount();
      await pauseMs(GRACE_WAIT_MS + 50);
      expect(reported).toHaveLength(1);
    } finally {
      if (hadReportError === undefined) Reflect.deleteProperty(globalThis, "reportError");
      else Object.defineProperty(globalThis, "reportError", hadReportError);
    }
  });

  it("React O1: Stopped defect during setup boot surfaces through ErrorBoundary without double-reporting to host.report", async () => {
    const reported: Array<string> = [];
    const hadReportError = Object.getOwnPropertyDescriptor(globalThis, "reportError");
    Object.defineProperty(globalThis, "reportError", {
      // FLOW_STATE_ALLOW_UNKNOWN: host reportError receives unknown failure values.
      value: (err: unknown) => void reported.push(formatReportedError(err)),
      configurable: true,
    });

    const brokenRecords = new Map<string, string>([["actor/x", "{}"]]);
    brokenRecords[Symbol.iterator] = () => {
      // oxlint-disable-next-line lint-bomb/no-throw-in-core -- simulates corrupt stored records throwing inside boot step
      throw new Error("stopped-boot-step-defect");
    };

    const Bare = definition({ id: "ReactStoppedBoot/Bare", states: ["IDLE"], events: {} });
    const BareMachine = machine(Bare, ({ S }) => ({ default: S.IDLE }));

    const setup = runtimeSetup({
      app: app({ id: "react-stopped-boot-report", machines: { bare: BareMachine } }),
      scope: "s",
      persistence: {},
      services: Layer.succeed(
        Store,
        Store.of({
          load: Effect.succeed(brokenRecords),
          write: () => Effect.void,
          clear: Effect.void,
        }),
      ),
    });

    const Child = () => {
      useActor(BareMachine);

      return React.createElement("span", null, "never");
    };

    const mounted = await renderInDom(
      React.createElement(
        Boundary,
        null,
        React.createElement(FlowProvider, { setup }, React.createElement(Child)),
      ),
    );

    try {
      await waitUntil(() => mounted.container.querySelector("[data-boundary]") !== null);
      await pauseMs(50);
      expect(reported).toEqual([]);
    } finally {
      await mounted.unmount();

      if (hadReportError === undefined) Reflect.deleteProperty(globalThis, "reportError");
      else Object.defineProperty(globalThis, "reportError", hadReportError);
    }
  });

  it("React O1, O3: disposing an external Runtime keeps useActor final snapshot and throws RuntimeDisposed on later send/setProps", async () => {
    const Draft = definition({
      id: "ReactPostDispose/Draft",
      states: ["READY"],
      events: { Bump: {} },
      props: {
        label: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("default"))),
      },
      memory: { count: Flow.initial(Schema.Number, 0) },
    });

    const DraftMachine = machine(Draft, ({ S }) => ({
      default: S.READY,
      on: { Bump: { updateMemory: ({ memory }) => ({ count: memory.count + 1 }) } },
    }));

    const external = runtimeSetup({
      app: app({ id: "react-post-dispose-useactor", machines: { draft: DraftMachine } }),
    }).construct();

    await Effect.runPromise(external.ready());
    let actorHandle: LocalActor<typeof Draft> | undefined;

    const Child = () => {
      const actor = useActor(DraftMachine);
      actorHandle = actor;
      const view = useView(actor, (s) => `${s.props.label}:${String(s.memory.count)}`);

      return React.createElement("span", { "data-post": view }, view);
    };

    const mounted = await renderInDom(
      React.createElement(FlowProvider, { runtime: external }, React.createElement(Child)),
    );

    try {
      await waitUntil(() => actorHandle !== undefined);
      await act(async () => {
        actorHandle?.setProps({ label: "kept" });
        actorHandle?.send(Draft.E.Bump());
      });
      await waitUntil(
        () => mounted.container.querySelector("[data-post]")?.textContent === "kept:1",
      );

      await act(async () => {
        await Effect.runPromise(external.dispose());
      });

      const snap = actorHandle?.getSnapshot();
      expect(
        Option.map(
          snap ?? Option.none(),
          (s) => `${s.lifecycle}:${s.props.label}:${String(s.memory.count)}`,
        ),
      ).toEqual(Option.some("disposed:kept:1"));
      expect(() => actorHandle?.send(Draft.E.Bump())).toThrow(FlowError);
      expect(() => actorHandle?.setProps({ label: "late" })).toThrow(FlowError);

      // Also verify an unattached handle rendered after external Runtime disposal throws RuntimeDisposed.
      let postHandle: LocalActor<typeof Draft> | undefined;

      const PostChild = () => {
        postHandle = useActor(DraftMachine);

        return React.createElement("span", null, "post");
      };

      await mounted.rerender(
        React.createElement(FlowProvider, { runtime: external }, React.createElement(PostChild)),
      );
      expect(() => postHandle?.send(Draft.E.Bump())).toThrow(FlowError);
      expect(() => postHandle?.setProps({ label: "after" })).toThrow(FlowError);
    } finally {
      await mounted.unmount();
    }
  });

  it("React O1: unmounting one sibling FlowProvider runtime during async ready keeps surviving sibling live", async () => {
    class BootSvc extends Context.Service<BootSvc, { readonly ok: boolean }>()(
      "react/BootSiblingSvc",
    ) {}

    const bootGate = Deferred.makeUnsafe<void>();

    const PeerDef = definition({
      id: "ReactBootSibling/PeerDef",
      states: ["READY"],
      events: { Bump: {} },
      memory: { count: Flow.initial(Schema.Number, 0) },
    });

    const PeerMachine = machine(PeerDef, ({ S }) => ({
      default: S.READY,
      on: { Bump: { updateMemory: ({ memory }) => ({ count: memory.count + 1 }) } },
    }));

    const refA = actorRef(PeerMachine, "a");
    const refB = actorRef(PeerMachine, "b");

    const ext = runtimeSetup({
      app: app({ id: "react-sibling-external-boot", machines: { peer: PeerMachine } }),
      services: Layer.effect(BootSvc, Deferred.await(bootGate).pipe(Effect.as({ ok: true }))),
    }).construct();

    void Effect.runFork(ext.ready());

    const Sibling = ({ id, target }: { readonly id: string; readonly target: typeof refA }) => {
      const actor = useActorByRef(target, {});
      React.useEffect(() => {
        if (id === "b") actor.send(PeerDef.E.Bump());
      }, [actor, id]);
      const count = useView(actor, (s) => `${s.state}:${String(s.memory.count)}`);

      return React.createElement("span", { "data-sibling": id }, count);
    };

    const mounted = await renderInDom(
      React.createElement(
        "div",
        null,
        React.createElement(
          FlowProvider,
          { key: "a", runtime: ext },
          React.createElement(Sibling, { id: "a", target: refA }),
        ),
        React.createElement(
          FlowProvider,
          { key: "b", runtime: ext },
          React.createElement(Sibling, { id: "b", target: refB }),
        ),
      ),
    );

    try {
      expect(mounted.container.querySelector('[data-sibling="a"]')?.textContent).toBe("READY:0");
      expect(mounted.container.querySelector('[data-sibling="b"]')?.textContent).toBe("READY:0");

      // Unmount first sibling while external runtime ready() is still pending.
      await mounted.rerender(
        React.createElement(
          "div",
          null,
          React.createElement(
            FlowProvider,
            { key: "b", runtime: ext },
            React.createElement(Sibling, { id: "b", target: refB }),
          ),
        ),
      );

      await act(async () => {
        Deferred.doneUnsafe(bootGate, Exit.void);
        await pauseMs(20);
      });

      await waitUntil(
        () => mounted.container.querySelector('[data-sibling="b"]')?.textContent === "READY:1",
      );
      expect(mounted.container.querySelector('[data-sibling="b"]')?.textContent).toBe("READY:1");
    } finally {
      await mounted.unmount();
      await Effect.runPromiseExit(ext.dispose());
    }
  });
});
