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
