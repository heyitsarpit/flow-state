import { Option, Predicate } from "effect";
import { Construction } from "./compiled-of.ts";
import {
  evaluateBuild,
  type Findings,
  isInvalidTurnSpec,
  isPlainRecord,
  nonEmptyFindings,
  RAW_TURNS,
  type RawTurnSpec,
  readCheckCallback,
  readEventToken,
  readFailureOfSpec,
  readPlainCallback,
  readStateToken,
  rejectUnknownRuleKeys,
  RULE_OBJ_KEYS,
  toCheckFn,
  TOP_KEYS_TRAIT,
  TOP_KEYS_WITH_TERMINALS,
  TURN_OBJ_KEYS,
  validateRuleName,
} from "./compile-rules-decode.ts";
import type {
  CompiledInvariantRule,
  CompiledRules,
  CompiledTurnRule,
  Values,
} from "./core/compiled.ts";
import type { AnyDefinition } from "./definition.ts";
import { type Finding, invalid } from "./error.ts";
import { slot } from "./handles.ts";
import { recordRuleSource, type RuleSourceIdentity, ruleTokensMap } from "./rules.ts";

type CompiledRulesOutcome =
  | {
      readonly ok: true;
      readonly compiled: CompiledRules;
      readonly names: ReadonlyArray<string>;
      readonly identity: RuleSourceIdentity;
    }
  | {
      readonly ok: false;
      readonly findings: Findings;
      // FLOW_STATE_ALLOW_UNKNOWN: thrown defect cause kept whole beside its finding.
      readonly cause: Option.Option<unknown>;
    };

const compileOneInvariant = (
  kind: "machine" | "trait" | "subroutine",
  id: string,
  owner: symbol,
  name: string,
  entry: Values,
  findings: Array<Finding>,
  // FLOW_STATE_ALLOW_UNKNOWN: thrown defects kept whole until Construction.Refused.
  causes: Array<unknown>,
) => {
  const entryPath = [id, "rules", "invariants", name];

  if (kind === "trait") {
    const keys = Object.keys(entry);

    if (keys.length === 0) {
      findings.push(invalid(entryPath, "WrongKind", { about: "rule" }));
    } else {
      for (const key of keys) {
        findings.push(invalid([...entryPath, key], "UnknownField", { about: "rule" }));
      }
    }

    return Option.none<CompiledInvariantRule>();
  }

  rejectUnknownRuleKeys(entry, RULE_OBJ_KEYS, entryPath, findings);

  const stateOpt =
    entry.in === undefined
      ? (findings.push(invalid([...entryPath, "in"], "MissingField", { about: "rule" })),
        Option.none<string>())
      : readStateToken(entry.in, owner, [...entryPath, "in"], findings);

  const checkOpt = readCheckCallback(entry.check, entryPath, findings, causes);

  if (Option.isNone(stateOpt) || Option.isNone(checkOpt))
    return Option.none<CompiledInvariantRule>();

  return Option.some<CompiledInvariantRule>({
    id: `${id}.${name}`,
    name,
    state: stateOpt,
    check: slot<(input: Values) => boolean>(
      `rules.invariants.${name}.check`,
      toCheckFn(checkOpt.value),
    ),
  });
};

const compileInvariants = (
  kind: "machine" | "trait" | "subroutine",
  id: string,
  owner: symbol,
  // FLOW_STATE_ALLOW_UNKNOWN: raw `invariants` field checked for shape before compiling entries.
  raw: unknown,
  seenNames: Set<string>,
  findings: Array<Finding>,
  // FLOW_STATE_ALLOW_UNKNOWN: thrown defects kept whole until Construction.Refused.
  causes: Array<unknown>,
) => {
  if (raw === undefined) return [];

  if (!isPlainRecord(raw)) {
    findings.push(invalid([id, "rules", "invariants"], "WrongKind", { about: "rules" }));

    return [];
  }

  const out: Array<CompiledInvariantRule> = [];

  for (const [name, entry] of Object.entries(raw)) {
    const entryPath = [id, "rules", "invariants", name];
    validateRuleName(name, entryPath, findings);
    seenNames.add(name);

    if (Predicate.isFunction(entry)) {
      const checked = readPlainCallback(entry, entryPath, "rule", findings, causes);

      if (Option.isSome(checked)) {
        out.push({
          id: `${id}.${name}`,
          name,
          state: Option.none(),
          check: slot<(input: Values) => boolean>(
            `rules.invariants.${name}`,
            toCheckFn(checked.value),
          ),
        });
      }
    } else if (isPlainRecord(entry)) {
      const compiled = compileOneInvariant(kind, id, owner, name, entry, findings, causes);

      if (Option.isSome(compiled)) out.push(compiled.value);
    } else {
      findings.push(invalid(entryPath, "WrongKind", { about: "rule" }));
    }
  }

  return out;
};

