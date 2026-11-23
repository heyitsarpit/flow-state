import { Option, Schema } from "effect";
import type { Alternative, Compiled, FillInput, FragmentSlot, Values } from "./core/compiled.ts";
import {
  type AnyAlternative,
  type AnyBody,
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
      fragment,
    };
  });
