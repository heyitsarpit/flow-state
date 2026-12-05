import { Option, Predicate, Result } from "effect";
import type { Compiled, Values } from "./core/compiled.ts";
import { isPlainCallback, probeMade } from "./core/intake.ts";
import { declarationOf } from "./declaration-of.ts";
import type { AnyDefinition, Operations, SnapshotOperations, Tokens } from "./definition.ts";
import type { Parts } from "./derive.ts";
import { door } from "./entry.ts";
import { flowError, flowErrorOf, invalid, raise } from "./error.ts";
import type { EventToken } from "./event-tokens.ts";
import type { FragmentDecl, Placement, SlotsOf } from "./fragment-types.ts";
import { slot } from "./handles.ts";
import { type Branded, made, madeOf } from "./made.ts";
import type { Timers, TimersOf } from "./timer-types.ts";
import type { StateToken } from "./tokens.ts";

/**
 * Branded identifier token for one declared machine or fragment rule (`Machine.rules.<Name>`).
 *
 * **When to use**
 *
 * Pass `RuleToken` values to `story.rules({ expectBroken, off })` or `verdictOf` to expect or
 * silence declared rules with compile-time ownership checks.
 */
export type RuleToken<Id extends string = string> = Branded<"rule"> & {
  readonly "~rule": Id;
};

type Erased<D extends AnyDefinition> = string extends D["id"] ? true : false;

type SafeStatePath<D extends AnyDefinition> = Erased<D> extends true ? string : Parts<D>["S"];

type SafeLeaf<D extends AnyDefinition> = Erased<D> extends true ? string : Parts<D>["Leaves"];

type SafeMemory<D extends AnyDefinition> = Erased<D> extends true ? Values : Parts<D>["Memory"];

// FLOW_STATE_ALLOW_UNKNOWN: erased row entries on the fallback ReadonlyMap beside SnapshotOperations.
type AnyCell = unknown;

type OpsOf<D extends AnyDefinition> =
  Erased<D> extends true
    ? Operations
    : ReadonlyMap<keyof Parts<D>["Operations"] & string, ReadonlyMap<string, AnyCell>> &
        SnapshotOperations<Parts<D>["Operations"]>;

type SchedulesOf<D extends AnyDefinition> = Erased<D> extends true ? Timers : TimersOf<D>;

/**
 * Snapshot shape passed to a machine invariant callback: active leaf state, full memory (including
 * private fields), props, operations, and armed schedules. Never includes context.
 */
export type MachineInvariantSnapshot<D extends AnyDefinition> = {
  readonly state: SafeLeaf<D>;
  readonly memory: SafeMemory<D>;
  readonly props: Erased<D> extends true ? Values : Parts<D>["Props"];
  readonly operations: OpsOf<D>;
  readonly schedules: SchedulesOf<D>;
};

/**
 * Pre-turn snapshot passed to a machine turns rule as `before`, adding resolved `context` alongside
 * state, memory, props, operations, and schedules.
 */
export type MachineTurnBefore<D extends AnyDefinition> = MachineInvariantSnapshot<D> & {
  readonly context: Erased<D> extends true ? Values : Parts<D>["Context"];
};

/**
 * Post-turn snapshot passed to a machine turns rule as `after`.
 */
export type MachineTurnAfter<D extends AnyDefinition> = MachineInvariantSnapshot<D>;

/**
 * Snapshot shape passed to a trait rule callback: the trait's own memory, operations, and schedules.
 */
export type TraitRuleSnapshot<D extends AnyDefinition> = {
  readonly memory: SafeMemory<D>;
  readonly operations: OpsOf<D>;
  readonly schedules: SchedulesOf<D>;
};

/**
 * Snapshot shape passed to a subroutine rule callback: the subroutine's own leaf state, memory,
 * operations, and schedules.
 */
export type SubroutineRuleSnapshot<D extends AnyDefinition> = {
  readonly state: SafeLeaf<D>;
  readonly memory: SafeMemory<D>;
  readonly operations: OpsOf<D>;
  readonly schedules: SchedulesOf<D>;
};

/**
 * Opaque turn rule built via `turn({ on, check })` inside a `.rules(...)` callback.
 */
