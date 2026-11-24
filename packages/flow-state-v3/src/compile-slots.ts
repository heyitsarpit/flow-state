import { Option, Schema } from "effect";
import type {
  Alternative,
  Compiled,
  Denial,
  GuardInput,
  FillInput,
  FragmentSlot,
  Level,
  Target,
  Values,
} from "./core/compiled.ts";
import { atOrBelow } from "./core/tree.ts";
import {
  type AnyAlternative,
  type AnyBody,
  type AnyGuardFillings,
  type AnyHandlers,
  type AnyState,
  alternativeOf,
} from "./compile-body.ts";
import type { Compile, Path } from "./compile-names.ts";
import { slotOf } from "./compile-names.ts";
import type { DeclaredSlot } from "./declaration-of.ts";
import { invalid } from "./error.ts";
import { slot } from "./handles.ts";

// The body written for the state at `path`, through each compound's `states`.
// RETURN_TYPE: every state's body is read as the compiler's erased state body.
const bodyAt = (body: AnyBody, path: string): AnyState =>
  path === ""
    ? body
    : path.split(".").reduce<AnyState>((state, name) => state.states?.[name] ?? {}, body);

// The place of a state's body, as findings and slots name it.
const placeOf = (path: string) =>
  path === "" ? [] : path.split(".").flatMap((name) => ["states", name]);

// Each named handler compiled at its place.
const handlersOf = (compile: Compile, given: AnyHandlers, at: Path) =>
  new Map(
    Object.entries(given).flatMap(([name, handler]) => {
      if (handler === undefined) return [];

      const list: ReadonlyArray<AnyAlternative> = Array.isArray(handler) ? handler : [handler];

      return [[name, list.map((raw, i) => alternativeOf(compile, raw, [...at, name, i]))] as const];
    }),
  );

const unfilled = (at: Path, what: string, name: string) =>
  invalid(
    at,
    "Unfilled",
    `the ${what} ${name} has no filling`,
    `Fill the ${what} ${name} where the fragment is placed.`,
  );

// Each port the fragment declares that the host must fill and did not.
const unfilledPorts = (
  compile: Compile,
  fragment: Compiled,
  callbacks: ReadonlyMap<string, ReadonlyArray<Alternative>>,
  exits: ReadonlyMap<string, ReadonlyArray<Alternative>>,
  at: Path,
) => {
  for (const facts of Option.toArray(fragment.fragment)) {
    for (const [name, port] of facts.callbacks)
      if (!port.optional && !callbacks.has(name))
        compile.findings.push(unfilled([...at, "callbacks"], "callback", name));

    for (const name of facts.exits.keys())
      if (!exits.has(name)) compile.findings.push(unfilled([...at, "exits"], "exit", name));
  }
};

// A slot's guard fillings, each at its place: a required port left unfilled, and a filling of no
// port the fragment declares, are refused.
const guardFillingsOf = (
  compile: Compile,
  fragment: Compiled,
  given: AnyGuardFillings,
  at: Path,
) => {
  const ports = Option.match(fragment.fragment, {
    onNone: () => new Map<string, { readonly optional: boolean }>(),
    onSome: (f) => f.guards,
  });

  for (const [name, port] of ports)
    if (!port.optional && given[name] === undefined)
      compile.findings.push(unfilled(at, "guard", name));

  return new Map(
    Object.entries(given).flatMap(([name, run]) => {
      if (run === undefined) return [];

      if (!ports.has(name)) {
        compile.findings.push(
          invalid(
            [...at, name],
            "UnknownField",
            `the slot's fragment asks no guard ${name}`,
            "Fill only the guards the fragment declares.",
          ),
        );

        return [];
      }

      return [[name, slot<(input: GuardInput) => true | Denial>(slotOf([...at, name]), run)]];
    }),
  );
};

/**
 * Each slot a definition declares, compiled with its filling from the body: a root trait's from
 * the root's `traits`, a state's trait's from that state's `traits`, a subroutine slice's from its
 * state's own body (`input`, `callbacks`, `exits`).
 */
