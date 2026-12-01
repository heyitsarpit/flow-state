import {
  cliRedactedCut,
  cliRedactedOf,
  cliRedactorOf,
  isImported,
  isTerminalTrace,
  redactedCut,
  redactedOf,
  redactorOf,
} from "./trace-redact.ts";
import { Option, Predicate } from "effect";
import { Evidence } from "../core/evidence.ts";
import { actorKey } from "../core/world.ts";
import type { AnyDefinition } from "../definition.ts";
import { door } from "../entry.ts";
import { escaped } from "../render.ts";
import type { Cut } from "./testing/run.ts";
import { StepData } from "./testing/steps.ts";
import { privateFieldsOf, type Trace, TraceRecord } from "./trace-record.ts";
import {
  isInternalRecordKey,
  stripPrivateFields,
  toJsonRecord,
  toJsonValue,
} from "./trace-sanitize.ts";
import { buildAliases, eventActorHint, sanitizedStepLabel } from "./trace-labels.ts";
import { actorOfEvent, isIssueEvent, matchesActor } from "./trace-filters.ts";
import { attachTraceMeta, buildTraceMeta } from "./trace-meta.ts";
import {
  buildEvidenceEvent,
  type JsonRecord,
  type StateName,
  type TraceViewDiff,
  type TraceViewDiffEntry,
  type TraceViewEvent,
  type TraceViewEventBase,
  type TraceViewInstanceStep,
  type TraceViewIssueEnding,
  type TraceViewTurnMember,
  type TraceViewTurnPart,
} from "./trace-events.ts";

export type {
  JsonRecord,
  StateName,
  TraceViewDiff,
  TraceViewDiffEntry,
  TraceViewEvent,
  TraceViewInstanceStep,
  TraceViewIssueEnding,
  TraceViewTurnMember,
  TraceViewTurnPart,
};

/**
 * One inclusive step filter passed to `traceView`: a single step index or a closed `from..to`
 * range.
 */
export type StepRange =
  | number
  | {
      readonly from: number;
      readonly to: number;
    };

/**
 * Filter and detail flags controlling how `traceView` projects a Story run.
 */
export type TraceViewOptions<Full extends boolean = boolean, All extends boolean = boolean> = {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted option includes every step
  readonly step?: StepRange;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted option matches every actor
  readonly actor?: string;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted option includes all visible event kinds
  readonly issues?: boolean;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted option hides routine Task, Report and flush Write events
  readonly all?: All;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted option emits shallow memory diff without full snapshots
  readonly full?: Full;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted option strips Flow.private memory fields
  readonly includePrivate?: boolean;
};

/**
 * High-level totals for one run or partial trace.
 */
export type TraceViewSummary = {
  readonly story: string;
  readonly tabs: ReadonlyArray<string>;
  readonly steps: number;
  readonly turns: number;
  readonly denials: number;
  readonly issues: number;
  readonly unknowns: number;
};

/**
 * One Story step header alongside its sequence, virtual clock instant and turn/issue counts.
 */
export type TraceViewStep = {
  readonly step: number;
  readonly seq: number;
  readonly now: number;
  readonly tab: string;
  readonly label: string;
  readonly turnCount: number;
  readonly issueCount: number;
};

/**
 * One checkpoint actor snapshot in {@link TraceViewCheckpoint}.
 */
export type TraceViewCheckpointActor<State extends string = string> = {
  readonly state: State;
  readonly memory: JsonRecord;
};

type CheckpointName<Names extends string> = [Names] extends [never] ? string : Names;

/**
 * One named checkpoint in a {@link TraceView}, holding full sanitized actor state and memory.
 */
export type TraceViewCheckpoint<
  Names extends string = string,
  Ds extends AnyDefinition = AnyDefinition,
> = {
  readonly name: CheckpointName<Names>;
  readonly seq: number;
  readonly step: number;
  readonly now: number;
  readonly actors: { readonly [actor: string]: TraceViewCheckpointActor<StateName<Ds>> };
};

/**
 * The complete flat, sanitized view shared by `flow trace --format json` and `traceView(run)`.
 */
export type TraceView<
  Names extends string = never,
  Ds extends AnyDefinition = AnyDefinition,
  Full extends boolean = false,
  All extends boolean = false,