export type TurnWithOn<Before, After, Id extends string> = Branded<"rule"> & {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- phantom type constraining snapshot and definition ownership without runtime cost
  readonly "~turn"?: readonly [Before, After, Id];
};

type TurnCheck<Before, After, Id extends string> =
  | ((input: { readonly before: Before; readonly after: After }) => boolean)
  | TurnWithOn<Before, After, Id>;

type TurnBuilder<Before, After, D extends AnyDefinition> = <
  P,
  IsUncertain extends boolean = false,
>(spec: {
  readonly on: EventToken<string, P, IsUncertain, Parts<D>["Id"]>;
  readonly check: (input: {
    readonly event: P;
    readonly before: Before;
    readonly after: After;
  }) => boolean;
}) => TurnWithOn<Before, After, Parts<D>["Id"]>;

/**
 * Tokens supplied to a machine `.rules(...)` or `rules(D, ...)` callback: `S`, `E`, and `turn`.
 */
export type MachineRuleTokens<D extends AnyDefinition> = {
  readonly S: D["S"];
  readonly E: Tokens<Parts<D>["Events"], Parts<D>["Id"]>;
  readonly turn: TurnBuilder<MachineTurnBefore<D>, MachineTurnAfter<D>, D>;
};

/**
 * Tokens supplied to a trait `.rules(...)` callback: `E` and `turn` (traits have no states or
 * terminals).
 */
export type TraitRuleTokens<D extends AnyDefinition> = {
  readonly E: Tokens<Parts<D>["Events"], Parts<D>["Id"]>;
  readonly turn: TurnBuilder<TraitRuleSnapshot<D>, TraitRuleSnapshot<D>, D>;
};

/**
 * Tokens supplied to a subroutine `.rules(...)` callback: the subroutine's own `S`, `E`, and `turn`.
 */
export type SubroutineRuleTokens<D extends AnyDefinition> = {
  readonly S: D["S"];
  readonly E: Tokens<Parts<D>["Events"], Parts<D>["Id"]>;
  readonly turn: TurnBuilder<SubroutineRuleSnapshot<D>, SubroutineRuleSnapshot<D>, D>;
};

type MachineInvariantEntry<D extends AnyDefinition> =
  | ((snapshot: MachineInvariantSnapshot<D>) => boolean)
  | {
      readonly in: StateToken<SafeStatePath<D>, Parts<D>["Id"], SafeLeaf<D>>;
      readonly check: (snapshot: MachineInvariantSnapshot<D>) => boolean;
    };

type TraitInvariantEntry<D extends AnyDefinition> = (snapshot: TraitRuleSnapshot<D>) => boolean;

type SubroutineInvariantEntry<D extends AnyDefinition> =
  | ((snapshot: SubroutineRuleSnapshot<D>) => boolean)
  | {
      readonly in: StateToken<SafeStatePath<D>, Parts<D>["Id"], SafeLeaf<D>>;
      readonly check: (snapshot: SubroutineRuleSnapshot<D>) => boolean;
    };

/**
 * Result object expected from a machine `.rules(...)` or `rules(D, ...)` callback.
 */
export type MachineRulesResult<
  D extends AnyDefinition,
  I extends string = never,
  T extends string = never,
> = {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted invariants section declares no invariants
  readonly invariants?: { readonly [K in I]: MachineInvariantEntry<D> };
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted turns section declares no turns rules
  readonly turns?: {
    readonly [K in T]: K extends NoInfer<I>
      ? { readonly "~error": "a rule name is used twice" }
      : TurnCheck<MachineTurnBefore<D>, MachineTurnAfter<D>, Parts<D>["Id"]>;
  };
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted terminals list declares no terminal states
  readonly terminals?: ReadonlyArray<StateToken<SafeStatePath<D>, Parts<D>["Id"], SafeLeaf<D>>>;
};

/**
 * Reusable rules build created by `rules(source, build)`, typed to one definition `D` and its
 * rule name union `N`.
 */
export type RulesBuild<D extends AnyDefinition, N extends string = never> = Branded<"rules"> & {
  readonly "~subject": D["id"];
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- phantom key preserving rule names without runtime cost
  readonly "~rules"?: N;
};

/**
 * Result object expected from a trait or subroutine `.rules(...)` callback.
 */
