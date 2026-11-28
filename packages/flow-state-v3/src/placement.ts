import { Option, Result, Schema, SchemaAST } from "effect";
import { type Compiled, InternalsId, type Values } from "./core/compiled.ts";
import { intakeWithCause, safeIsSchema } from "./core/intake.ts";
import type { EventFields } from "./definition.ts";
import { builder, entry } from "./entry.ts";
import type { Plain } from "./flow.ts";
import { type Container, made, madeCallable, madeOf } from "./made.ts";
import type { TreeNode } from "./construction.ts";
import type { DeclaredSlot } from "./declaration-of.ts";
import { type Finding, invalid } from "./error.ts";

/**
 * How copies of a fragment are placed: one per entry of the host's memory field `of`, keyed by the
 * entry's `by` field (by the record's key when the field is a record), at most `max` of them.
 */
export type Each = {
  readonly of: string;
  readonly by: Option.Option<string>;
  readonly max: number;
};

/**
 * What a placement keeps for the compile: its fragment, the events a host may raise into it, how
 * its copies are placed (none for one instance), any raw `.each` spec awaiting compile-time intake,
 * whether a left node freezes it, and the Schema its reset value is encoded by.
 */
export type PlacementInternals = {
  readonly fragment: Compiled;
  readonly events: Readonly<Record<string, EventFields>>;
  readonly each: Option.Option<Each>;
  // FLOW_STATE_ALLOW_UNKNOWN: raw `.each` spec captured unread in the builder and decoded once at compile time.
  readonly eachSpec: Option.Option<unknown>;
  readonly resumable: boolean;
  readonly reset: Option.Option<Plain>;
  readonly findings: ReadonlyArray<Finding>;
  // FLOW_STATE_ALLOW_UNKNOWN: thrown defect value kept whole when fragment rules evaluation threw.
  readonly cause: Option.Option<unknown>;
};

/**
 * What a fragment hands its placements: the fragment itself and the events a host may raise into it.
 */
export type Placeable = {
  readonly fragment: Compiled;
  readonly events: Readonly<Record<string, EventFields>>;
  readonly findings: ReadonlyArray<Finding>;
  // FLOW_STATE_ALLOW_UNKNOWN: thrown defect value kept whole when fragment rules evaluation threw.
  readonly cause: Option.Option<unknown>;
};

// A placement's face: each further option returns a new placement; a placement of copies has no
// `.resetOn`, since a copy's key names its instance.
// RETURN_TYPE: recursive: each option returns a placement of the same face.
const placementOf = (internals: PlacementInternals): Container => {
  const resumable = builder("resumable", () => placementOf({ ...internals, resumable: true }));
  const owner = Symbol("flow-state/placement");

  return Option.isSome(internals.eachSpec) || Option.isSome(internals.each)
    ? made("placement", owner, { resumable }, internals)
    : made(
        "placement",
        owner,
        {
          resumable,
          resetOn: builder("resetOn", (schema: Plain) =>
            placementOf({ ...internals, reset: Option.some(schema) }),
          ),
        },
        internals,
      );
};

const EachSpecSchema = Schema.Struct({
  of: Schema.String,
  by: Schema.optionalKey(Schema.String),
  max: Schema.Number,
});

/**
 * The placement options a fragment's face carries: `.each`, `.resumable()` and `.resetOn(Schema)`,
 * each starting from one plain instance.
 */
export const placementsOf = (placeable: Placeable) => {
  const plain: PlacementInternals = {
    ...placeable,
    each: Option.none(),
    eachSpec: Option.none(),
    resumable: false,
    reset: Option.none(),
  };

  return {
    each: builder(
      "each",
      // FLOW_STATE_ALLOW_UNKNOWN: raw spec captured unread in the builder and decoded at compile time.
      (spec: { readonly of: string; readonly by?: string; readonly max: number }) =>
        placementOf({ ...plain, eachSpec: Option.some(spec) }),
    ),
    resumable: builder("resumable", () => placementOf({ ...plain, resumable: true })),
    resetOn: builder("resetOn", (schema: Plain) =>
      placementOf({ ...plain, reset: Option.some(schema) }),
    ),
    plain,
  };
};

