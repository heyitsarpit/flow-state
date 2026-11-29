import { storyMachinesOf } from "./named.ts";
import { Cause, Data, Option, Predicate, Result } from "effect";
import type { Compiled, CompiledRules } from "../../core/compiled.ts";
import type { Evidence } from "../../core/evidence.ts";
import { type TerminalProof, proveCompiledRules } from "../../core/rules-check.ts";
import { actorKey, sameActor } from "../../core/world.ts";
import { compiledOf } from "../../compiled-of.ts";
import type { AnyDefinition } from "../../definition.ts";
import { entry } from "../../entry.ts";
import { flowError, invalid, raise } from "../../error.ts";
import { compiledRulesEqual } from "../../rules.ts";
import { actorIdOf, type ActorRef, type App } from "../runtime.ts";
import { TraceRecord } from "../trace.ts";
import { besideRun, redactorOf } from "../trace-redact.ts";
import {
  attachRunRuleSummary,
  collectDeclaredCoverage,
  type DeclaredRuleSlot,
} from "./coverage.ts";
import { judgeMachineRules } from "./judge.ts";
import type { Cut, StoryRun, Subject } from "./run.ts";
import { DEFAULT_TAB, type TabOpen } from "./steps.ts";

/**
 * Built-in tooling rules judged automatically by {@link verdictOf} over a finished Story run.
 */
export type ToolingRule =
  | "UnusedWireRule"
  | "CleanupLeft"
  | "PromisePending"
  | "PublicationDrift"
  | "RuleThrew"
  | "TerminalLeft";

/**
 * Horizon reason describing why a generated run judged nothing or did not settle cleanly.
 */
export type Horizon = Data.TaggedEnum<{
  Pending: { pending: ReadonlyArray<string> };
  NoEvidence: {};
  Unshared: {};
  Arbitrary: { reason: string };
}>;

/**
 * Constructors and matchers for {@link Horizon}.
 */
export const Horizon = Data.taggedEnum<Horizon>();

/**
 * One broken rule reported by {@link verdictOf}.
 */
export type Broken<R extends string = string> = {
  readonly rule: R;
  readonly step: number;
  readonly tab: TabOpen;
  readonly at: string;
  readonly evidence: ReadonlyArray<TraceRecord>;
  readonly summary: string;
};

/**
 * Pre-built O(N) evidence index handed to each project run rule's `broken(run, index)`.
 */
export type RunIndex = {
  readonly byActor: ReadonlyMap<string, ReadonlyArray<Evidence>>;
  readonly byKind: ReadonlyMap<Evidence["_tag"], ReadonlyArray<Evidence>>;
};

/**
 * A project run rule judged over a finished run and its {@link RunIndex}.
 */
export type Rule<R extends string = string, Ds extends AnyDefinition = AnyDefinition> = {
  readonly rule: R;
  readonly broken: (run: StoryRun<never, Ds>, index: RunIndex) => ReadonlyArray<Broken<R>>;
};

/**
 * Expected failure entry passed inside `expectBroken` to narrow matching broken rules by optional
 * step, actor, or predicate.
 */
export type Expect<R extends string = string> = {
  readonly rule: R;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted step matches breaks at any step
  readonly step?: number;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted actor matches breaks on any actor
  readonly actor?: ActorRef;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted where accepts all matching breaks
  readonly where?: (b: Broken<R>) => boolean;
};

/**
 * Rule switching configuration supplied to {@link verdictOf} or Story `.rules(...)`.
 */
export type Switch<R extends string = string> = {
  readonly expectBroken: ReadonlyArray<Expect<R>>;
  readonly off: ReadonlyArray<R>;
};

/**
 * Final verdict computed by {@link verdictOf} for a finished Story run.
 */
export type Verdict<R extends string = string> = {
  readonly broken: ReadonlyArray<Broken<R>>;
  readonly neverBroke: ReadonlyArray<R>;
  readonly unfinished: Option.Option<"Turns" | "Settle">;
  readonly inconclusive: Option.Option<Horizon>;
};

