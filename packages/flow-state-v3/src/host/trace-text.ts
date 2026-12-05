import { Option, Predicate } from "effect";
import type { AnyDefinition } from "../definition.ts";
import { escaped } from "../render.ts";
import { allStepUnits, SEQ_WIDTH } from "./trace-all-rows.ts";
import { compactStepUnits } from "./trace-default-steps.ts";
import { formatTraceEventBody } from "./trace-event-text.ts";
import { actorDisplayName, isCountedIssue } from "./trace-filters.ts";
import { type TraceMeta, traceMetaOf } from "./trace-meta.ts";
import type { Trace } from "./trace-record.ts";
import {
  type TraceView,
  type TraceViewEvent,
  type TraceViewOptions,
  type TraceViewStep,
  traceViewOfTrace,
} from "./trace-view.ts";
import { counted, footer, type Paint, plainPaint, present, sectionHeader } from "./text-layout.ts";

/**
 * Formatting options for step-grouped text rendering of a {@link Trace}.
 */
export type TraceTextOptions = TraceViewOptions & {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted text limit defaults to 200 lines
  readonly limit?: number;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- an exported artifact's query: absent for a run's own trace
  readonly selection?: string;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- an exported artifact's evidence: absent for a run's own trace
  readonly completeness?: string;
};

type AnyEvent = TraceViewEvent<AnyDefinition, boolean, boolean>;

type View = TraceView<string, AnyDefinition, boolean, boolean>;

const DEFAULT_TEXT_LIMIT = 200;

const tabSummaryOf = (tabs: ReadonlyArray<string>) => {
  if (tabs.length === 0) return "0 tabs";

  if (tabs.length === 1) return "1 tab";

  return `${counted(tabs.length, "tab")} (${tabs.join(", ")})`;
};

const stepFilterLabel = (step: TraceViewOptions["step"]) => {
  if (step === undefined) return "";

  return Predicate.isNumber(step) ? `step ${step}` : `steps ${step.from}..${step.to}`;
};

const headerOf = (view: View, options: TraceTextOptions, paint: Paint) => {
  const filters = present([
    options.issues === true ? "only issues" : "",
    options.actor === undefined ? "" : `only ${escaped(options.actor)}`,
    stepFilterLabel(options.step),
  ]);

  const flags = present([
    options.all === true ? "--all" : "",
    options.full === true ? "--full" : "",
  ]).join(", ");

  const parts = present([
    tabSummaryOf(view.summary.tabs),
    options.selection === undefined || options.selection === "timeline"
      ? ""
      : `selection: ${escaped(options.selection)}`,
    options.completeness ?? "",
    ...filters,
    flags === "" ? "" : `flags: ${flags}`,
  ]);

  return sectionHeader(`story ${view.summary.story}`, parts.join(paint.dim(" · ")), paint);
};

const unknownText = (unknowns: ReadonlyArray<Extract<AnyEvent, { readonly kind: "ended" }>>) => {
  if (unknowns.length === 0) return "";

  if (unknowns.length === 1 && unknowns[0] !== undefined)
    return `1 unknown ending (step ${unknowns[0].step}, ${unknowns[0].op})`;

  return `${unknowns.length} unknown endings`;
};

const settledLine = (
  unknowns: ReadonlyArray<Extract<AnyEvent, { readonly kind: "ended" }>>,
  meta: TraceMeta,
) => {
  if (unknowns.length !== 1 || unknowns[0] === undefined) return [];

  const first = unknowns[0];
  const settledAt = meta.unknownSettledSteps.get(first.seq);

  return settledAt !== undefined && settledAt > first.step
    ? [`  settled at step ${settledAt}`]
    : [];
};

const focusStepOf = (
  events: ReadonlyArray<AnyEvent>,
  steps: ReadonlyArray<TraceViewStep>,
  unknown: Option.Option<Extract<AnyEvent, { readonly kind: "ended" }>>,
) => {
  if (Option.isSome(unknown)) return unknown.value.step;

  const issueEv = events.find(isCountedIssue) ?? events.find((e) => e.kind === "denied");

  if (issueEv !== undefined) return issueEv.step;

  return steps.find((s) => s.label.startsWith("send "))?.step;
};

const focusActorOf = (
  events: ReadonlyArray<AnyEvent>,
  unknown: Option.Option<Extract<AnyEvent, { readonly kind: "ended" }>>,
) => {
  if (Option.isSome(unknown)) return unknown.value.actor;

  return events.find((e): e is Extract<AnyEvent, { readonly kind: "turn" }> => e.kind === "turn")
    ?.actor;
};

