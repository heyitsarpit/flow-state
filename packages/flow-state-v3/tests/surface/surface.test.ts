import { Effect, Exit, Option, Predicate, Schema } from "effect";
import * as Internals from "../../src/host/internals.ts";
import * as Root from "../../src/index.ts";
import * as Testing from "../../src/host/testing/index.ts";
import { defineConfig } from "../../src/host/testing/index.ts";
import {
  app,
  definition,
  Flow,
  FlowError,
  machine,
  runtimeSetup,
  transaction,
} from "../../src/index.ts";
import { describe, expect, it } from "vite-plus/test";
import {
  apps,
  booted,
  hostile,
  misuseOf,
  type Reached,
  rootsOf,
  sharedRoots,
  surfaceOf,
  usual,
} from "./surface.ts";
import { loose } from "../../src/test/loose.ts";
import { refusal } from "../refusals.ts";

// A Runtime's own calls run last, its dispose last of all, so every other call meets a live one.
const rank = (reached: Reached) => {
  if (reached.path.endsWith(".dispose")) return 2;

  return reached.path.includes(".runtime.") || reached.path.includes(".actor.") ? 1 : 0;
};

// Every call of the hostile table on one function: each hostile value at each argument position it
// declares (and one past them), the other positions taking each usual value.
const misusesOf = (reached: Reached) =>
  Effect.gen(function* () {
    const found: Array<string> = [];
    const positions = Math.max(reached.registered.arity, 1) + 1;

    for (let at = 0; at < positions; at += 1)
      for (const [bad, make] of hostile)
        for (const [base, other] of usual) {
          const args = Array.from({ length: positions }, (_, i) => (i === at ? make() : other()));
          const misuse = yield* misuseOf(reached, args);

          if (Option.isSome(misuse))
            found.push(`${reached.path}: ${bad} at ${at}, others ${base}: ${misuse.value}`);
        }

    return found;
  });