/**
 * Static compilation record extracted by {@link storyCompiled} for one Story app subject.
 */
export type CompiledStory = {
  readonly machines: ReadonlyMap<string, Compiled>;
  readonly rulesById: ReadonlyMap<string, CompiledRules>;
  readonly terminalProofs: ReadonlyArray<TerminalProof>;
  readonly declared: ReadonlyArray<DeclaredRuleSlot>;
  readonly noRules: ReadonlyArray<string>;
};

/**
 * Uncleaned resource or overdue disposal issue captured at `finish` for `CleanupLeft`.
 */
export type LeftIssue = {
  readonly summary: string;
  readonly step: number;
  readonly tab: TabOpen;
  readonly evidence: ReadonlyArray<TraceRecord>;
};

/**
 * Snapshot publication memo drift detected between quiescent step slices for `PublicationDrift`.
 */
export type DriftIssue = {
  readonly summary: string;
  readonly step: number;
  readonly tab: TabOpen;
  readonly at: string;
  readonly evidence: ReadonlyArray<TraceRecord>;
};

/**
 * Internal tooling metadata attached to a finished {@link StoryRun}.
 */
export type RunToolingMeta = {
  readonly compiled: CompiledStory;
  readonly unused: ReadonlyArray<{
    readonly step: number;
    readonly tab: TabOpen;
    readonly summary: string;
    readonly at: string;
  }>;
  readonly left: ReadonlyArray<LeftIssue>;
  // A Promise still pending after the last step, which ended in the run's end drain.
  readonly pending: ReadonlyArray<LeftIssue>;
  readonly drifts: ReadonlyArray<DriftIssue>;
  readonly unfinished: Option.Option<"Turns" | "Settle">;
  readonly horizon: Option.Option<Horizon>;
};

type AnyStoryRun = Pick<
  StoryRun,
  "steps" | "evidence" | "tabs" | "trace" | "disposals" | "reports"
>;

const DEFAULT_TAB_OPEN: TabOpen = { name: DEFAULT_TAB.name, open: 1 };
const terminalProofMemo = new WeakMap<Compiled, ReadonlyArray<TerminalProof>>();
const compiledStoryMemo = new WeakMap<App, CompiledStory>();
const runToolingMeta = new WeakMap<AnyStoryRun, RunToolingMeta>();

const brokenActorMap = new WeakMap<Broken, { readonly machine: string; readonly name: string }>();

const proveMemoized = (compiled: Compiled) => {
  const known = terminalProofMemo.get(compiled);

  if (known !== undefined) return known;

  const proved = proveCompiledRules(compiled).terminalProofs;

  terminalProofMemo.set(compiled, proved);

  return proved;
};

const walkCompiled = (
  compiled: Compiled,
  seenRules: Map<string, Compiled>,
  rulesById: Map<string, CompiledRules>,
  visitedCompiled: Set<Compiled>,
) => {
  if (visitedCompiled.has(compiled)) return;
  visitedCompiled.add(compiled);

  const existing = seenRules.get(compiled.id);

  if (existing !== undefined) {
    if (!compiledRulesEqual(existing, compiled)) {
      return raise(
        flowError([invalid(["app", "rules", compiled.id], "RulesDiffer", { name: compiled.id })]),
      );
    }
  } else {
    seenRules.set(compiled.id, compiled);

    if (Option.isSome(compiled.rules)) rulesById.set(compiled.id, compiled.rules.value);
  }

  for (const slot of compiled.slots) {
    walkCompiled(slot.fragment, seenRules, rulesById, visitedCompiled);
  }
};

/**
 * Compiles every machine and placed fragment of a Story subject once, enforces per-definition
 * `RulesDiffer` consistency across all machines and fragments, and proves declared `terminals`
 * statically (memoized per compiled definition).
 */
