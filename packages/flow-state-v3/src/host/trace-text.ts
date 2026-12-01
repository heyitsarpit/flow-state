import { Option } from "effect";
import type { AnyDefinition } from "../definition.ts";
import { escaped } from "../render.ts";
import { formatTraceEventBody } from "./trace-event-text.ts";
import { encodeJson } from "./trace-sanitize.ts";
import { actorDisplayName, isIssueEvent } from "./trace-filters.ts";
import {
  type TraceView,
  type TraceViewEvent,
  type TraceViewOptions,
  traceViewOfTrace,
} from "./trace-view.ts";
import type { Trace } from "./trace-record.ts";
import {
  counted,
  chunked,
  footer,
  type Mark,
  markOf,
  packSegments,
  type Paint,
  plainPaint,
  present,
  sectionHeader,
  WIDTH,
} from "./text-layout.ts";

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

const DEFAULT_TEXT_LIMIT = 200;

const isEmptyTurnPublish = (event: AnyEvent, prev: Option.Option<AnyEvent>, compact: boolean) => {
  if (!compact || event.kind !== "published" || Object.keys(event.diff).length > 0) return false;

  if (Option.isNone(prev)) return false;

  const p = prev.value;

  if (p.step !== event.step || p.tab !== event.tab) return false;

  return p.kind === "turn" && p.actor === event.actor && p.to === event.state;
};

const mergedBeginState = (event: AnyEvent, next: Option.Option<AnyEvent>, compact: boolean) => {
  if (!compact || event.kind !== "incarnated" || Option.isNone(next))
    return Option.none<{ readonly actor: string; readonly state: string }>();

  const candidate = next.value;

  return candidate.kind === "published" &&
    candidate.why === "Begin" &&
    candidate.actor === event.actor &&
    candidate.step === event.step &&
    candidate.tab === event.tab
    ? Option.some({ actor: event.actor, state: candidate.state })
    : Option.none<{ readonly actor: string; readonly state: string }>();
};

// The mark an event carries on the rail: an issue, a denial or a failed ending is an error; any
// other event the issues filter keeps is a warning.
const markOfEvent = (event: AnyEvent) => {
  if (!isIssueEvent(event)) return Option.none<Mark>();

  return Option.some<Mark>(
    event.kind === "issue" ||
      event.kind === "denied" ||
      (event.kind === "ended" && event.channel === "failure")
      ? "error"
      : "warn",
  );
};

// One printed event: its mark, its sequence, the tab it moved to, its body and its memory.
type Row = {
  readonly mark: Option.Option<Mark>;
  readonly seq: number;
  readonly tab: string;
  readonly body: string;
  readonly memory: Option.Option<string>;
  readonly ruleBreak: boolean;
};

const LEAD = 5;
const SEQ = 6;

// An event's lines: its mark or rail glyph, its sequence, its wrapped body and its memory.
const rowLines = (row: Row, last: boolean, paint: Paint) => {
  if (row.ruleBreak) {
    const rail = paint.dim(last ? "  ╰─ " : "  │  ");

    const mark = Option.match(row.mark, {
      onNone: () => "",
      onSome: (m) => `${markOf(m, paint)} `,
    });

    return [`${rail}${mark}${row.body}`];
  }

  const seq = row.tab === "" ? `#${row.seq}`.padEnd(SEQ) : `#${row.seq} [${row.tab}]  `;
  const restWidth = WIDTH - LEAD - SEQ;
  const [first = "", ...rest] = packSegments(row.body, WIDTH - LEAD - seq.length, restWidth);

  const memory = Option.match(row.memory, {
    onNone: () => [],
    onSome: (json) => chunked(`memory: ${json}`, restWidth),
  });

  const head = Option.match(row.mark, {
    onNone: () => paint.dim(last ? "  ╰─ " : "  │  "),
    onSome: (mark) => `  ${markOf(mark, paint)}  `,
  });

  const indent = `${last ? "     " : paint.dim("  │  ")}${" ".repeat(SEQ)}`;

  return [`${head}${paint.dim(seq)}${first}`, ...[...rest, ...memory].map((l) => `${indent}${l}`)];
};

// The row of an incarnation merged with the Begin publish that follows it.
const beginRow = (event: AnyEvent, tab: string, actor: string, state: string, all: boolean) => ({
  mark: Option.none<Mark>(),
  seq: event.seq,
  tab,
  body: `incarnated ${actorDisplayName(actor, all)} -> ${state}`,
  memory: Option.none<string>(),
  ruleBreak: false,
});

const memoryOf = (event: AnyEvent, shown: boolean) =>
  shown && event.kind === "published" && event.memory !== undefined
    ? Option.some(encodeJson(event.memory))
    : Option.none<string>();