describe("the public surface (Diagnostics R1, R3; boundaries)", () => {
  for (const app of apps)
    it(`Diagnostics R1: every function ${app.name} hands out is a registered entry or builder`, async () => {
      const live = await Effect.runPromise(booted(app));
      const surface = surfaceOf([...sharedRoots, ...rootsOf(app, live)]);

      expect(surface.stray).toEqual([]);
      expect(surface.entries.length).toBeGreaterThan(0);
      await Effect.runPromiseExit(live.runtime.dispose());
    });

  it("Diagnostics R1, R5: runtimeSetup refuses a setup its Schema refuses, naming each field", () => {
    const [probe] = apps.slice(-1);

    const fields = (config: unknown) =>
      refusal(() => runtimeSetup(loose(config))).map(([, path]) => path);

    expect(fields(null)).toEqual([""]);
    expect(fields({ app: probe?.app, scope: 7, persistence: { captureMs: Number.NaN } })).toEqual([
      "scope",
      "persistence.captureMs",
    ]);
    expect(fields({ app: probe?.app, extra: true })).toEqual(["extra"]);
    expect(fields({ app: { id: "x", machines: {} }, services: "none" })).toEqual(["services"]);
    expect(Predicate.isFunction(runtimeSetup(loose({ app: probe?.app })).construct)).toBe(true);
  });

  it("Diagnostics R1, R5: runtimeSetup refuses a negative captureMs, naming the field", () => {
    const [probe] = apps.slice(-1);

    expect(
      refusal(() =>
        runtimeSetup(loose({ app: probe?.app, scope: "s", persistence: { captureMs: -5 } })),
      ).map(([, path]) => path),
    ).toEqual(["persistence.captureMs"]);
  });

  it("WriteAhead R1: an untyped setup with persistence and no scope is refused before construction, naming scope", () => {
    const [probe] = apps.slice(-1);

    expect(refusal(() => runtimeSetup(loose({ app: probe?.app, persistence: {} })))).toEqual([
      ["InvalidConfiguration", "scope"],
    ]);
  });

  it("WriteAhead R1 (Story of the wrong ending): a setup with persistence and an empty scope is refused before construction, never run unsaved or in a shared partition", () => {
    const [probe] = apps.slice(-1);

    expect(
      refusal(() => runtimeSetup(loose({ app: probe?.app, scope: "", persistence: {} }))),
    ).toEqual([["InvalidConfiguration", "scope"]]);
  });

  it("Actors R1: an untyped setup with a scope and no persistence is refused before construction, naming persistence", () => {
    const [probe] = apps.slice(-1);

    expect(refusal(() => runtimeSetup(loose({ app: probe?.app, scope: "s" })))).toEqual([
      ["InvalidConfiguration", "persistence"],
    ]);
  });

  it("Actors R1, WriteAhead R1: scope or persistence alone is refused as the missing partner, not as a wrong kind", () => {
    const [probe] = apps.slice(-1);

    const told = (config: unknown) =>
      refusal(
        () => runtimeSetup(loose(config)),
        (d) => [String(d.details.reason), d.summary, d.help],
      );

    expect(told({ app: probe?.app, scope: "s" })).toEqual([
      [
        "MissingField",
        "persistence is missing",
        "Give scope and persistence together, or neither.",
      ],
    ]);
    expect(told({ app: probe?.app, persistence: {} })).toEqual([
      ["MissingField", "scope is missing", "Give scope and persistence together, or neither."],
    ]);
  });

  it("Diagnostics R1, R3: every hostile value at every position of a shared entry gives a FlowError or a return, within a second", async () => {
    const { entries, builders } = surfaceOf(sharedRoots);

    const found = await Effect.runPromise(
      Effect.forEach([...entries, ...builders], misusesOf, { concurrency: 1 }),
    );

    expect(found.flat()).toEqual([]);
  });

  for (const app of apps)
    it(`Diagnostics R1, R3: every hostile value at every position of every entry ${app.name} hands out gives a FlowError or a return, within a second`, async () => {
      const shared = surfaceOf(sharedRoots);
      const known = new Set([...shared.entries, ...shared.builders].map((r) => r.call));
      const live = await Effect.runPromise(booted(app));
      const detachReports = Internals.onReport(live.runtime, () => undefined);
      const surface = surfaceOf(rootsOf(app, live));

      const reached = [...surface.entries, ...surface.builders]
        .filter((r) => !known.has(r.call))
        .toSorted((a, b) => rank(a) - rank(b));

      const found = await Effect.runPromise(Effect.forEach(reached, misusesOf, { concurrency: 1 }));
      await Effect.runPromiseExit(live.runtime.dispose());
      detachReports();

      expect(found.flat()).toEqual([]);
    });
});

const keep = transaction({
  id: "Surface/keep",
  input: { id: Schema.String },
  key: ["id"],
  concurrency: "reject",
  services: [],
  commit: () => Effect.succeed({}),
});

const Keeper = definition({
  id: "Surface/Keeper",
  states: ["A"],
  events: {},
  internalEvents: { Kept: {}, Unsure: Flow.uncertain({}) },
  operations: ({ E }) => ({
    keep: keep.outcomes({ success: E.Kept, failure: {}, unknown: E.Unsure }),
  }),
});

// How a call ended: it returned, it threw a FlowError, or it threw anything else.
const endingOf = (call: () => unknown) => {
  try {
    call();

    return "returned";
  } catch (error) {
    return error instanceof FlowError ? "FlowError" : "raw";
  }
};

const hostileValue = (name: string) => hostile.find(([named]) => named === name)?.[1]();

// How a call of a member of a value Flow handed out ended, read as an untyped caller reads it, or
// "gone" once the member is off the face.
const memberEnding = (value: unknown, name: string, argument: unknown) => {
  const member: (argument: unknown) => unknown = Predicate.hasProperty(value, name)
    ? loose(value[name])
    : loose(undefined);

  return Predicate.isFunction(member) ? endingOf(() => member(argument)) : "gone";
};