export const storyCompiled = entry("storyCompiled", (subject: Subject) => {
  const cached = compiledStoryMemo.get(subject.config.app);

  const running = storyMachinesOf(subject.config.app);

  if (
    cached !== undefined &&
    running.every((m) => cached.machines.get(m.definition.id) === compiledOf(m))
  )
    return cached;

  const machines = new Map<string, Compiled>();
  const seenRules = new Map<string, Compiled>();
  const rulesById = new Map<string, CompiledRules>();
  const visitedCompiled = new Set<Compiled>();
  const terminalProofs: Array<TerminalProof> = [];
  const seenProofs = new Set<string>();

  for (const entryMachine of running) {
    const compiled = compiledOf(entryMachine);

    machines.set(compiled.id, compiled);
    walkCompiled(compiled, seenRules, rulesById, visitedCompiled);

    for (const proof of proveMemoized(compiled)) {
      const key = `${proof.machineId}\0${proof.terminal}\0${proof.offender}`;

      if (!seenProofs.has(key)) {
        seenProofs.add(key);
        terminalProofs.push(proof);
      }
    }
  }

  const { declared, noRules } = collectDeclaredCoverage(machines, rulesById);

  const built: CompiledStory = {
    machines,
    rulesById,
    terminalProofs,
    declared,
    noRules,
  };

  compiledStoryMemo.set(subject.config.app, built);

  return built;
});

/**
 * Associates internal verdict and cleanup metadata with a {@link StoryRun}.
 */
export const attachRunToolingMeta = (run: AnyStoryRun, meta: RunToolingMeta) => {
  runToolingMeta.set(run, meta);

  return run;
};

/**
 * Retrieves internal tooling metadata previously attached to a {@link StoryRun}.
 */
export const runToolingMetaOf = (run: AnyStoryRun) =>
  Option.fromUndefinedOr(runToolingMeta.get(run));

/**
 * Builds the O(N) {@link RunIndex} used by project run rules from a finished run's evidence.
 */
export const buildRunIndex = entry(
  "buildRunIndex",
  // RETURN_TYPE: explicit RunIndex guarantees readonly collection types across callers.
  (run: AnyStoryRun): RunIndex => {
    const byActor = new Map<string, Array<Evidence>>();
    const byKind = new Map<Evidence["_tag"], Array<Evidence>>();

    for (const ev of run.evidence) {
      const kindList = byKind.get(ev._tag) ?? [];

      kindList.push(ev);
      byKind.set(ev._tag, kindList);

      if ("actor" in ev && Predicate.isObject(ev.actor)) {
        const k = actorKey(ev.actor);
        const actorList = byActor.get(k) ?? [];

        actorList.push(ev);
        byActor.set(k, actorList);
      }
    }

    return { byActor, byKind };
  },
);

const declarationRanks = (rulesById: ReadonlyMap<string, CompiledRules>) => {
  const ranks = new Map<string, { readonly kindRank: number; readonly order: number }>();

  for (const rules of rulesById.values()) {
    for (const [idx, inv] of rules.invariants.entries()) {
      ranks.set(inv.id, { kindRank: 0, order: idx });
    }

    for (const [idx, trn] of rules.turns.entries()) {
      ranks.set(trn.id, { kindRank: 1, order: idx });
    }
  }

  return ranks;
};

const faultSummary = (fault: unknown) => {
  if (fault instanceof Error) return fault.message;

  if (Predicate.isString(fault)) return fault;

  return Cause.pretty(Cause.die(fault));
};

const recordActorMatch = (broken: Broken, wanted: ActorRef) => {
  const target = actorIdOf(wanted);
  const actor = brokenActorMap.get(broken);

  if (actor !== undefined) return sameActor(actor, target);

  for (const record of broken.evidence) {
    if (
      TraceRecord.$is("Runtime")(record) &&
      "actor" in record.evidence &&
      Predicate.isObject(record.evidence.actor) &&
      sameActor(record.evidence.actor, target)
    ) {
      return true;
    }
  }

  return broken.at.includes(target.name) && broken.at.includes(target.machine);
};