/**
 * What a slot's value places: a placement's options, or a fragment's plain placement; none for any
 * other value.
 */
// FLOW_STATE_ALLOW_UNKNOWN: an authored slot value, recognised as made.
export const placedBy = (value: unknown) =>
  Option.orElse(
    Option.map(
      Result.getSuccess(madeOf<PlacementInternals>("placement")(value, [])),
      (card) => card.internals,
    ),
    () =>
      Option.map(
        Result.getSuccess(
          madeOf<{ readonly placement: PlacementInternals }>("fragment")(value, []),
        ),
        (card) => card.internals.placement,
      ),
  );

/**
 * What a raise token keeps for the compile: the slot it raises into, the event, and its payload's
 * mapper when it is a mapping (`E.slot.X.from(f)`).
 */
export type RaiseInternals = {
  readonly slot: string;
  readonly event: string;
  readonly from: Option.Option<(input: Values) => Values>;
};

/**
 * The raise tokens of one slot, by event: `E.slot.X`, callable for a constant payload, with
 * `.from(f)` for a mapped one.
 */
export const raiseTokensOf = (
  owner: symbol,
  slot: string,
  events: Readonly<Record<string, EventFields>>,
) =>
  Object.fromEntries(
    Object.keys(events).map((event) => [
      event,
      madeCallable(
        "raise",
        owner,
        entry(`E.${slot}.${event}`, (payload: Values = {}) =>
          made("raise", owner, { slot, event }, {
            slot,
            event,
            from: Option.some(() => payload),
          } satisfies RaiseInternals),
        ),
        {
          slot,
          event,
          from: builder(`E.${slot}.${event}.from`, (map: (input: Values) => Values) =>
            made("raise", owner, { slot, event }, {
              slot,
              event,
              from: Option.some(map),
            } satisfies RaiseInternals),
          ),
        },
        { slot, event, from: Option.none() } satisfies RaiseInternals,
      ),
    ]),
  );

/**
 * The raise a body element names: its slot, event and mapper; none for any other value.
 */
// FLOW_STATE_ALLOW_UNKNOWN: an authored element, recognised as made.
export const raiseOf = (value: unknown) =>
  Option.map(Result.getSuccess(madeOf<RaiseInternals>("raise")(value, [])), (card) => ({
    ...card.internals,
    owner: card.owner,
  }));

const COPY_FIELDS = new Set(["key", "item"]);

const decodedPlacementOf = (
  raw: PlacementInternals,
  name: string,
  at: string,
  findings: Array<Finding>,
  // FLOW_STATE_ALLOW_UNKNOWN: thrown defect values captured from malformed .each builders.
  causes: Array<unknown>,
) => {
  let placement = raw;

  if (placement.findings.length > 0) findings.push(...placement.findings);

  if (Option.isSome(placement.cause)) causes.push(placement.cause.value);

  if (Option.isSome(placement.reset) && !safeIsSchema(placement.reset.value))
    findings.push(invalid([...slotPath(name, at), "resetOn"], "WrongKind", { about: "placement" }));

  if (Option.isNone(placement.eachSpec)) return placement;

  const parsed = intakeWithCause(
    EachSpecSchema,
    placement.eachSpec.value,
    [...slotPath(name, at), "each"],
    "placement",
  );

  if (Result.isFailure(parsed)) {
    findings.push(...parsed.failure.findings);

    if (Option.isSome(parsed.failure.thrown)) causes.push(parsed.failure.thrown.value);

    return { ...placement, each: Option.none(), eachSpec: Option.none() };
  }

  const safe = parsed.success.value;

  // A copy's callbacks read `key` and `item` beside its memory, so its memory may name neither.
  for (const field of placement.fragment[InternalsId].fields)
    if (COPY_FIELDS.has(field.name))
      findings.push(
        invalid([...slotPath(name, at), "memory", field.name], "ReservedField", {
          name: field.name,
        }),
      );

  return {
    ...placement,
    each: Option.some({ of: safe.of, by: Option.fromUndefinedOr(safe.by), max: safe.max }),
    eachSpec: Option.none(),
  };
};