> = {
  readonly summary: TraceViewSummary;
  readonly steps: ReadonlyArray<TraceViewStep>;
  readonly checkpoints: ReadonlyArray<TraceViewCheckpoint<Names, Ds>>;
  readonly events: ReadonlyArray<TraceViewEvent<Ds, Full, All>>;
};

/**
 * Minimal structural Story run input accepted by {@link traceView} and CLI formatting helpers.
 */
export type ViewableRun<Names extends string = string, Ds extends AnyDefinition = AnyDefinition> = {
  readonly trace: Trace;
  readonly checkpoints: { readonly [K in Names]: Cut<Ds> };
};

const stepBounds = (range: Option.Option<StepRange>) =>
  Option.map(range, (value) => (Predicate.isNumber(value) ? { from: value, to: value } : value));

const stepKindCount = (evidence: Evidence) => {
  if (Evidence.$is("Ended")(evidence))
    return evidence.channel === "unknown" ? ("unknown" as const) : ("other" as const);

  return Evidence.$match(evidence, {
    Turn: () => "turn" as const,
    Denied: () => "denial" as const,
    Issue: () => "issue" as const,
    Ended: () => "other" as const,
    Minted: () => "other" as const,
    Sent: () => "other" as const,
    Delivered: () => "other" as const,
    Parked: () => "other" as const,
    Unparked: () => "other" as const,
    Recorded: () => "other" as const,
    Unhandled: () => "other" as const,
    InvalidInput: () => "other" as const,
    RefetchDropped: () => "other" as const,
    InvalidUpdate: () => "other" as const,
    InvalidKey: () => "other" as const,
    SendTargetAbsent: () => "other" as const,
    Schedule: () => "other" as const,
    Lane: () => "other" as const,
    Reported: () => "other" as const,
    Incarnated: () => "other" as const,
    Finished: () => "other" as const,
    RuntimeDisposed: () => "other" as const,
    Published: () => "other" as const,
    HoldForgotten: () => "other" as const,
    SlowWork: () => "other" as const,
    TurnStorm: () => "other" as const,
    EndedWithWork: () => "other" as const,
    ListRepair: () => "other" as const,
    Exited: () => "other" as const,
    Called: () => "other" as const,
    PropsChanged: () => "other" as const,
    Emitted: () => "other" as const,
    Heard: () => "other" as const,
    DiscardedOnRelease: () => "other" as const,
    DeliveryDenied: () => "other" as const,
    Stale: () => "other" as const,
    ContestedField: () => "other" as const,
    HiddenOrder: () => "other" as const,
    VersionRequiredOnDelta: () => "other" as const,
    PredictionFault: () => "other" as const,
    RecordHeld: () => "other" as const,
    RepairOverdue: () => "other" as const,
    GuardContradicted: () => "other" as const,
    StreamDown: () => "other" as const,
    StreamFlagged: () => "other" as const,
  });
};

const machineOfActorKey = (actorKeyStr: string) => {
  const cut = actorKeyStr.lastIndexOf("/");

  return cut >= 0 ? actorKeyStr.slice(0, cut) : actorKeyStr;
};

/**
 * Projects a raw {@link Trace} and optional checkpoints map into a plain sanitized {@link TraceView}.
 */
// Each checkpoint's cut as it leaves the process: its sensitive values digests.
const redactedCheckpoints = (trace: Trace, checkpoints: Readonly<Record<string, Cut>>) => {
  if (isImported(trace)) return checkpoints;

  const terminal = isTerminalTrace(trace);
  const cutFn = terminal ? cliRedactedCut : redactedCut;
  const textRedactor = terminal ? cliRedactorOf(trace) : redactorOf(trace);

  const digested = Object.fromEntries(
    Object.entries(checkpoints).map(([name, cut]) => [
      name,
      { ...cut, inspection: cutFn(trace, cut.inspection) },
    ]),
  );

  return textRedactor.value(digested);
};