const evaluateExpectMatch = <R extends string>(broken: Broken<R>, expected: Expect<R>) => {
  if (broken.rule !== expected.rule) return Result.succeed(false);

  if (expected.step !== undefined && broken.step !== expected.step) return Result.succeed(false);

  if (expected.actor !== undefined && !recordActorMatch(broken, expected.actor))
    return Result.succeed(false);

  if (expected.where === undefined) return Result.succeed(true);

  const checkWhere = expected.where;

  return Result.try({
    try: () => checkWhere(broken),
    catch: (error) => ({
      rule: "RuleThrew",
      step: broken.step,
      tab: broken.tab,
      at: broken.at,
      evidence: broken.evidence,
      summary: `expectBroken.where for ${expected.rule} threw: ${faultSummary(error)}`,
    }),
  });
};

type NumberedBreak = { readonly item: Broken; readonly seq: number };

const pushBreak = (into: Array<NumberedBreak>, nextSeq: () => number, item: Broken) =>
  void into.push({ item, seq: nextSeq() });

const appendTerminalAndUnused = (
  meta: RunToolingMeta,
  run: StoryRun<never, AnyDefinition, unknown>,
  off: ReadonlySet<string>,
  into: Array<NumberedBreak>,
  nextSeq: () => number,
) => {
  for (const proof of meta.compiled.terminalProofs) {
    pushBreak(into, nextSeq, {
      rule: "TerminalLeft",
      step: 0,
      tab: DEFAULT_TAB_OPEN,
      at: proof.machineId,
      evidence: run.trace.events.slice(0, 1).map((e) => e.record),
      summary: `Terminal state ${proof.terminal} can be left via ${proof.offender}`,
    });
  }

  if (off.has("UnusedWireRule")) return;

  for (const u of meta.unused) {
    pushBreak(into, nextSeq, {
      rule: "UnusedWireRule",
      step: u.step,
      tab: u.tab,
      at: u.at,
      evidence: run.trace.events.filter((e) => e.step === u.step).map((e) => e.record),
      summary: u.summary,
    });
  }
};

const appendCleanupAndDrift = (
  meta: RunToolingMeta,
  off: ReadonlySet<string>,
  into: Array<NumberedBreak>,
  nextSeq: () => number,
) => {
  if (!off.has("CleanupLeft")) {
    const partialNote = Option.isSome(meta.unfinished) ? " [partial: unfinished run]" : "";

    for (const left of meta.left) {
      pushBreak(into, nextSeq, {
        rule: "CleanupLeft",
        step: left.step,
        tab: left.tab,
        at: "cleanup",
        evidence: left.evidence,
        summary: `${left.summary}${partialNote}`,
      });
    }
  }

  if (!off.has("PromisePending")) {
    for (const late of meta.pending) {
      pushBreak(into, nextSeq, {
        rule: "PromisePending",
        step: late.step,
        tab: late.tab,
        at: "end",
        evidence: late.evidence,
        summary: late.summary,
      });
    }
  }

  if (!off.has("PublicationDrift")) {
    for (const drift of meta.drifts) {
      pushBreak(into, nextSeq, {
        rule: "PublicationDrift",
        step: drift.step,
        tab: drift.tab,
        at: drift.at,
        evidence: drift.evidence,
        summary: drift.summary,
      });
    }
  }
};

const appendToolingBreaks = (
  maybeMeta: Option.Option<RunToolingMeta>,
  run: StoryRun,
  off: ReadonlySet<string>,
  into: Array<NumberedBreak>,
  nextSeq: () => number,
) => {
  if (Option.isNone(maybeMeta)) return;

  appendTerminalAndUnused(maybeMeta.value, run, off, into, nextSeq);
  appendCleanupAndDrift(maybeMeta.value, off, into, nextSeq);
};