describe("functions handed out inside inert data and the testing route (Diagnostics R1)", () => {
  it("Diagnostics R1: a bound contract's textOfKey is off its face, or given null refuses with a FlowError", () => {
    expect(["gone", "FlowError"]).toContain(
      memberEnding(
        keep.outcomes({ success: Keeper.E.Kept, failure: {}, unknown: Keeper.E.Unsure }),
        "textOfKey",
        null,
      ),
    );
  });

  it("Diagnostics R1: an O.x.commit token's make is off its face, or given a trapped Proxy refuses with a FlowError", () => {
    const token = Keeper.O.keep.commit(() => ({ id: "x" }));

    expect(["gone", "FlowError"]).toContain(
      memberEnding(token, "make", hostileValue("a trapped Proxy")),
    );
  });

  it("Diagnostics R1: an O.x.retryable token's make, its times a throwing getter, is off its face or refuses with a FlowError", () => {
    const times = Object.defineProperty({}, "times", {
      enumerable: true,
      get: () => {
        // oxlint-disable-next-line lint-bomb/no-throw-in-core -- the hostile value: reading times throws
        throw new Error("getter times");
      },
    });

    expect(["gone", "FlowError"]).toContain(
      memberEnding(Keeper.O.keep.retryable(loose(times)), "make", "at"),
    );
  });

  it("Diagnostics R1: the testing route's defineConfig(null) refuses with a FlowError, never a return or a raw TypeError", () => {
    expect(endingOf(() => defineConfig(loose(null)))).toBe("FlowError");
  });

  it("Diagnostics R1, R3: every hostile value at every position of testing's doors gives a FlowError or a return within a second", async () => {
    const KeeperMachine = machine(Keeper, ({ S }) => ({ default: S.A }));

    const keeperSetup = runtimeSetup({
      app: app({ id: "Surface/KeeperApp", machines: { keeper: KeeperMachine } }),
    });

    const keeperServer = Testing.Fake.server("SurfaceServer", {
      truth: Schema.Number,
      initial: 0,
      endpoints: {
        ping: Testing.Fake.call({
          request: { id: Schema.String },
          success: Schema.String,
          failure: Schema.Never,
          handle: (n: number) => ({ truth: n, exit: Exit.succeed("pong") }),
        }),
      },
      controls: {
        set: Testing.Fake.control({ n: Schema.Number }, (_: number, { n }) => n),
      },
      lost: () => new Testing.Fake.Lost(),
    });

    const storyApp = Testing.Story.app(keeperSetup, { id: "surface", fixtures: [], runRules: [] });
    const storyMachine = Testing.Story.machine(KeeperMachine, { id: "surface", runRules: [] });

    const testingSurface = surfaceOf([
      ["testing", Testing],
      ["testing.Story.app", storyApp],
      ["testing.Story.machine", storyMachine],
      ["testing.Fake.server", keeperServer],
    ]);

    expect(testingSurface.stray).toEqual([]);
    expect(testingSurface.entries.some((e) => e.path.endsWith(".GuardOutcome.$match"))).toBe(false);

    const rootSurface = surfaceOf([["root", Root]]);

    expect(rootSurface.entries.some((e) => e.path === "root.GuardOutcome.$match")).toBe(true);
    expect(rootSurface.entries.some((e) => e.path === "root.ReadRow.$match")).toBe(true);
    expect(rootSurface.stray).toEqual([]);

    const taggedOutcomeEntries = rootSurface.entries.filter(
      (e) => e.path.startsWith("root.GuardOutcome.") || e.path.startsWith("root.ReadRow."),
    );

    const reached = [
      ...testingSurface.entries,
      ...testingSurface.builders,
      ...taggedOutcomeEntries,
    ];

    const found = await Effect.runPromise(Effect.forEach(reached, misusesOf, { concurrency: 1 }));

    expect(found.flat()).toEqual([]);
  });
});