const compileOneTurnDescriptor = (
  id: string,
  owner: symbol,
  name: string,
  spec: RawTurnSpec,
  findings: Array<Finding>,
  // FLOW_STATE_ALLOW_UNKNOWN: thrown defects kept whole until Construction.Refused.
  causes: Array<unknown>,
) => {
  const entryPath = [id, "rules", "turns", name];
  const readFailed = readFailureOfSpec(spec);

  if (Option.isSome(readFailed)) {
    findings.push({
      ...readFailed.value.finding,
      path: [...entryPath, ...readFailed.value.finding.path],
    });
    causes.push(readFailed.value.thrown);

    return Option.none<CompiledTurnRule>();
  }

  if (isInvalidTurnSpec(spec)) {
    findings.push(invalid(entryPath, "WrongKind", { about: "rule" }));

    return Option.none<CompiledTurnRule>();
  }

  rejectUnknownRuleKeys(spec, TURN_OBJ_KEYS, entryPath, findings);

  const onOpt =
    spec.on === undefined
      ? (findings.push(invalid([...entryPath, "on"], "MissingField", { about: "rule" })),
        Option.none<string>())
      : readEventToken(spec.on, owner, [...entryPath, "on"], findings);

  const checkOpt = readCheckCallback(spec.check, entryPath, findings, causes);

  if (Option.isNone(onOpt) || Option.isNone(checkOpt)) return Option.none<CompiledTurnRule>();

  return Option.some<CompiledTurnRule>({
    id: `${id}.${name}`,
    name,
    on: onOpt,
    check: slot<(input: Values) => boolean>(`rules.turns.${name}.check`, toCheckFn(checkOpt.value)),
  });
};

const compileOneTurnEntry = (
  id: string,
  owner: symbol,
  name: string,
  entryPath: ReadonlyArray<string | number>,
  // FLOW_STATE_ALLOW_UNKNOWN: raw entry inside `turns` record checked for function or descriptor shape.
  entry: unknown,
  findings: Array<Finding>,
  // FLOW_STATE_ALLOW_UNKNOWN: thrown defects kept whole until Construction.Refused.
  causes: Array<unknown>,
) => {
  if (Predicate.isFunction(entry)) {
    return Option.map(readPlainCallback(entry, entryPath, "rule", findings, causes), (cb) => ({
      id: `${id}.${name}`,
      name,
      on: Option.none<string>(),
      check: slot<(input: Values) => boolean>(`rules.turns.${name}`, toCheckFn(cb)),
    }));
  }

  const spec = Predicate.isObject(entry) ? RAW_TURNS.get(entry) : undefined;

  if (spec === undefined) {
    findings.push(invalid(entryPath, "WrongKind", { about: "rule" }));

    return Option.none<CompiledTurnRule>();
  }

  return compileOneTurnDescriptor(id, owner, name, spec, findings, causes);
};

const compileTurns = (
  id: string,
  owner: symbol,
  // FLOW_STATE_ALLOW_UNKNOWN: raw `turns` field checked for shape before compiling entries.
  raw: unknown,
  seenNames: Set<string>,
  findings: Array<Finding>,
  // FLOW_STATE_ALLOW_UNKNOWN: thrown defects kept whole until Construction.Refused.
  causes: Array<unknown>,
) => {
  if (raw === undefined) return [];

  if (!isPlainRecord(raw)) {
    findings.push(invalid([id, "rules", "turns"], "WrongKind", { about: "rules" }));

    return [];
  }

  const out: Array<CompiledTurnRule> = [];

  for (const [name, entry] of Object.entries(raw)) {
    const entryPath = [id, "rules", "turns", name];

    if (seenNames.has(name)) findings.push(invalid(entryPath, "RuleNameTwice", { name }));
    else {
      validateRuleName(name, entryPath, findings);
      seenNames.add(name);
    }

    const compiled = compileOneTurnEntry(id, owner, name, entryPath, entry, findings, causes);

    if (Option.isSome(compiled)) out.push(compiled.value);
  }

  return out;
};