export type FragmentRulesResult<
  X extends FragmentDecl,
  I extends string = never,
  T extends string = never,
> = X["kind"] extends "trait"
  ? {
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted invariants section declares no invariants
      readonly invariants?: { readonly [K in I]: TraitInvariantEntry<X["definition"]> };
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted turns section declares no turns rules
      readonly turns?: {
        readonly [K in T]: K extends NoInfer<I>
          ? { readonly "~error": "a rule name is used twice" }
          : TurnCheck<
              TraitRuleSnapshot<X["definition"]>,
              TraitRuleSnapshot<X["definition"]>,
              Parts<X["definition"]>["Id"]
            >;
      };
    }
  : {
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted invariants section declares no invariants
      readonly invariants?: { readonly [K in I]: SubroutineInvariantEntry<X["definition"]> };
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted turns section declares no turns rules
      readonly turns?: {
        readonly [K in T]: K extends NoInfer<I>
          ? { readonly "~error": "a rule name is used twice" }
          : TurnCheck<
              SubroutineRuleSnapshot<X["definition"]>,
              SubroutineRuleSnapshot<X["definition"]>,
              Parts<X["definition"]>["Id"]
            >;
      };
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted terminals list declares no terminal states
      readonly terminals?: ReadonlyArray<
        StateToken<
          SafeStatePath<X["definition"]>,
          Parts<X["definition"]>["Id"],
          SafeLeaf<X["definition"]>
        >
      >;
    };

type OwnRuleIdsOf<Id extends string, RulesMap> = RulesMap extends (...args: never[]) => unknown
  ? `${Id}.${string}`
  : [keyof RulesMap & string] extends [never]
    ? `${Id}.${string}`
    : `${Id}.${keyof RulesMap & string}`;

type FragRuleIdsRec<F, Depth extends ReadonlyArray<number>> = Depth["length"] extends 5
  ? never
  : F extends {
        readonly id: infer Id extends string;
        readonly rules: infer RulesMap;
        readonly "~fragment"?: infer X extends FragmentDecl;
      }
    ? | OwnRuleIdsOf<Id, RulesMap>
      | SlotRuleIdsRec<
          SlotsOf<Parts<X["definition"]>["Tree"], Parts<X["definition"]>["Traits"]>,
          [...Depth, 0]
        >
    : never;

// FLOW_STATE_ALLOW_UNKNOWN: erased placement fields when matching generic Placement slots.
type SlotRuleIdsRec<Slots, Depth extends ReadonlyArray<number>> = {
  readonly [K in keyof Slots]: Slots[K] extends Placement<infer F, unknown, unknown>
    ? FragRuleIdsRec<F, Depth>
    : FragRuleIdsRec<Slots[K], Depth>;
}[keyof Slots];

/**
 * Extracts every rule token ID string owned by a machine or its recursively placed fragments (depth
 * limit 5). Bare or widened machines allow any `${Id}.${string}` rule token for that definition ID.
 */
export type RuleIdsInMachine<M> = M extends {
  readonly definition: infer D extends AnyDefinition;
  readonly rules: infer RulesMap;
}
  ? Erased<D> extends true
    ? string
    : | OwnRuleIdsOf<D["id"], RulesMap>
      | SlotRuleIdsRec<SlotsOf<Parts<D>["Tree"], Parts<D>["Traits"]>, readonly [0]>
  : never;

/**
 * Extracts every rule token ID string owned by a fragment or its recursively placed sub-fragments.
 */
export type RuleIdsInFragment<F> = FragRuleIdsRec<F, readonly []>;

// FLOW_STATE_ALLOW_UNKNOWN: raw callback signature preserved for runtime evaluation after door check.
export type RawBuildFn = (tokens: Values) => unknown;

export type RuleSourceIdentity = (...args: ReadonlyArray<never>) => unknown;

export type RulesBuildInternals = {
  readonly owner: symbol;
  readonly id: string;
  readonly buildFn: RawBuildFn;
  readonly identity: RuleSourceIdentity;
};

const RULE_SOURCE_META = new WeakMap<Compiled, { readonly source: RuleSourceIdentity }>();

/**
 * Records a machine's rule-builder identity on a compiled machine or fragment so `storyCompiled`
 * distinguishes differing rule builds of the same definition ID.
 */
