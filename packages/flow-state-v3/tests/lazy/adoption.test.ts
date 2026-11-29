import assert from "node:assert/strict";
import { Effect, Layer, Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { inspect, type RuntimeCut } from "../../src/host/inspect.ts";
import { CATALOG } from "../../src/host/internals.ts";
import { actorRef, app, FlowError, runtimeSetup } from "../../src/index.ts";
import { loose } from "../../src/test/loose.ts";
import {
  BannerMachine,
  EditorMachine,
  ExportMachine,
  InvoicesMachine,
  NotesMachine,
  Notes,
  Plan,
  PlanCopy,
  PlanMachine,
} from "./machines.ts";
import { entriesOf } from "./entries.ts";

// Lazy entries on a Runtime (Host R20, S20, the Lazy entry table, I35 to I39; LazyFeatures O1, O2).
// Each app is built inside its test, so a refused app fails only that test. The entries' state is
// read from the runtime cut's `lazyEntries` (Host R21).

// Loaders that record each call: the Runtime must never make one (Host R20, I37).
const loaders = () => {
  const loads: Array<string> = [];

  const counted =
    <M>(name: string, load: () => Promise<M>) =>
    () => {
      loads.push(name);

      return load();
    };

  return { loads, counted };
};

const plan = actorRef(PlanMachine, "main");
const planCopy = actorRef(PlanCopy, "main");

const lazyApp = (counted = loaders().counted) =>
  app({
    id: "lazy",
    machines: {
      plan: {
        id: "Lazy/Plan",
        load: counted("plan", () => import("./machines.ts").then((m) => m.PlanMachine)),
      },
      invoices: {
        id: "Lazy/Invoices",
        load: counted("invoices", () => import("./machines.ts").then((m) => m.InvoicesMachine)),
        context: { tier: plan },
      },
      notes: {
        id: "Lazy/Notes",
        load: counted("notes", () => import("./machines.ts").then((m) => m.NotesMachine)),
      },
      editor: EditorMachine,
      export: {
        id: "Lazy/Export",
        load: counted("export", () => import("./machines.ts").then((m) => m.ExportMachine)),
        context: { tier: plan },
      },
    },
  });

const ready = (counted = loaders().counted) => {
  const runtime = runtimeSetup({ app: lazyApp(counted) }).construct();
  Effect.runSync(runtime.ready());

  return runtime;
};

const actorsOf = (cut: RuntimeCut) => cut.actors.map((a) => String(a.actor));

const thrown = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof FlowError);

    return { code: error.code, reasons: error.diagnostics.map((d) => d.details["reason"]) };
  }

  return assert.fail("the call was not refused");
};

const tierOf = (handle: {
  readonly getSnapshot: () => Option.Option<{ readonly memory: { readonly tier: string } }>;
}) => Option.map(handle.getSnapshot(), (s) => s.memory.tier);

describe("ready adopts nothing it does not hold (Host R20, I37; LazyFeatures O1, O3)", () => {
  it("Host R20, I37: ready calls no load, and every lazy entry nothing eager holds reads Inactive", () => {
    const { loads, counted } = loaders();
    const runtime = ready(counted);

    expect(loads).toEqual([]);
    expect(entriesOf(inspect(runtime))).toEqual({
      "Lazy/Plan": "Inactive",
      "Lazy/Invoices": "Inactive",
      "Lazy/Notes": "Inactive",
      "Lazy/Export": "Inactive",
    });
  });

  it("Host R20, I37: reading the runtime cut, again and again, adopts nothing", () => {
    const runtime = ready();
    inspect(runtime);
    inspect(runtime);

    expect(entriesOf(inspect(runtime))["Lazy/Plan"]).toBe("Inactive");
    expect(actorsOf(inspect(runtime))).toEqual([]);
  });

  it("Host R20: an ensure refused before ready (RuntimeNotReady) adopts nothing", () => {
    const runtime = runtimeSetup({ app: lazyApp() }).construct();

    expect(thrown(() => runtime.ensureActor(plan)).code).toBe("RuntimeNotReady");

    Effect.runSync(runtime.ready());

    expect(entriesOf(inspect(runtime))["Lazy/Plan"]).toBe("Inactive");
  });
});

