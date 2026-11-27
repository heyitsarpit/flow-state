import { Option, Predicate, Result } from "effect";
import { checkName } from "./construction.ts";
import type { Values } from "./core/compiled.ts";
import { isPlainCallback, lift, probeMade, type ReadFailure } from "./core/intake.ts";
import type { AnyDefinition } from "./definition.ts";
import { type Finding, invalid } from "./error.ts";
import { slot } from "./handles.ts";
import { made, madeOf } from "./made.ts";
import {
  type RawBuildFn,
  readSharedRulesInternals,
  type RuleSourceIdentity,
  toRawBuildFn,
} from "./rules.ts";
import type { TokenInternals } from "./state-tokens.ts";

export type RawTurnSpec = {
  // FLOW_STATE_ALLOW_UNKNOWN: raw object captured from turn(...) and validated during rule compilation.
  readonly [key: string]: unknown;
};

export type Findings = readonly [Finding, ...Array<Finding>];

export type BuildEvaluation =
  | {
      readonly ok: false;
      readonly findings: Findings;
      // FLOW_STATE_ALLOW_UNKNOWN: thrown defect cause kept whole beside its finding.
      readonly cause: Option.Option<unknown>;
    }
  | { readonly ok: true; readonly rawResult: Values; readonly identity: RuleSourceIdentity };

export const RAW_TURNS = new WeakMap<Values, RawTurnSpec>();
const TURN_READ_FAILURES = new WeakMap<RawTurnSpec, ReadFailure>();
const INVALID_TURN_SPECS = new WeakSet<RawTurnSpec>();
export const TOP_KEYS_WITH_TERMINALS = new Set(["invariants", "turns", "terminals"]);
export const TOP_KEYS_TRAIT = new Set(["invariants", "turns"]);
export const RULE_OBJ_KEYS = new Set(["in", "check"]);
export const TURN_OBJ_KEYS = new Set(["on", "check"]);
const RESERVED_RULE_NAMES = new Set(["constructor", "rules", "__proto__"]);

// RETURN_TYPE: type guard narrowing unknown authored objects to plain records before reading keys.
export const isPlainRecord = (
  // FLOW_STATE_ALLOW_UNKNOWN: authored rule object validated before trusting keys.
  value: unknown,
): value is Values => {
  if (!Predicate.isObject(value) || Array.isArray(value)) return false;

  // FLOW_STATE_ALLOW_UNKNOWN: compare authored object prototype by identity only.
  const proto: unknown = Object.getPrototypeOf(value);

  return proto === Object.prototype || proto === null;
};

export const readFailureOfSpec = (spec: RawTurnSpec) =>
  Option.fromUndefinedOr(TURN_READ_FAILURES.get(spec));

export const isInvalidTurnSpec = (spec: RawTurnSpec) => INVALID_TURN_SPECS.has(spec);

// FLOW_STATE_ALLOW_UNKNOWN: runtime descriptor handed to .rules(...) from turn({...}).
const turnFn = (spec: unknown) => {
  const token = made("rule", Symbol("flow-state/turn-rule"), { "~rule": "" }, {});
  const lifted = lift(spec, []);

  if (Result.isFailure(lifted)) {
    const failedSpec: RawTurnSpec = {};

    TURN_READ_FAILURES.set(failedSpec, lifted.failure);
    RAW_TURNS.set(token, failedSpec);

    return token;
  }

  if (lifted.success.cycles.length > 0 || !isPlainRecord(lifted.success.value)) {
    const badSpec: RawTurnSpec = {};

    INVALID_TURN_SPECS.add(badSpec);
    RAW_TURNS.set(token, badSpec);

    return token;
  }

  RAW_TURNS.set(token, lifted.success.value);

  return token;
};

export const toCheckFn = (fn: RuleSourceIdentity) =>
  slot<(input: Values) => boolean>("rules.check", fn).run;

export const readPlainCallback = (
  // FLOW_STATE_ALLOW_UNKNOWN: raw callback checked without collapsing Proxy `in` traps to WrongKind.
  value: unknown,
  path: ReadonlyArray<string | number>,
  about: "rule" | "rules",
  findings: Array<Finding>,
  // FLOW_STATE_ALLOW_UNKNOWN: thrown defects kept whole until Construction.Refused.
  causes: Array<unknown>,
) => {
  if (Predicate.isFunction(value)) {
    const probed = probeMade(value);

    if (Result.isFailure(probed)) {
      findings.push({ code: "Defect", path, details: { reason: "ReadThrew" } });
      causes.push(probed.failure);

      return Option.none<RuleSourceIdentity>();
    }
  }

  if (!isPlainCallback(value)) {
    findings.push(invalid(path, "WrongKind", { about }));

    return Option.none<RuleSourceIdentity>();
  }

  return Option.some(value);
};

export const validateRuleName = (
  name: string,
  path: ReadonlyArray<string | number>,
  findings: Array<Finding>,
) => {
  if (RESERVED_RULE_NAMES.has(name)) {
    findings.push(invalid(path, "InvalidName", { name, other: "reserved" }));

    return;
  }

  findings.push(...checkName(name, path));
};

export const readStateToken = (
  // FLOW_STATE_ALLOW_UNKNOWN: raw authored state token checked for ownership and path.
  value: unknown,
  owner: symbol,
  path: ReadonlyArray<string | number>,
  findings: Array<Finding>,
) => {
  const card = madeOf<TokenInternals>("state")(value, path);

  if (Result.isFailure(card)) {
    findings.push(card.failure);

    return Option.none<string>();
  }

  if (card.success.owner !== owner) {
    findings.push(invalid(path, "ForeignToken", {}));

    return Option.none<string>();
  }

  return Option.some(card.success.internals.path);
};