export const recordRuleSource = (compiled: Compiled, source: RuleSourceIdentity) => {
  RULE_SOURCE_META.set(compiled, { source });
};

/**
 * Compares two `Compiled` builds of one definition ID for rule equality.
 */
export const compiledRulesEqual = (left: Compiled, right: Compiled) => {
  if (Option.isNone(left.rules) && Option.isNone(right.rules)) return true;

  if (Option.isNone(left.rules) || Option.isNone(right.rules)) return false;

  if (left === right) return true;

  const leftMeta = RULE_SOURCE_META.get(left);
  const rightMeta = RULE_SOURCE_META.get(right);

  if (leftMeta !== undefined && rightMeta !== undefined)
    return leftMeta.source === rightMeta.source;

  return false;
};

const readStringId = (
  // FLOW_STATE_ALLOW_UNKNOWN: inspects runtime id field on validated Definition/Machine.
  value: unknown,
) => (Predicate.hasProperty(value, "id") && Predicate.isString(value.id) ? value.id : "");

const resolveSource = (
  // FLOW_STATE_ALLOW_UNKNOWN: accepts Definition or Machine at the public door.
  source: unknown,
) => {
  const defCard = madeOf("definition")(source, ["source"]);

  if (Result.isSuccess(defCard)) return { owner: defCard.success.owner, id: readStringId(source) };

  const mCard = madeOf("machine")(source, ["source"]);

  if (Result.isFailure(mCard)) return raise(flowError([mCard.failure]));

  const innerDef = Predicate.hasProperty(source, "definition") ? source.definition : undefined;
  const defCard2 = madeOf("definition")(innerDef, ["source"]);

  if (Result.isFailure(defCard2)) return raise(flowError([defCard2.failure]));

  return { owner: defCard2.success.owner, id: readStringId(innerDef) };
};

/**
 * Converts a validated callback function into an opaque callable `RawBuildFn` slot runner.
 */
// FLOW_STATE_ALLOW_UNKNOWN: converts a validated plain callback into its RawBuildFn signature cleanly.
export const toRawBuildFn = (fn: RuleSourceIdentity) => slot<RawBuildFn>("rules.build", fn).run;

const buildSharedRules = (
  // FLOW_STATE_ALLOW_UNKNOWN: accepts Definition or Machine at the public door.
  source: unknown,
  // FLOW_STATE_ALLOW_UNKNOWN: callback verified by isPlainCallback below.
  build: unknown,
) => {
  const resolved = resolveSource(source);

  if (Predicate.isFunction(build)) {
    const probed = probeMade(build);

    if (Result.isFailure(probed)) {
      return raise(
        flowErrorOf(
          [{ code: "Defect", path: ["build"], details: { reason: "ReadThrew" } }],
          probed.failure,
        ),
      );
    }
  }

  if (!isPlainCallback(build))
    return raise(flowError([invalid(["build"], "WrongKind", { about: "rules" })]));

  return made("rules", resolved.owner, { "~subject": resolved.id }, {
    owner: resolved.owner,
    id: resolved.id,
    buildFn: toRawBuildFn(build),
    identity: build,
  } satisfies RulesBuildInternals);
};

/**
 * Builds typed, reusable rules bound to one `Definition` or `Machine`, attachable via `.rules(shared)`.
 *
 * **When to use**
 *
 * Extract rule definitions shared across several machines constructed from one definition so each
 * machine reports identical rules without duplication (`RulesDiffer` stays satisfied).
 *
 * **Gotchas**
 *
 * - Attaching the resulting build to a machine of any other definition fails type checking and
 *   produces `RulesWrongSubject` at construction.
 */
export const rules = door<{
  <D extends AnyDefinition, const I extends string = never, const T extends string = never>(
    source: D,
    build: (tokens: MachineRuleTokens<D>) => MachineRulesResult<D, I, T>,
  ): RulesBuild<D, I | T>;
  <D extends AnyDefinition, const I extends string = never, const T extends string = never>(
    source: Branded<"machine"> & { readonly definition: D },
    build: (tokens: MachineRuleTokens<D>) => MachineRulesResult<D, I, T>,
  ): RulesBuild<D, I | T>;
}>("rules", buildSharedRules);