const compileTerminals = (
  kind: "machine" | "trait" | "subroutine",
  id: string,
  owner: symbol,
  // FLOW_STATE_ALLOW_UNKNOWN: raw `terminals` field checked for shape before reading state tokens.
  raw: unknown,
  findings: Array<Finding>,
) => {
  if (kind === "trait" || raw === undefined) return [];

  if (!Array.isArray(raw)) {
    findings.push(invalid([id, "rules", "terminals"], "WrongKind", { about: "terminals" }));

    return [];
  }

  if (raw.length === 0) {
    findings.push(invalid([id, "rules", "terminals"], "MissingField", { about: "terminals" }));

    return [];
  }

  const out: Array<string> = [];
  const seen = new Map<string, number>();

  for (const [index, token] of raw.entries()) {
    const termPath = [id, "rules", "terminals", index];
    const stateOpt = readStateToken(token, owner, termPath, findings);

    if (Option.isNone(stateOpt)) continue;
    const statePath = stateOpt.value;
    const prev = seen.get(statePath);

    if (prev !== undefined) {
      findings.push(
        invalid(termPath, "DuplicateName", {
          about: "terminals",
          name: statePath,
          other: String(prev),
        }),
      );
    } else {
      seen.set(statePath, index);
      out.push(statePath);
    }
  }

  return out;
};

/**
 * Parses and validates one `.rules(build)` call for a machine, trait, or subroutine. Never throws
 * for configuration findings; returns structured findings for `Construction.Refused`.
 */
// RETURN_TYPE: discriminated outcome preserves exact non-empty findings tuple on refusal.
export const compileRules = (
  kind: "machine" | "trait" | "subroutine",
  definition: AnyDefinition,
  owner: symbol,
  // FLOW_STATE_ALLOW_UNKNOWN: raw argument passed to `.rules(build)` checked here.
  rawBuild: unknown,
): CompiledRulesOutcome => {
  const id = definition.id;
  const evaluated = evaluateBuild(kind, definition, owner, rawBuild);

  if (!evaluated.ok) return evaluated;
  const { rawResult, identity } = evaluated;
  const findings: Array<Finding> = [];
  const allowedTop = kind === "trait" ? TOP_KEYS_TRAIT : TOP_KEYS_WITH_TERMINALS;

  for (const key of Object.keys(rawResult)) {
    if (!allowedTop.has(key))
      findings.push(invalid([id, "rules", key], "UnknownField", { about: "rules" }));
  }

  const seenNames = new Set<string>();
  // FLOW_STATE_ALLOW_UNKNOWN: thrown defects kept whole until Construction.Refused.
  const causes: Array<unknown> = [];

  const compiledInvariants = compileInvariants(
    kind,
    id,
    owner,
    rawResult.invariants,
    seenNames,
    findings,
    causes,
  );

  const compiledTurns = compileTurns(id, owner, rawResult.turns, seenNames, findings, causes);
  const compiledTerminals = compileTerminals(kind, id, owner, rawResult.terminals, findings);

  if (
    findings.length === 0 &&
    compiledInvariants.length === 0 &&
    compiledTurns.length === 0 &&
    compiledTerminals.length === 0
  ) {
    findings.push(invalid([id, "rules"], "RulesEmpty", { name: id }));
  }

  if (findings.length > 0)
    return {
      ok: false,
      findings: nonEmptyFindings(findings),
      cause: Option.fromUndefinedOr(causes[0]),
    };

  return {
    ok: true,
    compiled: {
      kind,
      invariants: compiledInvariants,
      turns: compiledTurns,
      terminals: compiledTerminals,
    },
    names: [...seenNames],
    identity,
  };
};

/**
 * Attaches `.rules(build)` onto a machine's `Construction`, keeping `Refused` or `Blocked` states
 * intact and merging any rules findings without throwing.
 */
export const attachMachineRules = (
  base: Construction,
  definition: AnyDefinition,
  owner: symbol,
  // FLOW_STATE_ALLOW_UNKNOWN: raw `.rules(build)` argument validated by compileRules.
  rawBuild: unknown,
) =>
  Construction.$match(base, {
    Blocked: () => ({ construction: base, tokens: ruleTokensMap(owner, definition.id, []) }),
    Refused: ({ findings, cause }) => {
      const outcome = compileRules("machine", definition, owner, rawBuild);

      return outcome.ok
        ? { construction: base, tokens: ruleTokensMap(owner, definition.id, []) }
        : {
            construction: Construction.Refused({
              findings: [...findings, ...outcome.findings],
              cause: Option.orElse(cause, () => outcome.cause),
            }),
            tokens: ruleTokensMap(owner, definition.id, []),
          };
    },
    Built: ({ compiled }) => {
      const outcome = compileRules("machine", definition, owner, rawBuild);

      if (!outcome.ok) {
        return {
          construction: Construction.Refused({ findings: outcome.findings, cause: outcome.cause }),
          tokens: ruleTokensMap(owner, definition.id, []),
        };
      }

      const nextCompiled = { ...compiled, rules: Option.some(outcome.compiled) };
      recordRuleSource(nextCompiled, outcome.identity);

      return {
        construction: Construction.Built({ compiled: nextCompiled }),
        tokens: ruleTokensMap(owner, definition.id, outcome.names),
      };
    },
  });
