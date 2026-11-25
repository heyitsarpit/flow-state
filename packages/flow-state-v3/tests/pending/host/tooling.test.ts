import { readdirSync, readFileSync } from "node:fs";
import { Cause, Exit, Option, Predicate, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { manifests } from "../../../fixtures/index.ts";
import { Images } from "../../../fixtures/draft/server/images.ts";
import { saveCleanupDies } from "../../../fixtures/sign-in/stories/structure.ts";
import * as Public from "../../../src/index.ts";
import type { Samples } from "../../../src/host/testing/index.ts";

import { fixtureStories, skipBound } from "../../rules/sweep.ts";

type Definition = { readonly id: string; readonly Event: unknown };

// The part of a Story's subject these rows read: its app's machines' definitions, a lazy or
// wired entry holding its machine beside its context.
type Subject = {
  readonly config: {
    readonly app: {
      readonly machines: Readonly<
        Record<
          string,
          {
            readonly definition?: Definition;
            readonly machine?: { readonly definition: Definition };
          }
        >
      >;
    };
  };
};

// The test tooling routed to the host tests' port: each row names the rule it holds the tooling
// to. Red until each item lands.

const PACKAGE = new URL("../../../", import.meta.url);

const text = (file: string) => readFileSync(new URL(file, PACKAGE), "utf8");

const fixtureText = readdirSync(new URL("fixtures", PACKAGE), {
  recursive: true,
  withFileTypes: true,
})
  .filter((e) => e.isFile() && e.name.endsWith(".ts") && !e.parentPath.includes("/pending"))
  .map((e) => readFileSync(`${e.parentPath}/${e.name}`, "utf8"))
  .join("\n");

describe("a fake server answers a repeated idempotency key once (Testing O3, Operations R1)", () => {
  // Every endpoint whose request carries the write's key names it as its idempotency key, so a
  // duplicated or resent request runs the handler once and hears the first answer, a failure
  // included. Not git's cancel: its key names the sync it cancels, not its own write.
  const NOT_OWN_KEY = new Set(["Git.cancel"]);

  const servers = [
    ...new Map(
      manifests
        .flatMap((m) => [...m.samples, ...m.stressSamples])
        .flatMap((s) => s.servers)
        .map(({ server }) => [server.name, server] as const),
    ).values(),
  ];

  for (const server of servers)
    it(`Testing O3: every ${server.name} endpoint whose request carries a key declares it as its idempotency key`, () => {
      const undeclared = Object.entries(server.endpoints).flatMap(([name, endpoint]) =>
        "key" in endpoint.request &&
        endpoint.idempotencyKey !== "key" &&
        !NOT_OWN_KEY.has(`${server.name}.${name}`)
          ? [name]
          : [],
      );

      expect(undeclared).toEqual([]);
    });

  // A write declared idempotent by its business key (Operations R1) is answered once per key by its
  // fake: draft's putImage is idempotent by its image, and its fake appends on a repeat today.
  it("Testing O3, Operations R1: the images fake answers putImage once per image, its business key", () => {
    expect(Images["~server"].endpoints.put.idempotencyKey).toBe("image");
  });
});

describe("one lost answer, built once (Stories R9)", () => {
  it("Stories R9: the sweep and the generator lose an answer with the fake's own constructor, never a hand-built wire word", () => {
    const handBuilt = ["src/host/testing/sweep.ts", "src/host/testing/generate.ts"].filter((f) =>
      /["']lose["']|wire\(at, "drop", "response"\)/u.test(text(f)),
    );

    expect(handBuilt).toEqual([]);
  });

  it("Stories R8: tests/turn/ending-turn-commands.test.ts drives its fake server by Story and Fake words, with no module-level flag", () => {
    expect(text("tests/turn/ending-turn-commands.test.ts")).not.toMatch(/^const server = \{/mu);
  });
});

describe("the reload sweep judges what it skips (Stories R13, R18)", () => {
  // A Story with a storage hold and its later release: a reload may skip inside that window, and a
  // reload before any word (position 0) must run.
  const held = fixtureStories.find((story) => {
    const at = (word: string) =>
      story.steps.findIndex(
        (s) => s._tag === "world" && s.words.some((w) => w._tag === "storage" && w.word === word),
      );

    return at("hold") > 0 && at("release") > at("hold");
  });

  it("Stories R13: skipBound gives the positions a reload may skip at: inside a storage hold's window, never before the first word", async () => {
    expect(held).toBeDefined();
    const batches = held === undefined ? [] : (await held.run()).end.records.batches;
    const bound: unknown = held === undefined ? 0 : skipBound(held, batches, true);
    const hold =
      held?.steps.findIndex(
        (s) => s._tag === "world" && s.words.some((w) => w._tag === "storage" && w.word === "hold"),
      ) ?? 0;

    expect(bound instanceof Set && bound.has(hold + 1) && !bound.has(0)).toBe(true);
  });

  it("Stories R13: a reload variant stopped by a skippable script fault is judged on the run it recorded before the fault", async () => {
    expect(held).toBeDefined();
    const module: Record<string, unknown> = await import("../../rules/sweep.ts");
    const judge = module["judgedSkip"];
    // A run that breaks Turn I9 before the skip: a snapshot published before any turn began.
    const real = await saveCleanupDies.run();
    const broken = {
      ...real,
      evidence: real.evidence.filter((e) => e._tag === "Published").slice(0, 1),
    };
    const judged: unknown =
      typeof judge === "function" && held !== undefined ? judge(held, 1, broken) : { failed: [] };
    const failed = (judged as { readonly failed: ReadonlyArray<string> }).failed;

    expect(failed.some((f) => f.includes("Turn I9"))).toBe(true);
  });
});

describe("a Story keeps its Runtime disposal's Exit (Stories R5)", () => {
  // `run.disposals`, one Exit per disposeRuntime step in order, on the run, not on its end cut (a
  // checkpoint is a Cut too): a second disposal keeps its own Exit beside the first.
  it("Stories R5, Actors R23: a disposeRuntime whose cleanup dies past the bound keeps its failed Exit, the CleanupFailed dispose() answered", async () => {
    const run = await saveCleanupDies.run();
    const disposals: unknown = (run as unknown as Record<string, unknown>)["disposals"];
    const first = Array.isArray(disposals) ? disposals[0] : undefined;

    expect(Exit.isExit(first) && Exit.isFailure(first)).toBe(true);
    expect(Exit.isExit(first) && Exit.isFailure(first) ? Cause.pretty(first.cause) : "").toContain(
      "CleanupFailed",
    );
  });
});

describe("fixtures first (the user's coverage rule): each built public feature appears in a fixture", () => {
  it("Fixtures: every value the package's entry exports, and every member of Flow, is used by some fixture's code", () => {
    const names = [
      ...Object.keys(Public),
      ...Object.keys(Public.Flow).map((member) => `Flow.${member}`),
    ];
    const unused = names.filter(
      (name) => !new RegExp(`\\b${name.replace(".", "\\.")}\\b`, "u").test(fixtureText),
    );

    expect(unused).toEqual([]);
  });

  // Every samples set's sends carry, for each field a sample fills, an edge value its own event
  // Schema accepts there: an empty text, zero, an empty list or an explicit undefined. The oracle is
  // the definition's event Schema (a candidate is an edge only when the event with it decodes).
  const EDGES: ReadonlyArray<unknown> = ["", 0, [], undefined, null, Option.none()];

  // Whether a sample's value is that edge: an empty list matches any empty list.
  const isEdge = (value: unknown, edge: unknown) =>
    Array.isArray(edge)
      ? Array.isArray(value) && value.length === 0
      : Option.isOption(edge)
        ? Option.isOption(value) && Option.isNone(value)
        : Object.is(value, edge) && Predicate.isUndefined(value) === Predicate.isUndefined(edge);

  // The definition each sampled actor runs, by machine id, from the samples' own app.
  const definitionsOf = (samples: Samples) => {
    const subject = (samples.story as unknown as Record<string, Subject>)["~flow-state/Subject"];

    return new Map(
      Object.values(subject?.config.app.machines ?? {}).flatMap((m) =>
        Option.match(Option.fromUndefinedOr(m.definition ?? m.machine?.definition), {
          onNone: () => [],
          onSome: (d) => [[d.id, d] as const],
        }),
      ),
    );
  };

  // A samples set's usual and stress steps together: the stress set carries the large edges.
  const stressOf = new Map(
    manifests.flatMap((m) => m.stressSamples).map((s) => [s.id, s] as const),
  );

  for (const samples of manifests.flatMap((m) => m.samples))
    it(`Fixtures (edge values): ${samples.id}'s step samples send each field the edge its event Schema accepts`, () => {
      const definitions = definitionsOf(samples);
      const missing = new Set<string>();
      const met = new Set<string>();
      const steps = [...samples.steps, ...(stressOf.get(samples.id)?.steps ?? [])];

      for (const step of steps) {
        if (step._tag !== "send") continue;
        const event = step.event as Record<string, unknown>;
        const decodes = Option.match(Option.fromUndefinedOr(definitions.get(step.actor.machine)), {
          onNone: () => () => false,
          onSome: (d) => Schema.is(d.Event as Schema.Top),
        });

        for (const field of Object.keys(event).filter((k) => k !== "_tag")) {
          const name = `${String(event["_tag"])}.${field}`;
          const valid = EDGES.filter((edge) => decodes({ ...event, [field]: edge }));

          if (valid.some((edge) => isEdge(event[field], edge))) met.add(name);
          else if (valid.length > 0) missing.add(name);
        }
      }

      expect([...missing].filter((name) => !met.has(name))).toEqual([]);
    });
});

describe("the generator, the sweep and the test clock keep one state each (no implicit state machine)", () => {
  it("Stories R14: generate.ts keeps no infinite sentinel for a time or a step: a timer is one tagged value", () => {
    expect(text("src/host/testing/generate.ts")).not.toMatch(/POSITIVE_INFINITY/u);
  });

  it("Stories R14: a sweep run's phase is one tagged value, not separate flags", () => {
    expect(text("src/host/testing/sweep.ts")).not.toMatch(/let (given|fired|stood|replayed) = /u);
  });

  it("Stories R5: the test clock's cancel removes a task without a scan of the queue", () => {
    expect(text("src/host/testing/clock.ts")).not.toMatch(/tasks\.(includes|indexOf|splice)\(/u);
  });
});

describe("a props patch is a step a generated run draws (Stories R3)", () => {
  // A machine Story's samples join its manifest, and each props patch is a step. The values are
  // each Props Schema's edges (fixture catalog, E codes): an empty list (E1), a long one (E3),
  // 2^53 (E6), a patch the Schema refuses (E7) and an explicit undefined.
  // The props patches a manifest's samples send to an actor of the machine.
  const propsOf = (machine: string) =>
    manifests
      .flatMap((m) => m.samples)
      .flatMap((s) => s.steps)
      .flatMap((step) =>
        step._tag === "props" && step.actor.machine === machine ? Object.values(step.patch) : [],
      );

  it("Stories R3: Search/Pager's samples send props patches with its edges: total 0, size 2^53, total -1 (refused) and an explicit undefined", () => {
    expect(propsOf("Search/Pager")).toEqual(expect.arrayContaining([0, 2 ** 53, -1, undefined]));
  });

  it("Stories R3: Palette/Menu's samples send props patches with its edges: no commands, 200 commands, clearAfterMs 0, 2^31 - 1 and 2^31 (E5) and an explicit undefined", () => {
    const values = propsOf("Palette/Menu");

    expect(values.some((v) => Array.isArray(v) && v.length === 0)).toBe(true);
    expect(values.some((v) => Array.isArray(v) && v.length >= 200)).toBe(true);
    expect(values).toEqual(expect.arrayContaining([0, 2 ** 31 - 1, 2 ** 31, undefined]));
  });

  it("Stories R3: Kanban/CardMenu's samples send props patches with its edges: no triggers, many triggers, a priority the Schema refuses and an explicit undefined", () => {
    const values = propsOf("Kanban/CardMenu");

    expect(values.some((v) => Array.isArray(v) && v.length === 0)).toBe(true);
    expect(values.some((v) => Array.isArray(v) && v.length >= 200)).toBe(true);
    expect(values).toEqual(expect.arrayContaining(["urgent", undefined]));
  });
});