/**
 * Reads shared-rules internals from a made `"rules"` build, or `Option.none()` for an inline build.
 */
// FLOW_STATE_ALLOW_UNKNOWN: inspects candidate shared build before rule compilation.
export const readSharedRulesInternals = (value: unknown, path: ReadonlyArray<string | number>) =>
  Result.getSuccess(madeOf<RulesBuildInternals>("rules")(value, path));

/**
 * Builds the `machine.rules` / `fragment.rules` token map `{ [Name]: RuleToken }` from a
 * validated list of rule names and the definition's `id` and `owner`.
 */
// RETURN_TYPE: dynamic dictionary preserves exact RuleToken value contract for runtime face assembly.
export const ruleTokensMap = (
  owner: symbol,
  id: string,
  names: ReadonlyArray<string>,
): Readonly<Record<string, RuleToken>> =>
  Object.fromEntries(
    names.map((name) => {
      const ruleId = `${id}.${name}`;

      return [name, made("rule", owner, { "~rule": ruleId }, { id: ruleId })];
    }),
  );

/**
 * Reads a `RuleToken`'s string rule ID (`"<DefId>.<RuleName>"`), or `Option.none()` for anything
 * else.
 */
// FLOW_STATE_ALLOW_UNKNOWN: inspects a token or loose value passed to Story `.rules(...)`.
export const ruleIdOfToken = (value: unknown) => {
  const card = madeOf("rule")(value, []);

  if (
    Result.isSuccess(card) &&
    Predicate.hasProperty(value, "~rule") &&
    Predicate.isString(value["~rule"]) &&
    value["~rule"].length > 0
  ) {
    return Option.some(value["~rule"]);
  }

  return Option.none<string>();
};

/**
 * Reads the declared memory field names on a definition so rule snapshots can restore private
 * fields during Story verdict judging.
 */
export const memoryFieldsOf = (definition: AnyDefinition) =>
  Object.keys(declarationOf(definition).memory);

type SlotFragmentOf<Pl> =
  Pl extends Branded<"placement">
    ? Exclude<Pl[Extract<"~placed", keyof Pl>], undefined> extends { readonly fragment: infer F }
      ? F
      : never
    : Pl;

type TokenIdsInMap<R, Id extends string> = R extends (arg: never) => unknown
  ? string extends Id
    ? never
    : `${Id}.${string}`
  : { readonly [K in keyof R]: R[K] extends RuleToken<infer RuleId> ? RuleId : never }[keyof R];

type DeclInFragment<F> = F extends { readonly "~fragment"?: infer X }
  ? Exclude<X, undefined> extends FragmentDecl
    ? Exclude<X, undefined>
    : never
  : never;

type ErasedSlotsOf<D extends AnyDefinition> = string extends D["id"]
  ? true
  : string extends keyof Parts<D>["Traits"]
    ? true
    : false;

/**
 * Rule identifier union declared on placed fragments anywhere inside a `Definition`'s slot tree
 * at any depth.
 */
export type RuleIdsOfDefinition<D> = [D] extends [never]
  ? never
  : D extends AnyDefinition
    ? ErasedSlotsOf<D> extends true
      ? never
      : SlotsOf<Parts<D>["Tree"], Parts<D>["Traits"]> extends infer Slots
        ? { readonly [S in keyof Slots]: RuleIdsOfFragment<SlotFragmentOf<Slots[S]>> }[keyof Slots]
        : never
    : never;

/**
 * Rule identifier union owned by a `Fragment` (`Trait` or `Subroutine`) plus any fragments it places
 * recursively at any depth.
 */
export type RuleIdsOfFragment<F> = [F] extends [never]
  ? never
  : F extends { readonly rules: infer R }
    ? DeclInFragment<F> extends infer Decl extends FragmentDecl
      ? TokenIdsInMap<R, Decl["definition"]["id"]> | RuleIdsOfDefinition<Decl["definition"]>
      : never
    : never;

/**
 * Rule identifier union owned by a `Machine` plus any fragments it places recursively at any depth.
 */
export type RuleIdsOfMachine<M> = M extends Branded<"machine"> & {
  readonly definition: infer D extends AnyDefinition;
  readonly rules: infer R;
}
  ? TokenIdsInMap<R, D["id"]> | RuleIdsOfDefinition<D>
  : never;
