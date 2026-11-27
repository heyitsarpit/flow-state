import { Option, Result } from "effect";
import { inputFieldsOf, LOCAL_PREFIX, refName } from "../core/identity.ts";
import type { ActorId } from "../core/world.ts";
import type { ActorRef, AnyDefinition, Machine } from "../definition.ts";
import type { Parts } from "../derive.ts";
import type { ContextRefs } from "./context-refs.ts";
import { entry } from "../entry.ts";
import { flowError, raise } from "../error.ts";
import { made, madeOf } from "../made.ts";
import { compiledOf } from "../compiled-of.ts";

export type { ActorRef } from "../definition.ts";

/**
 * What names an actor of `D`: a value carrying its input fields when it has any, otherwise a
 * literal string that does not start with `~`.
 */
export type RefName<D extends AnyDefinition, N> = [keyof Parts<D>["Input"]] extends [never]
  ? N extends string
    ? string extends N
      ? never
      : N extends `${typeof LOCAL_PREFIX}${string}`
        ? never
        : N
    : never
  : Parts<D>["Input"];

/**
 * Names a shared actor. Inert.
 *
 * **When to use**
 *
 * `actorRef(machine, value)` names a machine with `Flow.input` fields by those fields of `value`;
 * `actorRef(machine, "name")` names a machine with no input by a literal name.
 *
 * **Details**
 *
 * An actor is its machine plus its input: the input fields are encoded with their Schemas, in
 * field-name order, so a reorder or a field beyond the input names the same actor. The value is
 * checked where the ref is used: an ensure, send or dispose throws SchemaValidation naming a
 * field its Schema refuses.
 */
export const actorRef = entry(
  "actorRef",
  // RETURN_TYPE: the ActorRef keeps its machine's definition type.
  <D extends AnyDefinition, const N>(
    machine: Machine<D> & Shared<D>,
    nameOrValue: N & RefName<D, N>,
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts -- the Plan's public word: a ref with no context uses its machine entry's wiring
    options?: { readonly context: ContextRefs<Parts<D>["Slots"]> },
  ): ActorRef<D> => {
    // A machine that declares props has only local actors: no ref names a shared one.
    if (compiledOf(machine).props.checks.size > 0)
      raise(
        flowError([
          {
            code: "InvalidConfiguration",
            path: [compiledOf(machine).id],
            details: { reason: "PropsOnSharedActor" },
          },
        ]),
      );

    return refOf(
      machine,
      nameOrValue,
      // An untyped caller's options may lack `context`: such a ref uses its entry's wiring too.
      options?.context === undefined ? {} : slotRefs(options.context),
    );
  },
);

/**
 * A machine a ref may name: one that declares no props, whose actors are local only.
 */
export type Shared<D extends AnyDefinition> = string extends keyof Parts<D>["Props"]
  ? Record<never, never>
  : [keyof Parts<D>["Props"]] extends [never]
    ? Record<never, never>
    : { readonly "a machine that declares props has no shared actors": never };

// The owner of every ref: a ref names its actor by its machine and value, never by owner.
const REFS = Symbol("flow-state/ref");

type RefInternals<D extends AnyDefinition = AnyDefinition> = {
  readonly machine: Machine<D>;
  // FLOW_STATE_ALLOW_UNKNOWN: a ref's value is the caller's, checked where the ref is used.
  readonly value: unknown;
  readonly context: Readonly<Record<string, ActorRef>>;
};

/**
 * A ref as `actorRef` makes it: its machine, its value and its context refs by slot.
 */
// RETURN_TYPE: the ActorRef keeps its machine's definition type.
export const refOf = <D extends AnyDefinition>(
  machine: Machine<D>,
  // FLOW_STATE_ALLOW_UNKNOWN: a ref's value is the caller's, checked where the ref is used.
  value: unknown,
  context: Readonly<Record<string, ActorRef>>,
): ActorRef<D> => {
  const copiedContext = { ...context };

  return made("ref", REFS, { machine, value, context: copiedContext }, {
    machine,
    value,
    context: copiedContext,
  } satisfies RefInternals<D>);
};

/**
 * Validates and extracts a ref's frozen internals once before reading `machine`, `value`, or `context`.
 */
// RETURN_TYPE: preserves D from the checked ActorRef while reading its frozen internals card.
export const refInternalsOf = <D extends AnyDefinition>(ref: ActorRef<D>): RefInternals<D> =>
  Result.getOrElse(madeOf<RefInternals<D>>("ref")(ref, ["ref"]), (finding) =>
    raise(flowError([finding])),
  ).internals;

// A ref's context refs as the runtime reads them: a ref by slot name. The typed form checks each
// ref's provider.
const slotRefs = <Cx>(refs: ContextRefs<Cx>) =>
  // SAFETY: ContextRefs<Cx> is a record of refs keyed by slot name, so it is the wide record.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a mapped type over a generic key set does not assign to its record (a TypeScript limit)
  refs as Readonly<Record<string, ActorRef>>;

/**
 * The identity a ref names, checked: a value's input fields by their Schemas, a literal name by
 * its form. Throws the FlowError a refused ref names.
 */
// RETURN_TYPE: the core's ActorId, which every input that names an actor takes.
export const actorIdOf = (ref: ActorRef): ActorId => {
  const { machine, value } = refInternalsOf(ref);
  const compiled = compiledOf(machine);

  return Result.match(refName(compiled, value), {
    onSuccess: (name) => ({ machine: compiled.id, name }),
    onFailure: (field) =>
      raise(
        flowError([
          inputFieldsOf(compiled).length === 0
            ? {
                code: "InvalidConfiguration" as const,
                path: [compiled.id, "name"],
                details: { reason: "NameNeedsInput", name: compiled.id },
              }
            : Option.match(field, {
                onSome: (name) => ({
                  code: "SchemaValidation" as const,
                  path: [compiled.id, name],
                  details: { reason: "InputRefused", name, other: compiled.id },
                }),
                onNone: () => ({
                  code: "SchemaValidation" as const,
                  path: [compiled.id],
                  details: { reason: "InputUnencodable", name: compiled.id },
                }),
              }),
        ]),
      ),
  });
};