const hasTraceFocusOption = (options: TraceTextOptions) =>
  options.all === true ||
  options.full === true ||
  options.issues === true ||
  options.step !== undefined ||
  options.actor !== undefined ||
  options.selection !== undefined;

const moreHintLines = (view: View, options: TraceTextOptions) => {
  if (hasTraceFocusOption(options)) return [];

  const events = view.events.filter((e) => e.kind !== "step");

  const unknown = Option.fromUndefinedOr(
    events.find(
      (e): e is Extract<AnyEvent, { readonly kind: "ended" }> =>
        e.kind === "ended" && e.channel === "unknown",
    ),
  );

  const focusStep = focusStepOf(events, view.steps, unknown);
  const stepOpt = focusStep === undefined ? "" : ` [--step ${focusStep}]`;
  const rawActor = focusActorOf(events, unknown);
  const actorOpt = rawActor === undefined ? "" : ` [--actor ${actorDisplayName(rawActor, false)}]`;

  return [
    `more: flow trace ${view.summary.story}${stepOpt}${actorOpt} [--issues]`,
    "      [--full (memory)] [--all (plumbing)] [--view story]",
  ];
};

const tallyPartsOf = (events: ReadonlyArray<AnyEvent>) => {
  const unknowns = events.filter(
    (e): e is Extract<AnyEvent, { readonly kind: "ended" }> =>
      e.kind === "ended" && e.channel === "unknown",
  );

  const issuesCount = events.filter(isCountedIssue).length;
  const issuePart = issuesCount === 0 ? "" : counted(issuesCount, "issue");

  const issueParts =
    unknowns.length > 0
      ? present([issuePart, unknownText(unknowns)])
      : [counted(issuesCount, "issue")];

  return {
    unknowns,
    issuesCount,
    parts: [
      counted(events.filter((e) => e.kind === "turn").length, "turn"),
      counted(events.filter((e) => e.kind === "denied").length, "denial"),
      ...issueParts,
    ],
  };
};

const issuesSummaryOf = (
  view: View,
  events: ReadonlyArray<AnyEvent>,
  unknowns: ReadonlyArray<Extract<AnyEvent, { readonly kind: "ended" }>>,
  issuesCount: number,
  meta: TraceMeta,
) => {
  const story = view.summary.story;

  if (events.length === 0)
    return { mark: "ok" as const, text: `${story} · 0 matching events`, extra: [] };

  const denialsCount = events.filter((e) => e.kind === "denied").length;

  if (
    issuesCount === 0 &&
    denialsCount === 0 &&
    unknowns.length > 0 &&
    events.every((e) => !isCountedIssue(e))
  )
    return {
      mark: "ok" as const,
      text: `passed · ${unknownText(unknowns)}`,
      extra: settledLine(unknowns, meta),
    };

  return {
    mark: "warn" as const,
    text: `${story} · ${counted(events.length, "matching issue event")} across ${counted(view.steps.length, "step")}`,
    extra: [],
  };
};

const summaryOf = (view: View, options: TraceTextOptions, meta: TraceMeta) => {
  const events = view.events.filter((event) => event.kind !== "step");
  const { unknowns, issuesCount, parts } = tallyPartsOf(events);

  if (options.issues === true) return issuesSummaryOf(view, events, unknowns, issuesCount, meta);

  const scopeStep = options.step === undefined ? "" : stepFilterLabel(options.step);
  const leadParts = scopeStep === "" ? parts : [scopeStep, ...parts];

  return {
    mark: "ok" as const,
    text: `passed · ${leadParts.join(" · ")}`,
    extra: [...settledLine(unknowns, meta), ...moreHintLines(view, options)],
  };
};

const ansiEscapes = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "gu");

const stepNumberOfUnit = (unit: ReadonlyArray<string>) => {
  const first = (unit[0] ?? "").replaceAll(ansiEscapes, "");
  const match = /^step (\d+)\b/u.exec(first);

  return match === null ? Option.none<number>() : Option.some(Number(match[1]));
};

const omittedBrokenUnits = (
  units: ReadonlyArray<ReadonlyArray<string>>,
  fromIndex: number,
  brokenByStep: ReadonlyMap<number, ReadonlyArray<string>>,
) => {
  if (brokenByStep.size === 0) return [];

  const kept: Array<ReadonlyArray<string>> = [];
  let currentStep = Option.none<number>();

  for (let i = 0; i < units.length; i += 1) {
    const unit = units[i];

    if (unit === undefined || unit[0] === "") {
      currentStep = Option.none();
      continue;
    }

    const num = stepNumberOfUnit(unit);

    if (Option.isSome(num)) currentStep = num;

    if (i >= fromIndex && Option.exists(currentStep, (step) => brokenByStep.has(step)))
      kept.push(unit);
  }

  return kept;
};