// RETURN_TYPE: Compiled's slot list, each slot as the core reads it.
export const slotsOf = (
  compile: Compile,
  declared: ReadonlyArray<DeclaredSlot>,
  body: AnyBody,
): ReadonlyArray<FragmentSlot> =>
  declared.map(({ name, at, placement }) => {
    const fragment = placement.fragment;
    const subroutine = Option.exists(fragment.fragment, (f) => f.kind === "subroutine");
    const state = bodyAt(body, at);
    const place: Path = subroutine ? placeOf(at) : [...placeOf(at), "traits", name];
    const filling = subroutine ? state : (state.traits?.[name] ?? {});
    const exitsGiven = subroutine ? state.exits : undefined;
    const callbacks = handlersOf(compile, filling.callbacks ?? {}, [...place, "callbacks"]);
    const exits = handlersOf(compile, exitsGiven ?? {}, [...place, "exits"]);
    const resetOn = "resetOn" in filling ? filling.resetOn : undefined;
    const guards = guardFillingsOf(compile, fragment, filling.guards ?? {}, [...place, "guards"]);

    unfilledPorts(compile, fragment, callbacks, exits, place);

    if (Option.isSome(placement.reset) && resetOn === undefined)
      compile.findings.push(unfilled(place, "reset selector", "resetOn"));

    if (Option.isNone(placement.reset) && resetOn !== undefined)
      compile.findings.push(
        invalid(
          [...place, "resetOn"],
          "UnknownField",
          "resetOn reads a reset value the placement declares no Schema for",
          "Place the fragment with .resetOn(Schema) to name the reset value's Schema.",
        ),
      );

    return {
      name,
      at,
      subroutine,
      each: placement.each,
      resumable: placement.resumable,
      reset: Option.map(Option.fromUndefinedOr(resetOn), (read) => ({
        read: slot<(input: FillInput) => unknown>(slotOf([...place, "resetOn"]), read),
        codec: Option.map(placement.reset, (schema) => Schema.toCodecJson(schema)),
      })),
      input: Option.map(Option.fromUndefinedOr(filling.input), (read) =>
        slot<(input: FillInput) => Values>(slotOf([...place, "input"]), read),
      ),
      callbacks,
      exits,
      guards,
      fragment,
    };
  });

// A place's slot name read back into its path: `states.OPEN.on.Close[0]`.
const pathOfSlot = (name: string) =>
  name.split(".").flatMap((segment) => {
    const [head = "", ...indices] = segment.split("[");

    return [head, ...indices.map((i) => Number.parseInt(i, 10))];
  });

const leaves = (target: Option.Option<Target>, placed: string) =>
  placed !== "" && Option.exists(target, (t) => !atOrBelow(t.path, placed));

const leavingPlacement = (at: Path, what: string, slot: string, placed: string) =>
  invalid(
    at,
    "LeavesPlacement",
    `${what} moves out of ${placed}, where ${slot} is placed, in the turn it reaches ${slot}`,
    `Move in a later turn, or place ${slot} where the move does not leave it, so the work it issues is not ended in the turn that issues it.`,
  );

/**
 * The turns that would issue work into an instance they end: a raise into a slot from an
 * alternative whose target leaves the state the slot is placed on, and a callback filling whose
 * target leaves its own placement's state. A subroutine's exits leave by design and are not read.
 */
export const leavingFindings = (
  levels: ReadonlyArray<Level>,
  slots: ReadonlyArray<FragmentSlot>,
) => {
  const placed = new Map(slots.map((s) => [s.name, s.at]));

  const raises = levels.flatMap((level) =>
    [...level.values()].flat().flatMap((alternative) =>
      alternative.raises.flatMap((r, i) => {
        const at = placed.get(r.slot) ?? "";

        return leaves(alternative.target, at)
          ? [leavingPlacement([...pathOfSlot(alternative.at), "raise", i], "a raise", r.slot, at)]
          : [];
      }),
    ),
  );

  const callbacks = slots.flatMap((s) =>
    [...s.callbacks.values()]
      .flat()
      .flatMap((alternative) =>
        leaves(alternative.target, s.at)
          ? [leavingPlacement(pathOfSlot(alternative.at), "a callback filling", s.name, s.at)]
          : [],
      ),
  );

  return [...raises, ...callbacks];
};
