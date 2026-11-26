import { readFileSync } from "node:fs";
import { Cause, Effect, Predicate, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import * as Internals from "../../../src/host/internals.ts";
import { app, actorRef, definition, Flow, machine, runtimeSetup } from "../../../src/index.ts";
import { loose } from "../../../src/test/loose.ts";
import { hostile } from "../../surface/surface.ts";

// Surface-walk throwing listeners previously reached `globalThis.reportError` (which Vitest/Node
// treats as unhandled errors and exits 1). Host reports must be observable by a test without
// escaping to `globalThis.reportError` (Host R3, I5).

const PACKAGE = new URL("../../../", import.meta.url);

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

describe("a listener's throw in the surface walk is a report the test hears (Host R3)", () => {
  it("Host R3: surface.test.ts observes runtime reports via Internals.onReport and hostile callbacks trigger zero unhandled reportError calls", async () => {
    const surfaceTest = readFileSync(new URL("tests/surface/surface.test.ts", PACKAGE), "utf8");
    const setup = runtimeSetup({
      app: app({ id: "surface-hostile-probe", machines: { p: ProbeMachine } }),
    });
    const runtime = setup.construct();

    const hadReportError = Object.getOwnPropertyDescriptor(globalThis, "reportError");
    const globalReports: Array<unknown> = [];

    Object.defineProperty(globalThis, "reportError", {
      value: (err: unknown) => void globalReports.push(err),
      configurable: true,
    });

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
      await Effect.runPromise(Effect.sleep("20 millis"));
    } finally {
      if (hadReportError === undefined) Reflect.deleteProperty(globalThis, "reportError");
      else Object.defineProperty(globalThis, "reportError", hadReportError);
      await Effect.runPromise(runtime.dispose());
    }

    expect(surfaceTest).toContain("onReport");
    expect(globalReports).toEqual([]);
  });

  it("Host R3, I5: an observed runtime routes listener throws to its report observer without triggering globalThis.reportError", async () => {
    const setup = runtimeSetup({
      app: app({ id: "surface-report-probe", machines: { p: ProbeMachine } }),
    });
    const runtime = setup.construct();

    const observe =
      Predicate.hasProperty(Internals, "onReport") && Predicate.isFunction(Internals.onReport)
        ? Internals.onReport
        : undefined;

    expect(typeof observe).toBe("function");

    const observed: Array<Cause.Cause<unknown>> = [];
    const stopObserve = observe?.(
      runtime,
      (cause: Cause.Cause<unknown>) => void observed.push(cause),
    );

    const hadReportError = Object.getOwnPropertyDescriptor(globalThis, "reportError");
    let globalCalls = 0;

    Object.defineProperty(globalThis, "reportError", {
      value: () => void (globalCalls += 1),
      configurable: true,
    });

    try {
      await Effect.runPromise(runtime.ready());
      const actor = runtime.ensureActor(probeRef);
      actor.subscribe(() => {
        throw new Error("subscribe listener bug");
      });
      actor.onEmit({
        Told: () => {
          throw new Error("emit listener bug");
        },
      });
      actor.send(Probe.E.Ping());
      await Effect.runPromise(Effect.sleep("20 millis"));
    } finally {
      stopObserve?.();
      if (hadReportError === undefined) Reflect.deleteProperty(globalThis, "reportError");
      else Object.defineProperty(globalThis, "reportError", hadReportError);
      await Effect.runPromise(runtime.dispose());
    }

    expect(globalCalls).toBe(0);
    expect(observed).toHaveLength(2);
    const messages = observed.map((c) => Cause.pretty(c));
    expect(messages[0]).toContain("subscribe listener bug");
    expect(messages[1]).toContain("emit listener bug");
  });
});