export const traceViewOfTrace = (
  raw: Trace,
  cuts: Readonly<Record<string, Cut>> = {},
  options: TraceViewOptions = {},
) => {
  const checkpoints = redactedCheckpoints(raw, cuts);
  const trace = isTerminalTrace(raw) ? cliRedactedOf(raw) : redactedOf(raw);
  const includeAll = options.all ?? false;
  const includeFull = options.full ?? false;
  const includePrivate = options.includePrivate ?? false;
  const privateFields = includePrivate ? {} : privateFieldsOf(trace);
  const aliases = buildAliases(trace.events, includeAll);
  const bounds = stepBounds(Option.fromUndefinedOr(options.step));
  const actorQuery = options.actor;
  const issuesOnly = options.issues ?? false;

  const tabs: Array<string> = [];
  const seenTabs = new Set<string>();
  let totalSteps = 0;
  let totalTurns = 0;
  let totalDenials = 0;
  let totalIssues = 0;
  let totalUnknowns = 0;
  const stepCounts = new Map<number, { turns: number; issuesCount: number }>();

  const rawSteps: Array<{
    readonly step: number;
    readonly seq: number;
    readonly now: number;
    readonly tab: string;
    readonly label: string;
    readonly actorHint: string;
  }> = [];

  const rawCheckpoints: Array<TraceViewCheckpoint> = [];
  const publishedBaselines = new Map<string, JsonRecord>();
  const allEvents: Array<TraceViewEvent<AnyDefinition, boolean, boolean>> = [];

  for (const event of trace.events) {
    const tab = `${escaped(event.tab.name)}:${event.tab.open}`;

    if (!seenTabs.has(tab)) {
      seenTabs.add(tab);
      tabs.push(tab);
    }

    const base: TraceViewEventBase = { seq: event.sequence, step: event.step, now: event.now, tab };
    const counts = stepCounts.get(event.step) ?? { turns: 0, issuesCount: 0 };

    stepCounts.set(event.step, counts);

    TraceRecord.$match(event.record, {
      Step: ({ index, step }) => {
        totalSteps += 1;
        const label = sanitizedStepLabel(step, aliases.mapString, includeAll);

        rawSteps.push({
          step: index,
          seq: event.sequence,
          now: event.now,
          tab,
          label,
          actorHint: eventActorHint(step),
        });

        if (StepData.$is("checkpoint")(step) && Object.hasOwn(checkpoints, step.name)) {
          const cut = checkpoints[step.name];

          if (cut !== undefined) {
            const actors: Record<string, TraceViewCheckpointActor> = {};

            for (const item of cut.inspection.actors) {
              const machine = machineOfActorKey(item.actor);

              const cleanMemory = toJsonRecord(
                stripPrivateFields(machine, item.snapshot.memory, privateFields, includePrivate),
                aliases.mapString,
              );

              actors[escaped(item.actor)] = {
                state: escaped(item.snapshot.state),
                memory: cleanMemory,
              };
            }

            rawCheckpoints.push({
              name: escaped(step.name),
              seq: event.sequence,
              step: event.step,
              now: event.now,
              actors,
            });
          }
        }

        allEvents.push({ ...base, kind: "step", action: step._tag, label });
      },
      Request: ({ server, endpoint, input, status }) => {
        allEvents.push({
          ...base,
          kind: "request",
          server: escaped(server),
          endpoint: escaped(endpoint),
          status,
          input: toJsonValue(input, aliases.mapString),
        });
      },
      Write: ({ purpose, keys, removes, acknowledges, status, reason }) => {
        if (!includeAll && purpose === "flush" && status === "landed") return;

        allEvents.push({
          ...base,
          kind: "write",
          purpose,
          status,
          reason: Option.getOrElse(reason, () => null),
          acknowledges: acknowledges.map((a) => aliases.aliasOf("ack", a)),
          keys: (includeAll ? keys : keys.filter((k) => !isInternalRecordKey(k))).map(escaped),
          removes: (includeAll ? removes : removes.filter((k) => !isInternalRecordKey(k))).map(
            escaped,
          ),
        });
      },
      Task: ({ owner, task, key, phase, failed }) => {
        if (!includeAll && !failed) return;

        allEvents.push({
          ...base,
          kind: "task",
          owner: escaped(owner),
          task,
          key: escaped(key),
          phase: escaped(phase),
          failed,
        });
      },
      Report: ({ owner, heardBy, causes }) => {
        if (!includeAll && causes === 0) return;

        allEvents.push({
          ...base,
          kind: "report",
          owner: escaped(owner),
          heardBy: escaped(heardBy),
          causes,
        });
      },
      Runtime: ({ evidence }) => {
        const counterKind = stepKindCount(evidence);

        if (counterKind === "turn") {
          totalTurns += 1;
          counts.turns += 1;
        } else if (counterKind === "denial") {
          totalDenials += 1;
        } else if (counterKind === "issue") {
          totalIssues += 1;
          counts.issuesCount += 1;
        } else if (counterKind === "unknown") {
          totalUnknowns += 1;
        }

        const projected = buildEvidenceEvent(
          base,
          evidence,
          aliases,
          includeAll,
          includeFull,
          includePrivate,
          privateFields,
          publishedBaselines,
        );

        allEvents.push(projected);
      },
      Commit: (c) => {
        allEvents.push({
          ...base,
          kind: "commit",
          version: c.version,
          frame: Option.getOrNull(c.frame),
          // oxlint-disable-next-line flow-state/owners-only -- Commit.cause is the causing Turn trace sequence number, not an Owner Task Cause
          cause: c.cause,
          nowReads: c.nowReads,
        });
      },
      SelectorThrow: ({ actor, selector, snapshot, cached }) => {
        if (!includeAll) return;

        allEvents.push({
          ...base,
          kind: "selectorThrow",
          actor: escaped(actorKey(actor)),
          selector,
          snapshot,
          cached,
        });
      },
    });
  }

  const inStepRange = (step: number) =>
    Option.match(bounds, {
      onNone: () => true,
      onSome: ({ from, to }) => step >= from && step <= to,
    });

  const filteredEvents = allEvents.filter((event) => {
    if (!inStepRange(event.step)) return false;

    if (actorQuery !== undefined) {
      const actor = actorOfEvent(event);

      if (Option.isNone(actor) || !matchesActor(actor.value, actorQuery)) return false;
    }

    if (issuesOnly && !isIssueEvent(event)) return false;

    return true;
  });

  const matchedSteps = new Set(filteredEvents.map((e) => e.step));

  const steps: ReadonlyArray<TraceViewStep> = rawSteps
    .filter((s) => {
      if (!inStepRange(s.step)) return false;

      if (actorQuery !== undefined)
        return (
          matchedSteps.has(s.step) || (s.actorHint !== "" && matchesActor(s.actorHint, actorQuery))
        );

      if (issuesOnly) return matchedSteps.has(s.step);

      return true;
    })
    .map(({ step, seq, now, tab, label }) => {
      const count = stepCounts.get(step) ?? { turns: 0, issuesCount: 0 };

      return {
        step,
        seq,
        now,
        tab,
        label,
        turnCount: count.turns,
        issueCount: count.issuesCount,
      };
    });

  const filteredCheckpoints = rawCheckpoints.filter((cp) => inStepRange(cp.step));

  return attachTraceMeta(
    {
      summary: {
        story: escaped(trace.storyId),
        tabs,
        steps: totalSteps,
        turns: totalTurns,
        denials: totalDenials,
        issues: totalIssues,
        unknowns: totalUnknowns,
      },
      steps,
      checkpoints: filteredCheckpoints,
      events: filteredEvents,
    },
    buildTraceMeta(trace.events),
  );
};

