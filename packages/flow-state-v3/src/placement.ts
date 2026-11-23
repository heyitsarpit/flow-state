import { Option, Predicate, Result } from "effect";
import type { Compiled, Values } from "./core/compiled.ts";
import type { EventFields } from "./definition.ts";
import { builder, entry } from "./entry.ts";
import type { Plain } from "./flow.ts";
import { type Container, made, madeCallable, madeOf } from "./made.ts";
import type { TreeNode } from "./construction.ts";
import type { DeclaredSlot } from "./declaration-of.ts";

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
 * its copies are placed (none for one instance), whether a left node freezes it, and the Schema its
 * reset value is encoded by.
 */
export type PlacementInternals = {
  readonly fragment: Compiled;
  readonly events: Readonly<Record<string, EventFields>>;
  readonly each: Option.Option<Each>;
  readonly resumable: boolean;
  readonly reset: Option.Option<Plain>;
};

/**
 * What a fragment hands its placements: the fragment itself and the events a host may raise into it.
 */
export type Placeable = {
  readonly fragment: Compiled;
  readonly events: Readonly<Record<string, EventFields>>;
};

// A placement's face: each further option returns a new placement; a placement of copies has no
// `.resetOn`, since a copy's key names its instance.
// RETURN_TYPE: recursive: each option returns a placement of the same face.
const placementOf = (internals: PlacementInternals): Container => {
  const resumable = builder("resumable", () => placementOf({ ...internals, resumable: true }));
  const owner = Symbol("flow-state/placement");

  return Option.isSome(internals.each)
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

// An `.each` spec as written, read once: a field that is no string, or a max that is no count, is
// left for the host's compile to refuse.
// FLOW_STATE_ALLOW_UNKNOWN: an authored spec, read by its fields.
const eachOf = (spec: unknown) => {
  const read = (name: string) =>
    Result.getOrUndefined(
      Result.try(() => (Predicate.hasProperty(spec, name) ? spec[name] : undefined)),
    );

  const of = read("of");
  const by = read("by");
  const max = read("max");

  return {
    of: Predicate.isString(of) ? of : "",
    by: Predicate.isString(by) ? Option.some(by) : Option.none<string>(),
    max: Predicate.isNumber(max) ? max : 0,
  } satisfies Each;
};

/**
 * The placement options a fragment's face carries: `.each`, `.resumable()` and `.resetOn(Schema)`,
 * each starting from one plain instance.
 */
export const placementsOf = (placeable: Placeable) => {
  const plain: PlacementInternals = {
    ...placeable,
    each: Option.none(),
    resumable: false,
    reset: Option.none(),
  };

  return {
    each: builder(
      "each",
      (spec: { readonly of: string; readonly by?: string; readonly max: number }) =>
        placementOf({ ...plain, each: Option.some(eachOf(spec)) }),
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

/**
 * Every slot of a definition, by name: its root traits, then each state's, in declaration order,
 * a subroutine slice under its state's name.
 */
// RETURN_TYPE: the declaration's slot list, as DefinitionInternals holds it.
export const declaredSlotsOf = (
  traits: Readonly<Record<string, Container>>,
  nodes: ReadonlyArray<TreeNode>,
): ReadonlyArray<DeclaredSlot> =>
  [
    ...Object.entries(traits).map(([name, value]) => ({ name, at: "", value })),
    ...nodes.flatMap((node) =>
      node.placed.map(([name, value]) => ({ name, at: node.path, value })),
    ),
  ].flatMap(({ name, at, value }) =>
    Option.match(placedBy(value), {
      onNone: () => [],
      onSome: (placement) => [{ name, at, placement }],
    }),
  );