describe("a holding call adopts its closure whole (Host R20, I35, I39; LazyFeatures O2)", () => {
  it("Host R20, I35: ensuring an invoice list adopts it and the lazy plan its wiring reaches, with no load", () => {
    const { loads, counted } = loaders();
    const runtime = ready(counted);
    const invoices = runtime.ensureActor(actorRef(InvoicesMachine, "main"));

    expect(invoices).toBeDefined();
    expect(loads).toEqual([]);
    expect(entriesOf(inspect(runtime))).toMatchObject({
      "Lazy/Plan": "Adopted",
      "Lazy/Invoices": "Adopted",
      "Lazy/Notes": "Inactive",
    });
  });

  it("Host R20: an ensure of a lazy machine runs as an eager one's once adopted: the actor takes its events", () => {
    const runtime = ready();
    const handle = runtime.ensureActor(plan);
    handle.send(Plan.E.Set({ tier: "team" }));

    expect(tierOf(handle)).toEqual(Option.some("team"));
    expect(entriesOf(inspect(runtime))["Lazy/Plan"]).toBe("Adopted");
  });

  it("Host R20, I35: a closure whose check fails is refused whole: the export and the plan it reaches stay Inactive, no actor exists, and the next call fails the same way", () => {
    const runtime = ready();
    runtime.ensureActor(actorRef(EditorMachine, "main"));
    const exportRef = actorRef(ExportMachine, "main");

    const first = thrown(() => runtime.ensureActor(exportRef));
    const again = thrown(() => runtime.ensureActor(exportRef));

    expect(first).toEqual({ code: "InvalidConfiguration", reasons: ["DuplicateContractId"] });
    expect(again).toEqual(first);
    expect(entriesOf(inspect(runtime))).toMatchObject({
      "Lazy/Export": "Inactive",
      "Lazy/Plan": "Inactive",
    });
    expect(actorsOf(inspect(runtime)).filter((a) => !a.startsWith("Lazy/Editor"))).toEqual([]);
  });

  it("Host R20: createActor(machine) of a lazy machine adopts its entry as an ensure does", () => {
    const runtime = ready();
    const notes = runtime.createActor(NotesMachine, { input: {} });
    notes.send(Notes.E.Write({ text: "hi" }));

    expect(Option.map(notes.getSnapshot(), (s) => s.memory.text)).toEqual(Option.some("hi"));
    expect(entriesOf(inspect(runtime))["Lazy/Notes"]).toBe("Adopted");
  });

  it("Host R20: disposing every actor of an adopted entry leaves it Adopted", () => {
    const runtime = ready();
    runtime.ensureActor(plan);
    runtime.disposeActor(plan);

    expect(entriesOf(inspect(runtime))["Lazy/Plan"]).toBe("Adopted");
  });
});

describe("one machine object per id (Host R20, I36; LazyFeatures O2)", () => {
  it("Host R20, I36: a second machine object for an adopted id is refused EntryMismatch, and the first stays bound and working", () => {
    const runtime = ready();
    const handle = runtime.ensureActor(plan);

    expect(thrown(() => runtime.ensureActor(planCopy)).code).toBe("EntryMismatch");

    handle.send(Plan.E.Set({ tier: "team" }));

    expect(tierOf(handle)).toEqual(Option.some("team"));
  });

  it("Host R20, I36: the first object to arrive binds the id, so the module's own machine is then the mismatch", () => {
    const runtime = ready();
    runtime.ensureActor(planCopy);

    expect(thrown(() => runtime.ensureActor(plan)).code).toBe("EntryMismatch");
  });

  it("Host R20: holding the adopted object again is no step: the same handle's actor, no error", () => {
    const runtime = ready();
    const first = runtime.ensureActor(plan);
    first.send(Plan.E.Set({ tier: "team" }));
    const second = runtime.ensureActor(plan);

    expect(tierOf(second)).toEqual(Option.some("team"));
  });

  it("Host R20: a holding call made from a listener while the driver runs gets its own refusal", () => {
    const runtime = ready();
    const handle = runtime.ensureActor(plan);
    const refusals: Array<string> = [];
    handle.subscribe(() => {
      try {
        runtime.ensureActor(planCopy);
      } catch (error) {
        if (error instanceof FlowError) refusals.push(error.code);
      }
    });

    handle.send(Plan.E.Set({ tier: "team" }));

    expect(refusals).toEqual(["EntryMismatch"]);
  });
});

