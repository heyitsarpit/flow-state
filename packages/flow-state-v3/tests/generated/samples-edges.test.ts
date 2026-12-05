import { Option, Predicate, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { manifests } from "../../fixtures/index.ts";
import { machineOf, StepData } from "../../src/host/internals.ts";

// The rows that hold the samples to the user's coverage rule: every send meets its event Schema's
// edges, and a machine Story's props patches are samples a generated run draws (Stories R3).

describe("fixtures first (the user's coverage rule): each built public feature appears in a fixture", () => {
  // Every samples set's sends carry, for each field a sample fills, an edge value its own event
  // Schema accepts there: an empty text, zero, an empty list or an explicit undefined. The oracle is
  // the definition's event Schema (a candidate is an edge only when the event with it decodes).
  const EDGES: ReadonlyArray<unknown> = ["", 0, [], undefined, null, Option.none()];

  // Whether a sample's value is that edge: an empty list matches any empty list.
  const isEdge = (value: unknown, edge: unknown) => {
    if (Array.isArray(edge)) return Array.isArray(value) && value.length === 0;

    if (Option.isOption(edge)) return Option.isOption(value) && Option.isNone(value);

    return Object.is(value, edge) && Predicate.isUndefined(value) === Predicate.isUndefined(edge);
  };

  // Whether each fixture machine's event Schema accepts a value, by machine id.
  const accepts = new Map(
    manifests
      .flatMap((m) => Object.values(m.app.machines))
      .map((entry) => machineOf(entry).definition)
      .flatMap((d) =>
        Predicate.hasProperty(d, "Event") && Schema.isSchema(d.Event)
          ? [[d.id, Schema.is(d.Event)] as const]
          : [],
      ),
  );

  // The fields of a sent event, each named by its tag, with whether the sample meets an edge its
  // event Schema accepts there and whether there is one to meet.
  const fieldsOf = (machine: string, event: Readonly<Record<string, unknown>>) => {
    const decodes = accepts.get(machine) ?? (() => false);

    return Object.keys(event)
      .filter((k) => k !== "_tag")
      .map((field) => {
        const valid = EDGES.filter((edge) => decodes({ ...event, [field]: edge }));

        return {
          name: `${String(event["_tag"])}.${field}`,
          met: valid.some((edge) => isEdge(event[field], edge)),
          owed: valid.length > 0,
        };
      });
  };

  // A samples set's usual and stress steps together: the stress set carries the large edges.
  const stressOf = new Map(
    manifests.flatMap((m) => m.stressSamples).map((s) => [s.id, s] as const),
  );

  for (const samples of manifests.flatMap((m) => m.samples))
    it(`Fixtures (edge values): ${samples.id}'s step samples send each field the edge its event Schema accepts`, () => {
      const stress = stressOf.get(samples.id);

      const fields = [
        ...samples.steps,
        ...samples.edges,
        ...(stress?.steps ?? []),
        ...(stress?.edges ?? []),
      ].flatMap((step) =>
        StepData.$is("send")(step) ? fieldsOf(step.actor.machine, step.event) : [],
      );

      const met = new Set(fields.filter((f) => f.met).map((f) => f.name));
      const missing = new Set(fields.filter((f) => !f.met && f.owed).map((f) => f.name));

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
        StepData.$is("props")(step) && step.actor.machine === machine
          ? Object.values(step.patch)
          : [],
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
