import { Option } from "effect";
import type { Compiled, CompiledRules } from "../../core/compiled.ts";
import type { AnyDefinition } from "../../definition.ts";
import { entry } from "../../entry.ts";
import type { StoryRun } from "./run.ts";

/**
 * Coverage count and status for one exercised rule placement across one or more runs.
 */
export type RuleCoverageEntry = {
  readonly rule: string;
  readonly at: string;
  readonly seen: number;
  readonly status: "checked" | "expected";
};

/**
 * Unseen rule entry naming the placement and why no check ran for it.
 */
export type RuleCoverageUnseen = {
  readonly rule: string;
  readonly at: string;
  readonly reason: string;
};

/**
 * Aggregated declared-rule coverage across a set of {@link StoryRun} values.
 */
export type RuleCoverage = {
  readonly exercised: number;
  readonly total: number;
  readonly entries: ReadonlyArray<RuleCoverageEntry>;
  readonly unseen: ReadonlyArray<RuleCoverageUnseen>;
  readonly off: ReadonlyArray<string>;
  readonly noRules: ReadonlyArray<string>;
};

/**
 * Declared rule entry within one compiled subject placement (`machine` or `machine/slot`).
 */
export type DeclaredRuleSlot = {
  readonly ruleId: string;
  readonly at: string;
  readonly kind: "invariant" | "turn";
  readonly state: Option.Option<string>;
  readonly event: Option.Option<string>;
  readonly isSlot: boolean;
};

/**
 * Per-run rule metadata stored silently for `verdictOf` and `ruleCoverage`.
 */
export type RunRuleSummary = {
  readonly machines: ReadonlyMap<string, Compiled>;
  readonly rulesById: ReadonlyMap<string, CompiledRules>;
  readonly declared: ReadonlyArray<DeclaredRuleSlot>;
  readonly noRules: ReadonlyArray<string>;
  readonly checked: ReadonlyMap<string, number>;
  readonly placed: ReadonlySet<string>;
  readonly expectedIds: ReadonlySet<string>;
  readonly offIds: ReadonlySet<string>;
  readonly allOff: boolean;
};

const runSummaries = new WeakMap<StoryRun<never, AnyDefinition, unknown>, RunRuleSummary>();
const syntheticHosts = new WeakSet<Compiled>();

/**
 * Marks a stand-in wrapper machine compiled by `Story.fragment` so coverage treats its slot as a
 * primary standalone subject rather than a nested host placement.
 */
export const markSyntheticFragmentHost = (compiled: Compiled) => {
  syntheticHosts.add(compiled);
};

/**
 * Associates internal rule-evaluation metadata with a finished {@link StoryRun}.
 */
export const attachRunRuleSummary = (
  // FLOW_STATE_ALLOW_UNKNOWN: StoryRun checkpoints vary per Story while sharing rule metadata.
  run: StoryRun<never, AnyDefinition, unknown>,
  summary: RunRuleSummary,
) => {
  runSummaries.set(run, summary);

  return run;
};

const collectDeclaredFrom = (
  compiled: Compiled,
  at: string,
  isSlot: boolean,
  rulesById: ReadonlyMap<string, CompiledRules>,
  declared: Array<DeclaredRuleSlot>,
  noRules: Set<string>,
  syntheticHost: boolean,
) => {
  const rules = rulesById.get(compiled.id) ?? Option.getOrUndefined(compiled.rules);

  if (rules !== undefined) {
    for (const inv of rules.invariants) {
      declared.push({
        ruleId: inv.id,
        at,
        kind: "invariant",
        state: inv.state,
        event: Option.none(),
        isSlot,
      });
    }

    for (const trn of rules.turns) {
      declared.push({
        ruleId: trn.id,
        at,
        kind: "turn",
        state: Option.none(),
        event: trn.on,
        isSlot,
      });
    }
  } else if (!syntheticHost) {
    noRules.add(compiled.id);
  }

  for (const slot of compiled.slots) {
    collectDeclaredFrom(
      slot.fragment,
      `${at}/${slot.name}`,
      !syntheticHost,
      rulesById,
      declared,
      noRules,
      false,
    );
  }
};

/**
 * Extracts every declared invariant/turn placement and rule-free machine/fragment ID across a
 * compiled app table.
 */
export const collectDeclaredCoverage = (
  machines: ReadonlyMap<string, Compiled>,
  rulesById: ReadonlyMap<string, CompiledRules>,
) => {
  const declared: Array<DeclaredRuleSlot> = [];
  const noRules = new Set<string>();
  const seenAt = new Set<string>();

  for (const compiled of machines.values()) {
    const syntheticHost = syntheticHosts.has(compiled);

    if (seenAt.has(compiled.id)) continue;
    seenAt.add(compiled.id);

    collectDeclaredFrom(compiled, compiled.id, false, rulesById, declared, noRules, syntheticHost);
  }

  return {
    declared,
    noRules: [...noRules].toSorted(),
  };
};