describe("eager wiring that holds a lazy machine (Host R20; LazyFeatures O2)", () => {
  it("Host R20: an eager banner wired to the lazy plan adopts the plan in the Boot step, before any ensure, with no load", () => {
    const { loads, counted } = loaders();

    const runtime = runtimeSetup({
      app: app({
        id: "banner",
        machines: {
          banner: { machine: BannerMachine, context: { tier: plan } },
          plan: {
            id: "Lazy/Plan",
            load: counted("plan", () => import("./machines.ts").then((m) => m.PlanMachine)),
          },
        },
      }),
    }).construct();

    Effect.runSync(runtime.ready());

    expect(loads).toEqual([]);
    expect(entriesOf(inspect(runtime))["Lazy/Plan"]).toBe("Adopted");
    expect(Option.isSome(runtime.ensureActor(actorRef(BannerMachine, "top")).getSnapshot())).toBe(
      true,
    );
  });
});

describe("adoption order (Host R20, I38; LazyFeatures O2, V3)", () => {
  it("Host I38: adopting the plan and the notes in either order publishes the same snapshots", () => {
    const one = ready();
    one.ensureActor(plan).send(Plan.E.Set({ tier: "team" }));
    one.ensureActor(actorRef(NotesMachine, "n")).send(Notes.E.Write({ text: "hi" }));

    const two = ready();
    const notes = two.ensureActor(actorRef(NotesMachine, "n"));
    two.ensureActor(plan).send(Plan.E.Set({ tier: "team" }));
    notes.send(Notes.E.Write({ text: "hi" }));

    const snapshots = (cut: RuntimeCut) =>
      cut.actors
        .map((a) => [String(a.actor), a.snapshot.memory] as const)
        .toSorted(([a], [b]) => a.localeCompare(b));

    expect(snapshots(inspect(two))).toEqual(snapshots(inspect(one)));
    expect(entriesOf(inspect(two))).toEqual(entriesOf(inspect(one)));
  });
});

describe("construction (Host R20; LazyFeatures O1)", () => {
  const reasonsOf = (construct: () => unknown) =>
    thrown(() => {
      construct();
    }).reasons;

  it("Host R20; Types R11: a lazy entry whose id is an eager entry's, or another lazy entry's, refuses the app's Runtime start DuplicateMachineId, with no load", () => {
    const { loads, counted } = loaders();

    const lazyPlan = {
      id: "Lazy/Plan",
      load: counted("plan", () => import("./machines.ts").then((m) => m.PlanMachine)),
    };

    // app() returns a value with its own findings; a Runtime start raises them.
    const started = (config: unknown) => () => {
      const made = app(loose(config));

      // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- a test boots its Runtime once, at its edge
      Effect.runSync(runtimeSetup({ app: made, services: Layer.empty }).construct().ready());
    };

    expect(
      reasonsOf(started({ id: "a", machines: { plan: PlanMachine, lazy: lazyPlan } })),
    ).toEqual(["DuplicateMachineId"]);
    expect(
      reasonsOf(started({ id: "b", machines: { one: lazyPlan, two: { ...lazyPlan } } })),
    ).toEqual(["DuplicateMachineId"]);
    expect(loads).toEqual([]);
  });

  it("Host R20; LazyFeatures O1: a lazy entry takes no services field or Layer of its own", () => {
    expect(
      reasonsOf(() =>
        app(
          loose({
            id: "c",
            machines: {
              plan: {
                id: "Lazy/Plan",
                load: () => import("./machines.ts").then((m) => m.PlanMachine),
                services: [],
              },
            },
          }),
        ),
      ),
    ).toEqual(["UnknownField"]);
  });

  it("LazyFeatures O1: a lazy entry is accepted beside eager ones, with no load at construction", () => {
    const { loads, counted } = loaders();
    const built = lazyApp(counted);

    expect(Object.keys(built.machines)).toEqual(["plan", "invoices", "notes", "editor", "export"]);
    expect(loads).toEqual([]);
  });
});

describe("the lazy codes (Diagnostics O1; LazyFeatures O2, O4, O5)", () => {
  const classes = Object.fromEntries(
    Object.entries(CATALOG).map(([code, row]) => [code, row.class]),
  );

  it("Diagnostics: EntryMismatch is a catalog code classed Defect, and EntryLoadFailed one classed Failure", () => {
    expect(classes["EntryMismatch"]).toBe("Defect");
    expect(classes["EntryLoadFailed"]).toBe("Failure");
  });
});
