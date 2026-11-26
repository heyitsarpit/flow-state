import { readFileSync } from "node:fs";
import { Cause, Effect, Predicate, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import * as Internals from "../../src/host/internals.ts";
import { app, actorRef, definition, Flow, machine, runtimeSetup } from "../../src/index.ts";
import { loose } from "../../src/test/loose.ts";
import { hostile } from "./surface.ts";

const PACKAGE = new URL("../../", import.meta.url);

const Probe = definition({
  id: "SurfaceReports/Probe",
  states: ["IDLE"],
  events: { Ping: {} },
  emits: { Told: {} },
  memory: { count: Flow.initial(Schema.Number, 0) },
});

const ProbeMachine = machine(Probe, ({ S, emits }) => ({
  default: S.IDLE,
  on: {
    Ping: {
      updateMemory: ({ memory }) => ({ count: memory.count + 1 }),
      emit: [emits.Told.from(() => ({}))],
    },
  },
}));

const probeRef = actorRef(ProbeMachine, "p");

const withReportErrorSpy = async (
  // FLOW_STATE_ALLOW_UNKNOWN: global reportError receives arbitrary failure payloads.
  onGlobal: (err: unknown) => void,
  body: () => Promise<void>,
) => {
  const hadReportError = Object.getOwnPropertyDescriptor(globalThis, "reportError");

  Object.defineProperty(globalThis, "reportError", {
    value: onGlobal,
    configurable: true,
  });

  try {
    await body();
  } finally {
    if (hadReportError === undefined) Reflect.deleteProperty(globalThis, "reportError");
    else Object.defineProperty(globalThis, "reportError", hadReportError);
  }
};

describe("a listener's throw in the surface walk is a report the test hears (Host R3)", () => {
  it("Host R3: surface.test.ts attaches Internals.onReport and hostile callbacks stay off globalThis.reportError", async () => {
    const surfaceTest = readFileSync(new URL("tests/surface/surface.test.ts", PACKAGE), "utf8");
    expect(Predicate.isFunction(Internals.onReport)).toBe(true);

    const setup = runtimeSetup({
      app: app({ id: "surface-hostile-probe", machines: { p: ProbeMachine } }),
    });

    const runtime = setup.construct();
    // FLOW_STATE_ALLOW_UNKNOWN: host report Causes wrap arbitrary thrown values.
    const observed: Array<Cause.Cause<unknown>> = [];
    // FLOW_STATE_ALLOW_UNKNOWN: globalThis.reportError receives unknown payloads.
    const globalReports: Array<unknown> = [];
    const stopObserve = Internals.onReport(runtime, (cause) => void observed.push(cause));

    await withReportErrorSpy(
      (err) => void globalReports.push(err),
      async () => {
        try {
          await Effect.runPromise(runtime.ready());
          const actor = runtime.ensureActor(probeRef);

          const listener =
            hostile.find(([name]) => name.includes("function"))?.[1]() ??
            (() => {
              throw new Error("hostile listener");
            });

          if (Predicate.isFunction(listener)) actor.subscribe(loose(listener));
          actor.subscribe(() => {
            throw new Error("surface hostile throw");
          });
          actor.send(Probe.E.Ping());
          await Effect.runPromise(Effect.yieldNow);
        } finally {
          await Effect.runPromise(runtime.dispose());
          stopObserve();
        }
      },
    );

    expect(surfaceTest).toContain("onReport");
    expect(observed.length).toBeGreaterThanOrEqual(1);
    expect(globalReports).toEqual([]);
  });

  it("Host R3, I5: an observed runtime routes listener throws to its report observer without triggering globalThis.reportError", async () => {
    expect(Predicate.isFunction(Internals.onReport)).toBe(true);

    const setup = runtimeSetup({
      app: app({ id: "surface-report-probe", machines: { p: ProbeMachine } }),
    });

    const runtime = setup.construct();
    // FLOW_STATE_ALLOW_UNKNOWN: host report Causes wrap arbitrary thrown values.
    const observed: Array<Cause.Cause<unknown>> = [];
    const stopObserve = Internals.onReport(runtime, (cause) => void observed.push(cause));

    let globalCalls = 0;

    await withReportErrorSpy(
      () => void (globalCalls += 1),
      async () => {
        try {
          await Effect.runPromise(runtime.ready());
          const actor = runtime.ensureActor(probeRef);

          const stopSub = actor.subscribe(() => {
            throw new Error("subscribe listener bug");
          });

          const stopEmit = actor.onEmit({
            Told: () => {
              throw new Error("emit listener bug");
            },
          });

          actor.send(Probe.E.Ping());
          await Effect.runPromise(Effect.yieldNow);
          stopSub();
          stopEmit();
        } finally {
          await Effect.runPromise(runtime.dispose());
          stopObserve();
        }
      },
    );

    expect(globalCalls).toBe(0);
    expect(observed).toHaveLength(2);
    const messages = observed.map((c) => Cause.pretty(c));
    expect(messages[0]).toContain("subscribe listener bug");
    expect(messages[1]).toContain("emit listener bug");
  });

  it("Host R3 (negative guard): an unattached runtime still delivers listener throws to globalThis.reportError", async () => {
    const setup = runtimeSetup({
      app: app({ id: "surface-unobserved-probe", machines: { p: ProbeMachine } }),
    });

    const runtime = setup.construct();
    // FLOW_STATE_ALLOW_UNKNOWN: globalThis.reportError receives unknown payloads.
    const globalReports: Array<unknown> = [];

    await withReportErrorSpy(
      (err) => void globalReports.push(err),
      async () => {
        try {
          await Effect.runPromise(runtime.ready());
          const actor = runtime.ensureActor(probeRef);
          actor.subscribe(() => {
            throw new Error("unobserved listener bug");
          });
          actor.send(Probe.E.Ping());
          await Effect.runPromise(Effect.yieldNow);
        } finally {
          await Effect.runPromise(runtime.dispose());
        }
      },
    );

    expect(globalReports.length).toBeGreaterThanOrEqual(1);
  });
});
