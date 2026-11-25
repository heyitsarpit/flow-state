import { Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { definition, Flow, FlowError, trait } from "../../src/index.ts";
import { loose } from "../../src/test/loose.ts";
import { started } from "../refusals.ts";

// Each diagnostic of a refused construction as [code, reason, path].
const refusal = (construct: () => unknown) => {
  try {
    started(construct);
  } catch (error) {
    if (error instanceof FlowError)
      return error.diagnostics.map(
        (d) => [d.code, d.details["reason"] ?? null, d.path.join(".")] as const,
      );

    throw error;
  }

  return [] as const;
};

describe("an `.each` placement's list (Machines O1; Compile R4)", () => {
  const Chip = trait({ id: "Compile/Chip", memory: {} }, () => ({}));

  const host = (memory: Record<string, unknown>, each: Record<string, unknown>) =>
    definition(
      loose({
        id: "Compile/Chips",
        states: ["OPEN"],
        events: {},
        memory,
        traits: { chips: Chip.each(loose(each)) },
      }),
    );

  const tags = { tags: Flow.initial(Schema.Array(Schema.Struct({ id: Schema.String })), []) };

  it("refuses an `.each` over a list with no `by` (MissingField), a `by` no entry has and an `of` that is no list or record (UnknownField)", () => {
    expect(refusal(() => host(tags, { of: "tags", max: 3 }))).toEqual([
      ["InvalidConfiguration", "MissingField", "traits.chips.each.by"],
    ]);
    expect(refusal(() => host(tags, { of: "tags", by: "ref", max: 3 }))).toEqual([
      ["InvalidConfiguration", "UnknownField", "traits.chips.each.by"],
    ]);
    expect(refusal(() => host(tags, { of: "nope", by: "id", max: 3 }))).toEqual([
      ["InvalidConfiguration", "UnknownField", "traits.chips.each.of"],
    ]);
  });

  it("accepts a list keyed by a field of its entries, and a record with no `by`", () => {
    const record = { tags: Flow.initial(Schema.Record(Schema.String, Schema.String), {}) };

    expect(refusal(() => host(tags, { of: "tags", by: "id", max: 3 }))).toEqual([]);
    expect(refusal(() => host(record, { of: "tags", max: 3 }))).toEqual([]);
  });
});

describe("slot names and memory keys (Machines: one namespace)", () => {
  const Chip = trait({ id: "Compile/NamedChip", memory: {} }, () => ({}));

  it("refuses a trait slot named like a memory field, at the root or on a state, DuplicateName", () => {
    const tags = { tags: Flow.initial(Schema.Array(Schema.Struct({ id: Schema.String })), []) };

    expect(
      refusal(() =>
        definition(
          loose({
            id: "Compile/Clash",
            states: ["OPEN"],
            events: {},
            memory: tags,
            traits: { tags: Chip.each({ of: "tags", by: "id", max: 3 }) },
          }),
        ),
      ),
    ).toEqual([["InvalidConfiguration", "DuplicateName", "traits.tags"]]);
    expect(
      refusal(() =>
        definition(
          loose({
            id: "Compile/ClashOnState",
            states: ["CLOSED", { OPEN: Flow.state({}, { traits: { note: Chip } }) }],
            events: {},
            memory: { note: Flow.initial(Schema.String, "") },
          }),
        ),
      ),
    ).toEqual([["InvalidConfiguration", "DuplicateName", "states.OPEN.traits.note"]]);
    expect(
      refusal(() =>
        definition(
          loose({
            id: "Compile/NoClash",
            states: ["OPEN"],
            events: {},
            memory: tags,
            traits: { chips: Chip.each({ of: "tags", by: "id", max: 3 }) },
          }),
        ),
      ),
    ).toEqual([]);
  });
});