const appendRunRuleBreaks = (
  run: StoryRun,
  index: RunIndex,
  runRules: ReadonlyArray<Rule>,
  off: ReadonlySet<string>,
  into: Array<NumberedBreak>,
  nextSeq: () => number,
) => {
  const defaultTab = run.trace.events[0]?.tab ?? DEFAULT_TAB_OPEN;

  for (const r of runRules) {
    if (off.has(r.rule)) continue;

    const checked = Result.try({
      try: () => r.broken(run, index),
      catch: (error) => error,
    });

    if (Result.isFailure(checked)) {
      pushBreak(into, nextSeq, {
        rule: "RuleThrew",
        step: 0,
        tab: defaultTab,
        at: r.rule,
        evidence: run.trace.events.slice(0, 1).map((e) => e.record),
        summary: `Rule ${r.rule} threw: ${faultSummary(checked.failure)}`,
      });

      continue;
    }

    for (const b of checked.success) pushBreak(into, nextSeq, b);
  }
};

const sortNumberedBreaks = (
  found: ReadonlyArray<NumberedBreak>,
  rulesById: ReadonlyMap<string, CompiledRules>,
) => {
  const ranks = declarationRanks(rulesById);

  return found
    .toSorted((a, b) => {
      if (a.item.step !== b.item.step) return a.item.step - b.item.step;

      const rA = ranks.get(a.item.rule) ?? {
        kindRank: a.item.rule === "RuleThrew" ? 2 : 3,
        order: a.seq,
      };

      const rB = ranks.get(b.item.rule) ?? {
        kindRank: b.item.rule === "RuleThrew" ? 2 : 3,
        order: b.seq,
      };

      if (rA.kindRank !== rB.kindRank) return rA.kindRank - rB.kindRank;

      return rA.order !== rB.order ? rA.order - rB.order : a.seq - b.seq;
    })
    .map((entry) => entry.item);
};

const matchExpectBreaks = (
  sorted: ReadonlyArray<Broken>,
  exp: Expect,
  matchedIndices: Set<number>,
  threwBreaks: Array<Broken>,
) => {
  let anyMatch = false;

  for (const [idx, broken] of sorted.entries()) {
    // RuleThrew never satisfies expectBroken.
    if (broken.rule === "RuleThrew") continue;

    const matched = evaluateExpectMatch(broken, exp);

    if (Result.isFailure(matched)) {
      threwBreaks.push(matched.failure);
      continue;
    }

    if (matched.success) {
      matchedIndices.add(idx);
      anyMatch = true;
    }
  }

  return anyMatch;
};

const applyExpectBroken = (
  sorted: ReadonlyArray<Broken>,
  expectBroken: ReadonlyArray<Expect>,
  isFinishedQuiet: boolean,
) => {
  const matchedIndices = new Set<number>();
  const neverBroke: Array<string> = [];
  const threwBreaks: Array<Broken> = [];

  for (const exp of expectBroken) {
    const anyMatch = matchExpectBreaks(sorted, exp, matchedIndices, threwBreaks);

    if (isFinishedQuiet && !anyMatch) neverBroke.push(exp.rule);
  }

  return {
    broken: [...sorted.filter((_, idx) => !matchedIndices.has(idx)), ...threwBreaks],
    neverBroke,
  };
};

const offIdsWithAll = (
  meta: Option.Option<RunToolingMeta>,
  runRules: ReadonlyArray<Rule>,
  explicitOff: ReadonlyArray<string>,
  allOff: boolean,
) => {
  const off = new Set(explicitOff);

  if (!allOff) return off;

  for (const r of runRules) off.add(r.rule);

  off.add("UnusedWireRule");
  off.add("CleanupLeft");
  off.add("PromisePending");
  off.add("PublicationDrift");

  if (Option.isSome(meta)) {
    for (const rules of meta.value.compiled.rulesById.values()) {
      for (const inv of rules.invariants) off.add(inv.id);

      for (const trn of rules.turns) off.add(trn.id);
    }
  }

  return off;
};

