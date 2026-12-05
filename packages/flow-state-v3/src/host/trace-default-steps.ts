import { Option } from "effect";
import type { AnyDefinition } from "../definition.ts";
import { actorDisplayName } from "./trace-filters.ts";
import type { TraceMeta } from "./trace-meta.ts";
import { compactTextValue } from "./trace-sanitize.ts";
import { buildStepRows, type CompactRow, stepTargetActor } from "./trace-default-rows.ts";
import type { TraceView, TraceViewEvent, TraceViewOptions, TraceViewStep } from "./trace-view.ts";
import { markOf, packSegments, type Paint, WIDTH } from "./text-layout.ts";

type AnyEvent = TraceViewEvent<AnyDefinition, boolean, boolean>;

const EMPTY_ROWS: ReadonlyArray<CompactRow> = [];
const EMPTY_EVENTS: ReadonlyArray<AnyEvent> = [];

const rowLead = (row: CompactRow, last: boolean, paint: Paint) => {
  if (Option.isNone(row.mark)) return paint.dim(last ? "  ╰─ " : "  │  ");

  const mark = markOf(row.mark.value, paint);

  if (row.body.startsWith("rule ")) return `${paint.dim(last ? "  ╰─ " : "  │  ")}${mark} `;

  return `  ${mark}  `;
};

const renderCompactRow = (row: CompactRow, last: boolean, paint: Paint) => {
  const lead = rowLead(row, last, paint);
  const prefix = row.tab === "" ? "" : `${paint.dim(`[${row.tab}]`)} `;
  const indent = last ? "     " : paint.dim("  │  ");
  const [first = "", ...rest] = packSegments(`${prefix}${row.body}`, WIDTH - 5, WIDTH - 7);

  return [
    `${lead}${first}`,
    ...rest.map((line) => `${indent}  ${line}`),
    ...row.details.map((line) => `${indent}${line}`),
  ];
};

const originSuffixOf = (origins: ReadonlyArray<"fresh" | "restored">) => {
  const unique = [...new Set(origins)];

  return unique.length === 1 && unique[0] !== undefined ? `  ${unique[0]}` : "";
};

const collectBeginActors = (events: ReadonlyArray<AnyEvent>, meta: TraceMeta) => {
  const actors: Array<{
    readonly actor: string;
    readonly state: string;
    readonly origin: Option.Option<"fresh" | "restored">;
  }> = [];

  const usedSeqs = new Set<number>();

  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i];

    if (ev?.kind !== "incarnated") continue;

    const next = events[i + 1];

    if (next?.kind === "published" && next.why === "Begin" && next.actor === ev.actor) {
      usedSeqs.add(ev.seq);
      usedSeqs.add(next.seq);
      actors.push({
        actor: ev.actor,
        state: next.state,
        origin: Option.fromUndefinedOr(meta.incarnationOrigins.get(ev.seq)),
      });
      i += 1;
    }
  }

  return { actors, usedSeqs };
};

const mergeEnsureStep = (stepLabel: string, events: ReadonlyArray<AnyEvent>, meta: TraceMeta) => {
  if (!stepLabel.startsWith("ensure ")) return Option.none();

  const target = stepTargetActor(stepLabel);

  if (Option.isNone(target)) return Option.none();

  const { actors, usedSeqs } = collectBeginActors(events, meta);
  const primary = actors.find((a) => actorDisplayName(a.actor, false) === target.value);

  if (primary === undefined) return Option.none();

  const primaryOrigin = Option.match(primary.origin, { onNone: () => "", onSome: (o) => `  ${o}` });
  const headerLabel = `ensure ${target.value} -> ${primary.state}${primaryOrigin}`;
  const others = actors.filter((a) => a !== primary);
  const extraRows: Array<CompactRow> = [];

  if (others.length > 0) {
    const originTexts = others.flatMap((o) => Option.toArray(o.origin));
    const summary = others.map((o) => `${actorDisplayName(o.actor, false)} ${o.state}`).join(", ");

    extraRows.push({
      mark: Option.none(),
      tab: "",
      body: `also back: ${summary}${originSuffixOf(originTexts)}`,
      details: [],
    });
  }

  return Option.some({
    headerLabel,
    remaining: events.filter((e) => !usedSeqs.has(e.seq)),
    prefixRows: extraRows,
  });
};