/**
 * Every slot of a definition, by name: its root traits, then each state's, in declaration order,
 * a subroutine slice under its state's name.
 */
// RETURN_TYPE: the declaration's slot list, as DefinitionInternals holds it.
export const declaredSlotsOf = (
  traits: Readonly<Record<string, Container>>,
  nodes: ReadonlyArray<TreeNode>,
): {
  readonly slots: ReadonlyArray<DeclaredSlot>;
  readonly findings: ReadonlyArray<Finding>;
  // FLOW_STATE_ALLOW_UNKNOWN: thrown defect values captured from malformed .each builders.
  readonly causes: ReadonlyArray<unknown>;
} => {
  const findings: Array<Finding> = [];
  // FLOW_STATE_ALLOW_UNKNOWN: thrown defect values captured from malformed .each builders.
  const causes: Array<unknown> = [];

  const rawEntries = [
    ...Object.entries(traits).map(([name, value]) => ({ name, at: "", value })),
    ...nodes.flatMap((node) =>
      node.placed.map(([name, value]) => ({ name, at: node.path, value })),
    ),
  ];

  const slots: Array<DeclaredSlot> = [];

  for (const { name, at, value } of rawEntries) {
    const rawPlacement = placedBy(value);

    if (Option.isNone(rawPlacement)) {
      findings.push(invalid(slotPath(name, at), "WrongKind", { about: "placement" }));

      continue;
    }

    slots.push({
      name,
      at,
      placement: decodedPlacementOf(rawPlacement.value, name, at, findings, causes),
    });
  }

  return { slots, findings, causes };
};

// A slot's place in its definition's config, as findings name it.
const slotPath = (name: string, at: string) =>
  at === "" ? ["traits", name] : ["states", ...at.split("."), "traits", name];

// The type an `.each` field reads: its list's entries, a record's values, or neither.
const entriesRead = (ast: SchemaAST.AST) => {
  const type = SchemaAST.toType(ast);

  if (SchemaAST.isArrays(type))
    return Option.some({
      list: true,
      fields: type.rest.flatMap((entry) => {
        const item = SchemaAST.toType(entry);

        return SchemaAST.isObjects(item) ? item.propertySignatures.map((p) => String(p.name)) : [];
      }),
    });

  return SchemaAST.isObjects(type) ? Option.some({ list: false, fields: [] }) : Option.none();
};

/**
 * The construction twin of the `.each` type checks: each `.each` placement's `of` names a list or
 * record of the host's memory, and a list's copies name their key field with `by`, a field of its
 * entries; one copy per key, so a list with no key would place one copy and drop the rest.
 */
export const eachFindings = (
  slots: ReadonlyArray<DeclaredSlot>,
  memory: (field: string) => Option.Option<SchemaAST.AST>,
) =>
  slots.flatMap(({ name, at, placement }) =>
    Option.toArray(placement.each).flatMap((each) => {
      const path = [...slotPath(name, at), "each"];

      return Option.match(Option.flatMap(memory(each.of), entriesRead), {
        onNone: () => [
          invalid([...path, "of"], "UnknownField", { about: "memoryField", name: each.of }),
        ],
        onSome: (read) => {
          if (!read.list) return [];

          return Option.match(each.by, {
            onNone: () => [
              invalid([...path, "by"], "MissingField", { about: "placement", name: each.of }),
            ],
            onSome: (by) =>
              read.fields.length === 0 || read.fields.includes(by)
                ? []
                : [invalid([...path, "by"], "UnknownField", { about: "placement", name: by })],
          });
        },
      });
    }),
  );

/**
 * The construction twin of the slot name type check: a trait slot or subroutine slice named like a
 * memory field is refused, since memory keys and slot names share one namespace and a snapshot
 * would show only one of the two.
 */
export const slotNameFindings = (slots: ReadonlyArray<DeclaredSlot>, memory: ReadonlySet<string>) =>
  slots.flatMap(({ name, at }) =>
    memory.has(name) ? [invalid(slotPath(name, at), "DuplicateName", { about: "slot", name })] : [],
  );