const unseenReasonOf = (decl: DeclaredRuleSlot, placed: ReadonlySet<string>) => {
  if (decl.isSlot && !placed.has(decl.at)) return `UnplacedSlot: slot ${decl.at} was never placed`;

  if (decl.kind === "invariant" && Option.isSome(decl.state))
    return `UnseenState: state ${decl.state.value} was never active`;

  if (decl.kind === "turn" && Option.isSome(decl.event))
    return `UnseenTurn: event ${decl.event.value} never triggered a turn`;

  return `UnplacedActor: subject ${decl.at} had no active turns or publications`;
};

type CoverageAcc = {
  readonly declaredByKey: Map<string, DeclaredRuleSlot>;
  readonly seenCounts: Map<string, number>;
  readonly placedSet: Set<string>;
  readonly expectedSet: Set<string>;
  readonly offSeen: Set<string>;
  readonly activeRunCount: Map<string, number>;
  readonly noRulesSet: Set<string>;
};

const foldDeclaredInto = (acc: CoverageAcc, summary: RunRuleSummary) => {
  for (const decl of summary.declared) {
    const key = `${decl.at}\0${decl.ruleId}`;

    if (!acc.declaredByKey.has(key)) acc.declaredByKey.set(key, decl);

    if (!summary.allOff && !summary.offIds.has(decl.ruleId)) {
      acc.activeRunCount.set(key, (acc.activeRunCount.get(key) ?? 0) + 1);
    }
  }
};

const foldSummaryInto = (acc: CoverageAcc, summary: RunRuleSummary) => {
  for (const id of summary.noRules) acc.noRulesSet.add(id);

  for (const at of summary.placed) acc.placedSet.add(at);

  for (const offId of summary.offIds) acc.offSeen.add(offId);

  for (const expId of summary.expectedIds) acc.expectedSet.add(expId);

  for (const [obsKey, count] of summary.checked) {
    acc.seenCounts.set(obsKey, (acc.seenCounts.get(obsKey) ?? 0) + count);
  }

  foldDeclaredInto(acc, summary);
};

const classifyOneDeclared = (
  key: string,
  decl: DeclaredRuleSlot,
  acc: CoverageAcc,
  entries: Array<RuleCoverageEntry>,
  unseen: Array<RuleCoverageUnseen>,
  offOnly: Array<string>,
) => {
  const seen = acc.seenCounts.get(key) ?? 0;

  if ((acc.activeRunCount.get(key) ?? 0) === 0 && seen === 0) {
    offOnly.push(decl.ruleId);

    return;
  }

  if (seen > 0) {
    entries.push({
      rule: decl.ruleId,
      at: decl.at,
      seen,
      status: acc.expectedSet.has(decl.ruleId) ? "expected" : "checked",
    });

    return;
  }

  unseen.push({
    rule: decl.ruleId,
    at: decl.at,
    reason: unseenReasonOf(decl, acc.placedSet),
  });
};

const classifyEntries = (acc: CoverageAcc) => {
  const entries: Array<RuleCoverageEntry> = [];
  const unseen: Array<RuleCoverageUnseen> = [];
  const offOnly: Array<string> = [];

  for (const [key, decl] of acc.declaredByKey) {
    classifyOneDeclared(key, decl, acc, entries, unseen, offOnly);
  }

  for (const offId of acc.offSeen) {
    if (
      !offOnly.includes(offId) &&
      !entries.some((e) => e.rule === offId) &&
      !unseen.some((u) => u.rule === offId)
    ) {
      offOnly.push(offId);
    }
  }

  return { entries, unseen, offOnly };
};

/**
 * Summarizes declared rule coverage across a list of finished Story runs: exercised count, total
 * active rules, per-placement observation counts, unseen reasons, silenced rules, and rule-free
 * subjects.
 *
 * **When to use**
 *
 * Pass the list of `StoryRun` values from a suite to check that declared machine and fragment
 * rules were exercised across runs and to inspect unseen states, events, or unplaced fragment
 * slots.
 */
export const ruleCoverage = entry(
  "ruleCoverage",
  // RETURN_TYPE: explicit RuleCoverage keeps the stable exported object contract pinned by tests.
  (runs: ReadonlyArray<StoryRun<never, AnyDefinition, unknown>>): RuleCoverage => {
    const acc: CoverageAcc = {
      declaredByKey: new Map(),
      seenCounts: new Map(),
      placedSet: new Set(),
      expectedSet: new Set(),
      offSeen: new Set(),
      activeRunCount: new Map(),
      noRulesSet: new Set(),
    };

    for (const run of runs) {
      const summary = runSummaries.get(run);

      if (summary !== undefined) foldSummaryInto(acc, summary);
    }

    const { entries, unseen, offOnly } = classifyEntries(acc);

    return {
      exercised: entries.length,
      total: entries.length + unseen.length,
      entries,
      unseen,
      off: [...new Set(offOnly)].toSorted(),
      noRules: [...acc.noRulesSet].toSorted(),
    };
  },
);