const evaluateVerdictWithStats = (
  run: StoryRun,
  runRules: ReadonlyArray<Rule>,
  sw: Switch,
  allOff = false,
) => {
  const maybeMeta = Option.fromUndefinedOr(runToolingMeta.get(run));
  const off = offIdsWithAll(maybeMeta, runRules, sw.off, allOff);
  const index = buildRunIndex(run);
  const found: Array<NumberedBreak> = [];
  let seq = 0;

  const nextSeq = () => {
    seq += 1;

    return seq;
  };

  appendRunRuleBreaks(run, index, runRules, off, found, nextSeq);

  const observations = new Map<string, number>();
  let placed: ReadonlySet<string> = new Set();

  if (Option.isSome(maybeMeta) && maybeMeta.value.compiled.rulesById.size > 0) {
    const judged = judgeMachineRules({
      events: run.trace.events,
      machines: maybeMeta.value.compiled.machines,
      rulesById: maybeMeta.value.compiled.rulesById,
      off,
    });

    placed = judged.placed;

    for (const obs of judged.observations) {
      observations.set(`${obs.at}\0${obs.ruleId}`, obs.seen);
    }

    for (const b of judged.broken) {
      const item: Broken = {
        rule: b.rule,
        step: b.step,
        tab: b.tab,
        at: b.at,
        evidence: b.evidence,
        summary: b.summary,
      };

      if (Option.isSome(b.actor)) brokenActorMap.set(item, b.actor.value);

      pushBreak(found, nextSeq, item);
    }
  }

  appendToolingBreaks(maybeMeta, run, off, found, nextSeq);

  const allSorted = sortNumberedBreaks(
    found,
    Option.match(maybeMeta, {
      onNone: () => new Map<string, CompiledRules>(),
      onSome: (meta) => meta.compiled.rulesById,
    }),
  );

  const unfinished = Option.flatMap(maybeMeta, (meta) => meta.unfinished);
  const inconclusive = Option.flatMap(maybeMeta, (meta) => meta.horizon);
  const isFinishedQuiet = Option.isNone(unfinished) && Option.isNone(inconclusive);
  const resolved = applyExpectBroken(allSorted, sw.expectBroken, isFinishedQuiet);

  return {
    verdict: {
      broken: resolved.broken,
      neverBroke: resolved.neverBroke,
      unfinished,
      inconclusive,
    },
    observations,
    placed,
    off,
  };
};

// RETURN_TYPE: overloads erase StoryRun checkpoint/definition variance cleanly for implementation.
function evaluateVerdict<
  const R extends string,
  Ds extends AnyDefinition,
  Names extends string = never,
  C = Cut<Ds>,
>(
  run: StoryRun<Names, Ds, C>,
  runRules: ReadonlyArray<Rule<R, NoInfer<Ds>>>,
  sw: Switch<NoInfer<R | ToolingRule>>,
): Verdict<R | ToolingRule>;
// RETURN_TYPE: implementation signature erases StoryRun checkpoints/definition parameters uniformly.
function evaluateVerdict(run: StoryRun, runRules: ReadonlyArray<Rule>, sw: Switch): Verdict {
  return evaluateVerdictWithStats(run, runRules, sw, false).verdict;
}

/**
 * Judges project run rules, built-in tooling rules, and declared machine/fragment rules over a
 * finished run, sorting breaks by step ascending then invariants-first declaration order and
 * resolving `expectBroken` and `off` switches.
 *
 * **Details**
 *
 * `verdictOf` is pure over its inputs: every rule check is isolated with `Result.try` so throws
 * become `RuleThrew` breaks (which never satisfy `expectBroken`), while `off` keeps a rule's check
 * from running (`TerminalLeft` cannot be silenced).
 */