type TraceViewPublic = <
  Names extends string = never,
  Ds extends AnyDefinition = AnyDefinition,
  Full extends boolean = false,
  All extends boolean = false,
>(
  run: ViewableRun<Names, Ds>,
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- omitted options defaults all filter and detail flags
  options?: TraceViewOptions<Full, All>,
) => TraceView<Names, Ds, Full, All>;

/**
 * Projects a finished Story run into the flat, sanitized plain-JS view shared with `flow trace --format json`.
 *
 * **When to use**
 *
 * In tests and code-mode scripts that inspect events, checkpoints or memory diffs directly in process
 * without CLI startup overhead.
 *
 * **Details**
 *
 * Strips `Flow.private` fields by default (pass `{ includePrivate: true }` to keep them), hides
 * routine `Task`, `Report` and `flush landed` `Write` noise unless `{ all: true }`, aliases long
 * attempt ids (`pay#1`), emits shallow `diff` records on `published` events by default (`{ full: true }`
 * adds full `memory`), and escapes terminal control and bidirectional characters.
 *
 * @example
 * ```ts
 * const view = traceView(run)
 * const issues = view.events.filter((e) => e.kind === "issue" || e.kind === "denied")
 * ```
 */
export const traceView: TraceViewPublic = door(
  "traceView",
  (
    run: ViewableRun,
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- omitted options defaults all filter and detail flags
    options?: TraceViewOptions,
  ) => traceViewOfTrace(run.trace, run.checkpoints, options),
);