const limitedDocument = (
  header: string,
  units: ReadonlyArray<ReadonlyArray<string>>,
  limit: number,
  total: number,
  view: View,
  brokenByStep: ReadonlyMap<number, ReadonlyArray<string>>,
  paint: Paint,
) => {
  const shown: Array<ReadonlyArray<string>> = [];
  let used = 0;

  for (const unit of units) {
    if (used + unit.length > limit) break;

    shown.push(unit);
    used += unit.length;
  }

  const omittedBroken = omittedBrokenUnits(units, shown.length, brokenByStep);

  while (shown.at(-1)?.[0] === "") shown.pop();

  const appended = omittedBroken.flatMap((u) =>
    Option.isSome(stepNumberOfUnit(u)) ? [[""], u] : [u],
  );

  const kept = appended.length === 0 ? shown : [...shown, ...appended];

  const lines = kept.flat();
  const events = view.events.filter((e) => e.kind !== "step");
  const { parts } = tallyPartsOf(events);
  const hidden = Math.max(0, total - lines.length);

  const hiddenLines =
    hidden === 0
      ? []
      : [
          `  ... ${hidden} more lines hidden by --limit ${limit}: pass --step, --actor, --issues, or --limit 0`,
        ];

  return {
    body: [header, "", ...lines, ...hiddenLines],
    footer: footer(
      "ok",
      `passed · showing ${lines.length} of ${total} lines · ${parts.join(" · ")}`,
      paint,
    ),
  };
};

/**
 * A trace's text document in parts: its header and step-grouped body, and its footer block.
 */
export const traceDocument = (
  view: View,
  options: TraceTextOptions,
  paint: Paint,
  brokenByStep: ReadonlyMap<number, ReadonlyArray<string>> = new Map(),
) => {
  const limit = options.limit ?? DEFAULT_TEXT_LIMIT;
  const header = headerOf(view, options, paint);
  const meta = traceMetaOf(view);

  const units =
    options.all === true
      ? allStepUnits(view, true, options.full ?? false, paint, brokenByStep)
      : compactStepUnits(view, meta, options, brokenByStep, paint);

  if (units.length === 0) {
    const empty =
      options.issues === true
        ? "no issue, denial, dropped, refused, or failed events recorded"
        : "no events recorded";

    const { mark, text, extra } = summaryOf(view, options, meta);

    return {
      body: [header, `${paint.dim("  ╰─ ")}${empty}`],
      footer: [...footer(mark, text, paint), ...extra],
    };
  }

  const total = units.reduce((sum, unit) => sum + unit.length, 0);

  if (limit === 0 || total <= limit) {
    const { mark, text, extra } = summaryOf(view, options, meta);

    return {
      body: [header, "", ...units.flat()],
      footer: [...footer(mark, text, paint), ...extra],
    };
  }

  return limitedDocument(header, units, limit, total, view, brokenByStep, paint);
};

/**
 * Renders a {@link TraceView} in compacted, step-grouped `--format text` layout.
 */
export const formatTraceViewText = (
  view: View,
  options: TraceTextOptions = {},
  paint: Paint = plainPaint,
) => {
  const { body, footer: end } = traceDocument(view, options, paint);

  return `${[...body, "", ...end].join("\n")}\n`;
};

/**
 * Renders a {@link Trace} directly in step-grouped `--format text` layout.
 */
export const renderTraceText = (trace: Trace, options: TraceTextOptions = {}) =>
  formatTraceViewText(traceViewOfTrace(trace, {}, options), options);

/**
 * Returns the last `count` formatted non-step trace lines from a run or partial trace for failure
 * summaries: each its `#seq` and its body.
 */
export const recentTraceLines = (trace: Trace, count = 10) => {
  const view = traceViewOfTrace(trace, {}, {});
  const nonStep = view.events.filter((event) => event.kind !== "step").slice(-count);
  const events = nonStep.length > 0 ? nonStep : view.events.slice(-count);

  return events.map(
    (event) =>
      `${`#${event.seq}`.padEnd(SEQ_WIDTH)}${escaped(formatTraceEventBody(event, { all: false }))}`,
  );
};
