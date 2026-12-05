import { Option } from "effect";
import { Evidence } from "../../core/evidence.ts";
import { escaped } from "../../render.ts";
import { scheduleBracket } from "../trace-diff-text.ts";
import { actorDisplayName } from "../trace-filters.ts";
import { type Trace, TraceRecord } from "../trace-record.ts";
import { cliRedactedCut, cliRedactorOf } from "../trace-redact.ts";
import { toJsonValue } from "../trace-sanitize.ts";
import type { Cut } from "../testing/run.ts";
import { StepData } from "../testing/steps.ts";
import { counted, footer, type Paint, present, railList, widthOf } from "../text-layout.ts";

const columns = (rows: ReadonlyArray<readonly [string, string]>) => {
  const width = Math.max(0, ...rows.map(([left]) => widthOf(left)));

  return rows.map(
    ([left, right], n) =>
      `${left}${" ".repeat(width - widthOf(left) + (n === rows.length - 1 ? 2 : 3))}${right}`,
  );
};

const ordinal = (n: number) => {
  const mod100 = n % 100;

  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;

  const mod10 = n % 10;

  if (mod10 === 1) return `${n}st`;

  if (mod10 === 2) return `${n}nd`;

  if (mod10 === 3) return `${n}rd`;

  return `${n}th`;
};

const callStatusText = (status: string) => {
  if (status === "dropped at response") return "response dropped";

  if (status === "dropped at request") return "request dropped";

  return status;
};

const unknownStepForOp = (trace: Trace, upToStep: number, op: string) => {
  let found = Option.none<number>();

  for (const ev of trace.events) {
    if (ev.step > upToStep || !TraceRecord.$is("Runtime")(ev.record)) continue;

    if (
      Evidence.$is("Ended")(ev.record.evidence) &&
      ev.record.evidence.channel === "unknown" &&
      ev.record.evidence.operation === op
    )
      found = Option.some(ev.step);
  }

  return found;
};

const reloadStepsForTab = (trace: Trace, upToStep: number, tabName: string) =>
  trace.events.flatMap((ev) =>
    ev.step <= upToStep &&
    TraceRecord.$is("Step")(ev.record) &&
    StepData.$is("reload")(ev.record.step) &&
    ev.record.step.tab.name === tabName
      ? [ev.step]
      : [],
  );

/**
 * Formats a checkpoint's cut alone (`trace --at <checkpoint>`): actors (saved or fresh on reload),
 * named held/in-flight lanes and owed endings, named timers, tab load summary, and ordinal calls.
 */
export const cutText = (
  _id: string,
  name: string,
  step: number,
  cut: Cut,
  trace: Trace,
  paint: Paint,
) => {
  const { actors, lanes, owed } = cut.inspection;
  const maxStep = trace.events.reduce((max, ev) => Math.max(max, ev.step), 0);
  const wholeRun = step >= maxStep;

  const actorRows = columns(
    actors.map((a) => {
      const saved = cut.records.stored.has(`actor/${a.actor}`);

      const persistNote = saved ? "saved on the device" : "not saved (starts fresh after a reload)";

      return [actorDisplayName(a.actor, false), `${escaped(a.snapshot.state)}  ${persistNote}`];
    }),
  );

  const laneRows: Array<readonly [string, string]> = lanes.map((lane) => {
    const unknownStep =
      lane.state === "Held" ? unknownStepForOp(trace, step, lane.operation) : Option.none<number>();

    const reason =
      lane.state === "Held"
        ? Option.match(unknownStep, {
            onNone: () => "held",
            onSome: (s) => `held: its ending is unknown (step ${s})`,
          })
        : "in flight";

    return ["lane", `${escaped(lane.operation)}, ${reason}`];
  });

  const owedRows: Array<readonly [string, string]> = owed.map((item) => [
    "owed",
    `${escaped(item.operation)}: ${item.channel} (${escaped(item.reason)})`,
  ]);

  const scheduleRows = actors.flatMap((actor) =>
    actor.schedules.map((sched) => {
      const keyStr = Option.match(sched.key, {
        onNone: () => "",
        onSome: (k) => scheduleBracket(toJsonValue(k)),
      });

      const detail =
        sched.status === "running"
          ? `due @${sched.dueAt}ms`
          : `paused by ${sched.pausedBy.join(", ")} (${sched.left}ms left)`;

      return ["timer", `${escaped(sched.name)}${keyStr}, ${detail}`] as const;
    }),
  );

  const owedList = [...laneRows, ...owedRows, ...scheduleRows];

  const owedSection =
    owedList.length === 0
      ? [`${paint.bold("owed")}     nothing in flight, no ending owed, no timer armed`]
      : [paint.bold("owed"), ...railList(columns(owedList), paint)];

  const tabTexts = Object.entries(cut.tabs).map(([tabName, tab]) => {
    const reloads = reloadStepsForTab(trace, step, tabName);

    if (tab.open <= 1) return `${escaped(tabName)}, loaded once`;

    const times = tab.open === 2 ? "twice" : `${tab.open} times`;
    const reloadAt = reloads.length > 0 ? ` (boot, then the reload at step ${reloads.at(-1)})` : "";

    return `${escaped(tabName)}, loaded ${times}${reloadAt}`;
  });

  const callsList =
    cut.calls.length <= 1
      ? cut.calls.map(
          (c) => [`${escaped(c.server)}.${escaped(c.endpoint)}`, callStatusText(c.status)] as const,
        )
      : cut.calls.map(
          (c, index) =>
            [
              `${escaped(c.server)}.${escaped(c.endpoint)}`,
              `${ordinal(index + 1)} call: ${callStatusText(c.status)}`,
            ] as const,
        );

  const callsSection =
    callsList.length === 0
      ? [`${paint.bold("calls")}    none`]
      : [paint.bold("calls"), ...railList(columns(callsList), paint)];

  const heldLanes = lanes.filter((l) => l.state === "Held").length;
  const activeLanes = lanes.length - heldLanes;

  const owedSummary = present([
    heldLanes === 0 ? "" : `${counted(heldLanes, "lane")} held`,
    activeLanes === 0 ? "" : `${counted(activeLanes, "lane")} in flight`,
    owed.length === 0 ? "" : counted(owed.length, "owed ending"),
    scheduleRows.length === 0 ? "" : counted(scheduleRows.length, "timer"),
  ]);

  const footerOwed = owedSummary.length === 0 ? "nothing owed" : owedSummary.join(" · ");

  return [
    `${paint.bold(`cut ${escaped(name)}`)}${paint.dim(" · ")}after step ${step}${paint.dim(" · ")}story time ${cut.now}ms${wholeRun ? " (the whole run)" : ""}`,
    "",
    paint.bold("actors"),
    ...railList(actorRows.length === 0 ? ["none"] : actorRows, paint),
    "",
    ...owedSection,
    `${paint.bold("tabs")}     ${tabTexts.join(" · ")}`,
    ...callsSection,
    ...footer(
      "ok",
      `passed · cut ${escaped(name)} · ${counted(actors.length, "actor")} · ${footerOwed}`,
      paint,
    ),
  ].join("\n");
};

/**
 * A checkpoint's cut as CLI text prints it: Schema-sensitive values shortened to `#xxxx`.
 */
// RETURN_TYPE: the Cut contract; the redactor's copy would name the app's definitions' types.
export const shownCut = (run: Trace, cut: Cut): Cut => {
  const redactor = cliRedactorOf(run);

  return redactor.value({
    ...cut,
    inspection: cliRedactedCut(run, cut.inspection),
    records: { ...cut.records, stored: new Map(redactor.value([...cut.records.stored])) },
  });
};
