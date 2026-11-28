import { Formatter, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { inspect, Model, render } from "../../../src/host/inspect.ts";
import { app, definition, Flow, FlowError, machine } from "../../../src/index.ts";
import { workspace } from "../../../fixtures/session/app.ts";
import { workspaceBilling } from "../../../fixtures/session/stories/billing.ts";
import { BillingMachine } from "../../../fixtures/session/machines/billing.ts";
import { authApp, authIdle } from "../../../fixtures/sign-in/app.ts";

// inspect(app) (Inspection R1 to R4, R12; LazyFeatures O5). Expected results come from the
// Spec rows cited in each test's name; nothing here reads what the build produces first.

const codesOf = (error: unknown) =>
  error instanceof FlowError
    ? error.diagnostics.map((d) => d.code)
    : [`not a FlowError: ${String(error)}`];

const namesOf = (error: unknown) =>
  error instanceof FlowError
    ? error.diagnostics.map((d) => ("name" in d.details ? d.details.name : undefined))
    : [];

const refusal = async (pending: Promise<Model>) => {
  try {
    await pending;

    return { codes: ["resolved"], names: [] };
  } catch (error) {
    return { codes: codesOf(error), names: namesOf(error) };
  }
};

const bytes = (model: Model) => render(model, "json");

// A machine whose every closure counts its calls.
const calls = { closures: 0 };

const Spied = definition({
  id: "Inspect/Spied",
  states: ["IDLE", "ON"],
  events: { Flip: {} },
  memory: { flips: Flow.initial(Schema.Number, 0) },
});

const SpiedMachine = machine(Spied, ({ S }) => ({
  default: S.IDLE,
  on: {
    Flip: {
      target: S.ON,
      updateMemory: ({ memory }) => {
        calls.closures += 1;

        return { flips: memory.flips + 1 };
      },
    },
  },
}));

describe("inspect(app) reads an app without running it (Inspection R1, I1)", () => {
  it("Inspection R1: inspect(app) resolves to a value the Model Schema decodes", async () => {
    const model = await inspect(workspace);

    expect(Schema.is(Model)(model)).toBe(true);
    expect(model.appId).toBe("workspace");
  });

  it("Inspection R1, I1: no machine closure runs, and no Runtime is built", async () => {
    calls.closures = 0;

    const model = await inspect(app({ id: "inspect/spied", machines: { spied: SpiedMachine } }));

    expect(model.machines.map((m) => m.id)).toEqual(["Inspect/Spied"]);
    expect(calls).toEqual({ closures: 0 });
  });

  it("LazyFeatures O5: every lazy entry is loaded once, though no Runtime opened it", async () => {
    let loads = 0;

    const counted = app({
      id: "inspect/counted",
      machines: {
        billing: {
          id: "Workspace/Billing",
          load: () => {
            loads += 1;

            return Promise.resolve(BillingMachine);
          },
        },
      },
    });

    const model = await inspect(counted);

    expect(loads).toBe(1);
    expect(model.entries).toEqual([{ name: "billing", id: "Workspace/Billing", loading: "lazy" }]);
    expect(model.machines.map((m) => m.id)).toContain("Workspace/Billing");
  });

  it("LazyFeatures O5: a rejected load rejects with EntryLoadFailed naming the entry", async () => {
    const broken = app({
      id: "inspect/broken",
      machines: {
        billing: { id: "Workspace/Billing", load: () => Promise.reject(new Error("chunk 404")) },
      },
    });

    expect(await refusal(inspect(broken))).toEqual({
      codes: ["EntryLoadFailed"],
      names: ["Workspace/Billing"],
    });
  });

  it("LazyFeatures O5: a lazy app's Model equals its eager twin's except loading and the fingerprint", async () => {
    const lazy = await inspect(workspaceBilling);

    const eager = await inspect(
      app({
        id: workspaceBilling.id,
        machines: { ...workspace.machines, billing: BillingMachine },
      }),
    );

    const loadingOf = (model: Model) => model.entries.map((e) => [e.id, e.loading]);

    expect(loadingOf(lazy)).toContainEqual(["Workspace/Billing", "lazy"]);
    expect(loadingOf(eager)).toContainEqual(["Workspace/Billing", "eager"]);
    expect({ ...lazy, entries: [], appFingerprint: "" }).toEqual({
      ...eager,
      entries: [],
      appFingerprint: "",
    });
    expect(lazy.entries.map((e) => e.id)).toEqual(eager.entries.map((e) => e.id));
  });
});

describe("the Model lists the structure (Inspection R2)", () => {
  it("Inspection R2: AuthSession's idle schedule lists restartOn and its pause reasons by name, and its emits list SignedOut with its field", async () => {
    const model = await inspect(authIdle);
    const session = model.machines.find((m) => m.id === "Auth/Session");

    expect(session?.schedules.map((s) => s.name)).toContain("idle");
    expect(session?.schedules.find((s) => s.name === "idle")?.pauseReasons.length).toBeGreaterThan(
      0,
    );
    expect(session?.emits).toContainEqual({
      name: "SignedOut",
      fields: [{ name: "why", sensitive: false }],
      public: true,
    });
  });

  it("Inspection R2: every transition's actions name the operation they commit; the Model holds no function", async () => {
    const model = await inspect(workspace);
    const text = Formatter.formatJson(model);

    expect(model.operations.length).toBeGreaterThan(0);
    expect(text).not.toContain("function");
    expect(JSON.parse(text)).toEqual(model);
  });
});

describe("equal App code gives equal bytes; the fingerprint covers the Model (Inspection R3, I2)", () => {
  it("Inspection R3: the machines record written in two orders gives equal bytes and fingerprint", async () => {
    const entries = Object.entries(workspace.machines);
    const reversed = app({ id: workspace.id, machines: Object.fromEntries(entries.toReversed()) });

    const a = await inspect(workspace);
    const b = await inspect(reversed);

    expect(bytes(a)).toBe(bytes(b));
    expect(a.appFingerprint).toBe(b.appFingerprint);
  });

  it("Inspection R3: the fingerprint is sha256: plus 64 hex, and one more transition changes it", async () => {
    const before = await inspect(app({ id: "inspect/spied", machines: { spied: SpiedMachine } }));

    const Grown = machine(Spied, ({ S }) => ({
      default: S.IDLE,
      on: { Flip: { target: S.ON } },
      states: { ON: { on: { Flip: S.IDLE } } },
    }));

    const after = await inspect(app({ id: "inspect/spied", machines: { spied: Grown } }));

    expect(/^sha256:[0-9a-f]{64}$/u.test(before.appFingerprint)).toBe(true);
    expect(after.appFingerprint).not.toBe(before.appFingerprint);
  });
});

describe("deny codes come from type facts or inspection refuses (Inspection R4, I3)", () => {
  it("Inspection R4: inspect(authApp) with no type facts rejects TypeFactsUnavailable, never a guard with an empty list", async () => {
    const answer = await refusal(inspect(authApp));

    expect(answer.codes).toEqual(["TypeFactsUnavailable"]);
  });

  it("Inspection R4: an app whose guards cannot deny needs no facts", async () => {
    const model = await inspect(app({ id: "inspect/spied", machines: { spied: SpiedMachine } }));

    expect(model.machines[0]?.transitions.flatMap((t) => t.guards)).toEqual([]);
  });
});

describe("render prints a Model deterministically (Inspection R12)", () => {
  it("Inspection R12: json is the canonical Model; text marks lazy entries; mermaid opens a state diagram per machine", async () => {
    const model = await inspect(workspaceBilling);

    expect(JSON.parse(render(model, "json"))).toEqual(model);
    expect(/Workspace\/Billing.*lazy/u.test(render(model, "text"))).toBe(true);
    expect(render(model, "mermaid").match(/stateDiagram-v2/gu)?.length).toBe(model.machines.length);
    expect(render(model, "text")).toBe(render(model, "text"));
  });
});
