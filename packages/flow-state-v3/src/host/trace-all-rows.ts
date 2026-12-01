import { Option } from "effect";
import type { AnyDefinition } from "../definition.ts";
import { escaped } from "../render.ts";
import { formatTraceEventBody } from "./trace-event-text.ts";
import { actorDisplayName, isIssueEvent } from "./trace-filters.ts";
import { encodeJson } from "./trace-sanitize.ts";
import type { TraceView, TraceViewEvent } from "./trace-view.ts";
import { chunked, type Mark, markOf, packSegments, type Paint, WIDTH } from "./text-layout.ts";

type AnyEvent = TraceViewEvent<AnyDefinition, boolean, boolean>;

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

type Row = {
  readonly mark: Option.Option<Mark>;
  readonly seq: number;
  readonly tab: string;
  readonly body: string;
  readonly memory: Option.Option<string>;
  readonly ruleBreak: boolean;
};

const LEAD = 5;
export const SEQ_WIDTH = 6;

const rowLines = (row: Row, last: boolean, paint: Paint) => {
  if (row.ruleBreak) {
    const rail = paint.dim(last ? "  ╰─ " : "  │  ");

    const mark = Option.match(row.mark, {
      onNone: () => "",
      onSome: (m) => `${markOf(m, paint)} `,
    });

    return [`${rail}${mark}${row.body}`];
  }

  const seq = row.tab === "" ? `#${row.seq}`.padEnd(SEQ_WIDTH) : `#${row.seq} [${row.tab}]  `;
  const restWidth = WIDTH - LEAD - SEQ_WIDTH;
  const [first = "", ...rest] = packSegments(row.body, WIDTH - LEAD - seq.length, restWidth);

  const memory = Option.match(row.memory, {
    onNone: () => [],
    onSome: (json) => chunked(`memory: ${json}`, restWidth),
  });

  const head = Option.match(row.mark, {
    onNone: () => paint.dim(last ? "  ╰─ " : "  │  "),
    onSome: (mark) => `  ${markOf(mark, paint)}  `,
  });

  const indent = `${last ? "     " : paint.dim("  │  ")}${" ".repeat(SEQ_WIDTH)}`;

  return [`${head}${paint.dim(seq)}${first}`, ...[...rest, ...memory].map((l) => `${indent}${l}`)];
};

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

const groupUnits = (rows: ReadonlyArray<Row>, paint: Paint) =>
  rows.map((row, index) => rowLines(row, index === rows.length - 1, paint));

/**
 * Formats plumbing (`--all`) step units for `traceDocument`.
 */
export const allStepUnits = (
  view: TraceView<string, AnyDefinition, boolean, boolean>,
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

  const units: Array<ReadonlyArray<string>> = groupUnits(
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

    const time = s.now === 0 ? "" : `${paint.dim(`@${s.now}ms · `)}`;
    const tab = multiTab ? `[${s.tab}]${paint.dim(" · ")}` : "";

    units.push([`${paint.bold(`step ${s.step}`)}${paint.dim(" · ")}${time}${tab}${s.label}`]);

    const rows = [
      ...groupRows(eventsByStep.get(s.step) ?? [], s.tab, multiTab, includeAll, includeFull),
      ...brokenRowsForStep(brokenByStep.get(s.step) ?? []),
    ];

    units.push(...groupUnits(rows, paint));
  }

  return units;
};