const eventRow = (event: AnyEvent, tab: string, all: boolean, full: boolean) => ({
  mark: markOfEvent(event),
  seq: event.seq,
  tab,
  body: formatTraceEventBody(event, { all }),
  memory: memoryOf(event, all || full),
  ruleBreak: false,
});

const shortRule = (rule: string) => {
  const slash = rule.indexOf("/");
  const dot = slash >= 0 ? rule.indexOf(".", slash) : rule.indexOf(".");

  return dot >= 0 ? rule.slice(dot + 1) : rule;
};

const brokenRowsForStep = (rules: ReadonlyArray<string>) =>
  rules.map((rule) => ({
    mark: Option.some<Mark>("error"),
    seq: 0,
    tab: "",
    body: `rule ${escaped(shortRule(rule))} broke here`,
    memory: Option.none<string>(),
    ruleBreak: true,
  }));

const groupRows = (
  events: ReadonlyArray<AnyEvent>,
  startTab: string,
  multiTab: boolean,
  includeAll: boolean,
  includeFull: boolean,
) => {
  const rows: Array<Row> = [];
  const compact = !includeFull && !includeAll;
  let prevTab = startTab;

  for (let i = 0; i < events.length; i += 1) {
    const event = events[i];

    if (event === undefined) continue;

    const tab = multiTab && event.tab !== prevTab ? event.tab : "";

    prevTab = event.tab;
    const merged = mergedBeginState(event, Option.fromUndefinedOr(events[i + 1]), compact);

    if (Option.isSome(merged)) {
      rows.push(beginRow(event, tab, merged.value.actor, merged.value.state, includeAll));
      i += 1;
    } else if (!isEmptyTurnPublish(event, Option.fromUndefinedOr(events[i - 1]), compact))
      rows.push(eventRow(event, tab, includeAll, includeFull));
  }

  return rows;
};

// A group's printed units: one per event, the last closing the rail.
const groupUnits = (rows: ReadonlyArray<Row>, paint: Paint) =>
  rows.map((row, index) => rowLines(row, index === rows.length - 1, paint));

type View = TraceView<string, AnyDefinition, boolean, boolean>;

type Unit = ReadonlyArray<string>;

const stepUnits = (
  view: View,
  includeAll: boolean,
  includeFull: boolean,
  paint: Paint,
  brokenByStep: ReadonlyMap<number, ReadonlyArray<string>>,
) => {
  const multiTab = view.summary.tabs.length > 1;
  const childEvents = view.events.filter((event) => event.kind !== "step");
  const firstTab = view.summary.tabs[0] ?? "";
  const stepNumbers = new Set(view.steps.map((s) => s.step));
  const eventsByStep = new Map<number, Array<AnyEvent>>();

  for (const event of childEvents) {
    const group = eventsByStep.get(event.step);

    if (group === undefined) eventsByStep.set(event.step, [event]);
    else group.push(event);
  }

  const units: Array<Unit> = groupUnits(
    groupRows(
      childEvents.filter((e) => !stepNumbers.has(e.step)),
      firstTab,
      multiTab,
      includeAll,
      includeFull,
    ),
    paint,
  );

  for (const s of view.steps) {
    if (units.length > 0) units.push([""]);

    const tab = multiTab ? `[${s.tab}]${paint.dim(" · ")}` : "";

    units.push([
      `${paint.bold(`step ${s.step}`)}${paint.dim(` · @${s.now}ms · `)}${tab}${s.label}`,
    ]);

    const rows = [
      ...groupRows(eventsByStep.get(s.step) ?? [], s.tab, multiTab, includeAll, includeFull),
      ...brokenRowsForStep(brokenByStep.get(s.step) ?? []),
    ];

    units.push(...groupUnits(rows, paint));
  }

  return units;
};

const headerOf = (view: View, options: TraceTextOptions, paint: Paint) => {
  const tabs = view.summary.tabs;

  const tabText =
    tabs.length === 0 ? "0 tabs" : `${counted(tabs.length, "tab")} (${tabs.join(", ")})`;

  const filters = present([
    options.issues === true ? "--issues" : "",
    options.actor === undefined ? "" : `--actor ${escaped(options.actor)}`,
  ]).join(", ");

  const flags = present([
    options.all === true ? "--all" : "",
    options.full === true ? "--full" : "",
  ]).join(", ");

  const parts = present([
    tabText,
    options.selection === undefined || options.selection === "timeline"
      ? ""
      : `selection: ${escaped(options.selection)}`,
    options.completeness ?? "",
    filters === "" ? "" : `filter: ${filters}`,
    flags === "" ? "" : `flags: ${flags}`,
  ]);

  return sectionHeader(`story ${view.summary.story}`, parts.join(paint.dim(" · ")), paint);
};