export const verdictOf: typeof evaluateVerdict = entry("verdictOf", evaluateVerdict);

/**
 * Checks whether a {@link Verdict} passed cleanly with no broken rules, no `neverBroke`, no
 * `unfinished` limit, and no `inconclusive` horizon.
 */
export const passedVerdict = <R extends string>(verdict: Verdict<R>) =>
  verdict.broken.length === 0 &&
  verdict.neverBroke.length === 0 &&
  Option.isNone(verdict.unfinished) &&
  Option.isNone(verdict.inconclusive);

// RETURN_TYPE: overloads preserve generic StoryRun signatures while delegating to erased verdict judgment.
function recordJudgedVerdict<
  Names extends string = never,
  Ds extends AnyDefinition = AnyDefinition,
  C = Cut<Ds>,
>(run: StoryRun<Names, Ds, C>, runRules: ReadonlyArray<Rule>, sw: Switch, allOff: boolean): Verdict;
// RETURN_TYPE: erased implementation signature shared across Story runners.
function recordJudgedVerdict(
  run: StoryRun,
  runRules: ReadonlyArray<Rule>,
  sw: Switch,
  allOff: boolean,
): Verdict {
  const { verdict, observations, placed, off } = evaluateVerdictWithStats(
    run,
    runRules,
    sw,
    allOff,
  );

  const maybeMeta = Option.fromUndefinedOr(runToolingMeta.get(run));

  if (Option.isSome(maybeMeta)) {
    attachRunRuleSummary(run, {
      machines: maybeMeta.value.compiled.machines,
      rulesById: maybeMeta.value.compiled.rulesById,
      declared: maybeMeta.value.compiled.declared,
      noRules: maybeMeta.value.compiled.noRules,
      checked: observations,
      placed,
      expectedIds: new Set(sw.expectBroken.map((e) => e.rule)),
      offIds: off,
      allOff,
    });
  }

  return verdict;
}

/**
 * Judges a finished Story run and records its declared-rule coverage summary on the run for
 * {@link ruleCoverage}.
 */
export const judgeAndRecord: typeof recordJudgedVerdict = recordJudgedVerdict;

/**
 * A Story run whose {@link Verdict} did not pass cleanly (`broken`, `neverBroke`, or `unfinished`):
 * rejects `story.run()` carrying both the computed `verdict` and the recorded `run` with its trace.
 * Its `message` and `toJSON` leave the process, so every secret the run learned is a digest in them.
 */
export class StoryFailed extends Data.TaggedError("StoryFailed")<{
  readonly verdict: Verdict;
  readonly run: StoryRun;
}> {
  override get message() {
    const parts = this.verdict.broken.map((b) => `${b.rule}: ${b.summary}`);

    if (this.verdict.neverBroke.length > 0) {
      parts.push(`neverBroke: ${this.verdict.neverBroke.join(", ")}`);
    }

    if (Option.isSome(this.verdict.unfinished)) {
      parts.push(`unfinished: ${this.verdict.unfinished.value}`);
    }

    if (Option.isSome(this.verdict.inconclusive)) {
      parts.push(`inconclusive: ${this.verdict.inconclusive.value._tag}`);
    }

    return redactorOf(this.run.trace).text(parts.join("; ") || "Story verdict failed");
  }

  /**
   * The error as a test runner or logger prints it: its message and its verdict, each record
   * digested by the run's own redaction; the raw run stays in process.
   */
  override toJSON() {
    const beside = besideRun(this.run.trace);

    const broken = this.verdict.broken.map((b) => ({
      ...b,
      evidence: b.evidence.map(beside.record),
    }));

    return {
      _tag: this._tag,
      message: this.message,
      verdict: beside.value({ ...this.verdict, broken }),
      storyId: this.run.trace.storyId,
    };
  }
}