const hydrateMerged = (
  stepNumber: number,
  stepLabel: string,
  stepTab: string,
  events: ReadonlyArray<AnyEvent>,
  meta: TraceMeta,
) => {
  if (!stepLabel.startsWith("hydrate ")) return { label: stepLabel, events, rows: EMPTY_ROWS };

  const hydrateRows = meta.hydrateSummaries.get(stepNumber);
  const clientEvents = events.filter((e) => e.tab === stepTab);

  if (hydrateRows === undefined || hydrateRows.length === 0)
    return { label: stepLabel, events: clientEvents, rows: EMPTY_ROWS };

  if (!clientEvents.every((e) => e.kind === "incarnated" || e.kind === "published"))
    return { label: stepLabel, events: clientEvents, rows: EMPTY_ROWS };

  const firstActor = actorDisplayName(hydrateRows[0]?.actor ?? "", false);

  return {
    label: firstActor === "" ? stepLabel : `hydrate ${firstActor}`,
    events: EMPTY_EVENTS,
    rows: hydrateRows.map((h) => {
      const kept = h.kept.map(([k, v]) => `${k} ${compactTextValue(v)}`).join(", ");

      const body =
        kept === ""
          ? `hydrated ${actorDisplayName(h.actor, false)} -> ${h.state}`
          : `hydrated ${actorDisplayName(h.actor, false)} -> ${h.state} · kept ${kept}`;

      return { mark: Option.none(), tab: "", body, details: [] };
    }),
  };
};

const stepUnitLines = (
  s: TraceViewStep,
  stepEvents: ReadonlyArray<AnyEvent>,
  meta: TraceMeta,
  options: TraceViewOptions,
  brokenRules: ReadonlyArray<string>,
  multiTab: boolean,
  paint: Paint,
) => {
  const hyd = hydrateMerged(s.step, s.label, s.tab, stepEvents, meta);
  let label = hyd.label;
  let events = hyd.events;
  let prefixRows: ReadonlyArray<CompactRow> = hyd.rows;

  const ensured = mergeEnsureStep(label, events, meta);

  if (Option.isSome(ensured)) {
    label = ensured.value.headerLabel;
    events = ensured.value.remaining;
    prefixRows = [...prefixRows, ...ensured.value.prefixRows];
  }

  if (label.startsWith("reload ")) {
    const nextTab = meta.reloadNextTab.get(s.step);

    if (nextTab !== undefined) label = `${label} -> tab ${nextTab}`;
  }

  const states =
    label.startsWith("checkpoint ") && options.issues !== true
      ? meta.checkpointActors.get(s.step)
      : undefined;

  if (states !== undefined && states.length > 1) {
    prefixRows = [
      ...prefixRows,
      {
        mark: Option.none(),
        tab: "",
        body: states.map((a) => `${actorDisplayName(a.actor, false)} ${a.state}`).join(" · "),
        details: [],
      },
    ];
  }

  const stepActorName = Option.getOrElse(stepTargetActor(s.label), () => "");

  const rows = [
    ...prefixRows,
    ...buildStepRows(events, s.tab, brokenRules, meta, options, multiTab, stepActorName),
  ];

  const timeText = s.now === 0 ? "" : `${paint.dim(`@${s.now}ms`)}${paint.dim(" · ")}`;
  const tabText = multiTab ? `${paint.dim(`[${s.tab}]`)}${paint.dim(" · ")}` : "";

  const out: Array<ReadonlyArray<string>> = [
    [`${paint.bold(`step ${s.step}`)}${paint.dim(" · ")}${timeText}${tabText}${label}`],
  ];

  for (let idx = 0; idx < rows.length; idx += 1) {
    const row = rows[idx];

    if (row !== undefined) out.push(renderCompactRow(row, idx === rows.length - 1, paint));
  }

  return out;
};

/**
 * Formats non-plumbing (`!includeAll`) step units for `traceDocument`.
 */
export const compactStepUnits = (
  view: TraceView<string, AnyDefinition, boolean, boolean>,
  meta: TraceMeta,
  options: TraceViewOptions,
  brokenByStep: ReadonlyMap<number, ReadonlyArray<string>>,
  paint: Paint,
) => {
  const multiTab = view.summary.tabs.length > 1;
  const childEvents = view.events.filter((event) => event.kind !== "step");
  const eventsByStep = new Map<number, Array<AnyEvent>>();

  for (const event of childEvents) {
    const list = eventsByStep.get(event.step);

    if (list === undefined) eventsByStep.set(event.step, [event]);
    else list.push(event);
  }

  const units: Array<ReadonlyArray<string>> = [];

  for (const s of view.steps) {
    if (units.length > 0) units.push([""]);

    units.push(
      ...stepUnitLines(
        s,
        eventsByStep.get(s.step) ?? [],
        meta,
        options,
        brokenByStep.get(s.step) ?? [],
        multiTab,
        paint,
      ),
    );
  }

  return units;
};