export const readEventToken = (
  // FLOW_STATE_ALLOW_UNKNOWN: raw authored event token checked for ownership and tag.
  value: unknown,
  owner: symbol,
  path: ReadonlyArray<string | number>,
  findings: Array<Finding>,
) => {
  const card = madeOf("event")(value, path);

  if (Result.isFailure(card)) {
    findings.push(card.failure);

    return Option.none<string>();
  }

  if (card.success.owner !== owner) {
    findings.push(invalid(path, "ForeignToken", {}));

    return Option.none<string>();
  }

  const tag = Predicate.hasProperty(value, "tag") && Predicate.isString(value.tag) ? value.tag : "";

  if (tag.length === 0) {
    findings.push(invalid(path, "WrongKind", { about: "rule" }));

    return Option.none<string>();
  }

  return Option.some(tag);
};

export const rejectUnknownRuleKeys = (
  entry: Values,
  allowed: ReadonlySet<string>,
  entryPath: ReadonlyArray<string | number>,
  findings: Array<Finding>,
) => {
  for (const key of Object.keys(entry)) {
    if (!allowed.has(key))
      findings.push(invalid([...entryPath, key], "UnknownField", { about: "rule" }));
  }
};

export const readCheckCallback = (
  // FLOW_STATE_ALLOW_UNKNOWN: raw `check` callback field on an invariant or turn object.
  value: unknown,
  entryPath: ReadonlyArray<string | number>,
  findings: Array<Finding>,
  // FLOW_STATE_ALLOW_UNKNOWN: thrown Proxy traps kept whole as construction defect causes.
  causes: Array<unknown>,
) => {
  if (value === undefined) {
    findings.push(invalid([...entryPath, "check"], "MissingField", { about: "rule" }));

    return Option.none<RuleSourceIdentity>();
  }

  return readPlainCallback(value, [...entryPath, "check"], "rule", findings, causes);
};

// RETURN_TYPE: preserves non-empty tuple invariant checked before return.
export const nonEmptyFindings = (findings: ReadonlyArray<Finding>): Findings => {
  const [first, ...rest] = findings;

  return first === undefined ? [invalid([], "WrongKind", { about: "rules" })] : [first, ...rest];
};

// RETURN_TYPE: unified evaluation outcome without Result error variance conflicts.
export const evaluateBuild = (
  kind: "machine" | "trait" | "subroutine",
  definition: AnyDefinition,
  owner: symbol,
  // FLOW_STATE_ALLOW_UNKNOWN: raw argument passed to `.rules(build)` checked here.
  rawBuild: unknown,
): BuildEvaluation => {
  const id = definition.id;
  const shared = readSharedRulesInternals(rawBuild, [id, "rules"]);
  let buildFn: RawBuildFn;
  let identity: RuleSourceIdentity;

  if (Option.isSome(shared)) {
    if (shared.value.owner !== owner || shared.value.internals.id !== id) {
      return {
        ok: false,
        findings: [
          invalid([id, "rules"], "RulesWrongSubject", {
            name: id,
            other: shared.value.internals.id,
          }),
        ],
        cause: Option.none(),
      };
    }

    buildFn = shared.value.internals.buildFn;
    identity = shared.value.internals.identity;
  } else {
    const localFindings: Array<Finding> = [];
    // FLOW_STATE_ALLOW_UNKNOWN: captures Proxy `in` trap failures thrown by `probeMade`.
    const localCauses: Array<unknown> = [];
    const cbOpt = readPlainCallback(rawBuild, [id, "rules"], "rules", localFindings, localCauses);

    if (Option.isNone(cbOpt)) {
      return {
        ok: false,
        findings: nonEmptyFindings(localFindings),
        cause: Option.fromUndefinedOr(localCauses[0]),
      };
    }

    buildFn = toRawBuildFn(cbOpt.value);
    identity = cbOpt.value;
  }

  const tokens: Values =
    kind === "trait"
      ? { E: definition.E, turn: turnFn }
      : { S: definition.S, E: definition.E, turn: turnFn };

  const evaluated = Result.try({
    try: () => buildFn(tokens),
    // FLOW_STATE_ALLOW_UNKNOWN: what the user rules builder threw, kept whole as cause.
    catch: (thrown: unknown) => thrown,
  });

  if (Result.isFailure(evaluated)) {
    return {
      ok: false,
      findings: [{ code: "Defect", path: [id, "rules"], details: { reason: "BodyThrew" } }],
      cause: Option.some(evaluated.failure),
    };
  }

  const lifted = lift(evaluated.success, [id, "rules"]);

  if (Result.isFailure(lifted)) {
    return {
      ok: false,
      findings: [lifted.failure.finding],
      cause: Option.some(lifted.failure.thrown),
    };
  }

  const [firstCycle] = lifted.success.cycles;

  if (firstCycle !== undefined) {
    return {
      ok: false,
      findings: [invalid(firstCycle, "WrongKind", { about: "rules" })],
      cause: Option.none(),
    };
  }

  if (!isPlainRecord(lifted.success.value)) {
    return {
      ok: false,
      findings: [invalid([id, "rules"], "WrongKind", { about: "rules" })],
      cause: Option.none(),
    };
  }

  return { ok: true, rawResult: lifted.success.value, identity };
};