const stepSpan = (view: View) => {
  const first = view.steps.at(0);
  const last = view.steps.at(-1);

  if (first === undefined || last === undefined) return [];

  return [first.step === last.step ? `step ${first.step}` : `steps ${first.step}..${last.step}`];
};

const isCountedIssue = (event: AnyEvent) =>
  isIssueEvent(event) &&
  event.kind !== "denied" &&
  !(event.kind === "ended" && event.channel === "unknown") &&
  !(event.kind === "request" && event.status !== "answered");

const unknownText = (unknowns: ReadonlyArray<Extract<AnyEvent, { readonly kind: "ended" }>>) => {
  if (unknowns.length === 0) return "";

  if (unknowns.length === 1 && unknowns[0] !== undefined)
    return `1 unknown ending (step ${unknowns[0].step}, ${unknowns[0].op})`;

  return `${unknowns.length} unknown endings`;
};

const summaryOf = (view: View, options: TraceTextOptions) => {
  const events = view.events.filter((event) => event.kind !== "step");
  const story = view.summary.story;

  const unknowns = events.filter(
    (e): e is Extract<AnyEvent, { readonly kind: "ended" }> =>
      e.kind === "ended" && e.channel === "unknown",
  );

  const issuesCount = events.filter(isCountedIssue).length;

  if (options.issues === true) {
    if (events.length === 0) return { mark: "ok" as const, text: `${story} · 0 matching events` };

    if (issuesCount === 0 && unknowns.length > 0 && events.every((e) => !isCountedIssue(e)))
      return { mark: "warn" as const, text: `passed · ${unknownText(unknowns)}` };

    return {
      mark: "warn" as const,
      text: `${story} · ${counted(events.length, "matching issue event")} across ${counted(view.steps.length, "step")}`,
    };
  }

  const issuePart = issuesCount === 0 ? "" : counted(issuesCount, "issue");

  const issueParts =
    unknowns.length > 0
      ? present([issuePart, unknownText(unknowns)])
      : [counted(issuesCount, "issue")];

  const tally = [
    counted(events.filter((e) => e.kind === "turn").length, "turn"),
    counted(events.filter((e) => e.kind === "denied").length, "denial"),
    ...issueParts,
  ].join(", ");

  const hint = options.all === true ? "" : "  (pass --all for plumbing)";

  return { mark: "ok" as const, text: [story, ...stepSpan(view), tally].join(" · ") + hint };
};

/**
 * A trace's text document in parts: its header and step-grouped body, and its footer line.
 */
export const traceDocument = (
  view: View,
  options: TraceTextOptions,
  paint: Paint,
  brokenByStep: ReadonlyMap<number, ReadonlyArray<string>> = new Map(),
) => {
  const limit = options.limit ?? DEFAULT_TEXT_LIMIT;
  const header = headerOf(view, options, paint);
  const units = stepUnits(view, options.all ?? false, options.full ?? false, paint, brokenByStep);

  if (units.length === 0) {
    const empty =
      options.issues === true
        ? "no issue, denial, dropped, refused, or failed events recorded"
        : "no events recorded";

    const { mark, text } = summaryOf(view, options);

    return { body: [header, `${paint.dim("  ╰─ ")}${empty}`], footer: footer(mark, text, paint) };
  }

  const total = units.reduce((sum, unit) => sum + unit.length, 0);

  if (limit === 0 || total <= limit) {
    const { mark, text } = summaryOf(view, options);

    return { body: [header, "", ...units.flat()], footer: footer(mark, text, paint) };
  }

  const shown: Array<Unit> = [];
  let used = 0;

  for (const unit of units) {
    if (used + unit.length > limit) break;

    shown.push(unit);
    used += unit.length;
  }

  while (shown.at(-1)?.[0] === "") shown.pop();

  const lines = shown.flat();

  return {
    body: [
      header,
      "",
      ...lines,
      `${paint.dim("  ╰─ ")}... ${total - lines.length} more lines hidden by --limit ${limit}`,
      `     ${paint.cyan("next:")} pass --step, --actor, --issues, or --limit 0`,
    ],
    footer: footer(
      "ok",
      `${view.summary.story} · truncated at ${limit} lines (${counted(view.summary.steps, "step")} total)`,
      paint,
    ),
  };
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
      `${`#${event.seq}`.padEnd(SEQ)}${escaped(formatTraceEventBody(event, { all: false }))}`,
  );
};
