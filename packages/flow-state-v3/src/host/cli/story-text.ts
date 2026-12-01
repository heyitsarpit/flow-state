import { Option } from "effect";
import { escaped } from "../../render.ts";
import type { StoryRun } from "../testing/run.ts";
import { actorDisplayName } from "../trace-filters.ts";
import { traceViewOfTrace } from "../trace-view.ts";
import { cliRedactedOf } from "../trace-redact.ts";
import {
  counted,
  footer,
  framed,
  markOf,
  optionalText,
  type Paint,
  present,
  railList,
  WIDTH,
  wrapWords,
} from "../text-layout.ts";
import type { Found } from "./discover.ts";

/**
 * Where a run that could not finish stopped: its fault's code, summary, step summary label, and
 * virtual time when it had reached one.
 */
export type Stopped = {
  readonly code: string;
  readonly summary: string;
  readonly step: Option.Option<number>;
  readonly now: Option.Option<number>;
  readonly stepLabel: Option.Option<string>;
};

const scriptAnchor = (stopped: Stopped, where: string) => {
  const code = stopped.code;

  if (code === "SchemaValidation") {
    const stepText = Option.match(stopped.stepLabel, {
      onNone: () => "",
      onSome: (label) => ` · ${escaped(label)}`,
    });

    const cleanSummary = escaped(stopped.summary).replace(/\s+of\s+\S+(?=\s+is\b)/u, "");

    return `${code}${stepText} (${where}): ${cleanSummary}`;
  }

  if (code.startsWith("StoryInvalidCommand")) {
    const desc =
      stopped.summary === "send after disposeRuntime"
        ? "the Story script sends after disposeRuntime"
        : escaped(stopped.summary);

    return `${code} · ${desc} (${where})`;
  }

  return `${code} · ${escaped(stopped.summary)} (${where})`;
};

/**
 * A run refused before its end: the fault, the events before it, and the trace to read next.
 */
export const refusalText = (
  storyId: string,
  stopped: Stopped,
  before: ReadonlyArray<string>,
  paint: Paint,
) => {
  const id = escaped(storyId);
  const step = Option.filter(stopped.step, (n) => n >= 0);
  const where = Option.match(step, { onNone: () => "before step 0", onSome: (n) => `step ${n}` });

  const next = Option.match(step, {
    onNone: () => `flow trace ${id} --issues`,
    onSome: (n) =>
      n === 0 ? `flow trace ${id} --step 0` : `flow trace ${id} --step ${Math.max(0, n - 1)}..${n}`,
  });

  const beforeRail =
    before.length === 0 ? [] : ["before it:", ...before.map((line) => `  ${line}`)];

  const anchor = scriptAnchor(stopped, where);

  const aborted = Option.match(step, {
    onNone: () => "before step 0",
    onSome: (n) => `at step ${n}`,
  });

  return [
    `story ${id}`,
    "",
    ...framed(
      `  ${markOf("error", paint)} ${paint.bold(anchor)}`,
      beforeRail,
      { label: "next", text: next },
      paint,
    ),
    "",
    ...footer(
      "error",
      `aborted ${aborted} · an error in the Story's script, not in the machines`,
      paint,
    ),
  ].join("\n");
};

const unknownSummary = (count: number) =>
  count === 1 ? "1 unknown ending" : `${count} unknown endings`;

/**
 * A passing `story run`: its checkpoints cleanly aligned with readable actors, then one summary
 * footer matching JSON `summary` counts.
 */
export const storyRunPassText = (id: string, ran: StoryRun<string>, paint: Paint) => {
  const view = traceViewOfTrace(cliRedactedOf(ran.trace), ran.checkpoints);
  const s = view.summary;
  const story = escaped(id);
  const width = view.checkpoints.reduce((max, cp) => Math.max(max, cp.name.length), 0) + 2;

  const timeWidth =
    view.checkpoints.reduce((max, cp) => Math.max(max, `@${cp.now}ms`.length), 0) + 2;

  const unsettledOf = (name: string) => ran.checkpoints[name]?.unsettled.length ?? 0;

  const checkpoints = view.checkpoints.map((cp, index) => {
    const last = index === view.checkpoints.length - 1;

    const actors = Object.entries(cp.actors)
      .map(([actor, snap]) => `${actorDisplayName(actor, false)} ${snap.state}`)
      .join(" · ");

    const unsettled = unsettledOf(cp.name);
    const lead = `${paint.bold(cp.name.padEnd(width))}${paint.dim(`@${cp.now}ms`.padEnd(timeWidth))}`;
    const head = last ? paint.dim("  ╰─ ") : `${paint.dim("  │")} `;
    const indent = last ? "     " : `${paint.dim("  │")}  `;
    const inline = 5 + width + timeWidth + actors.length <= WIDTH;

    if (unsettled === 0 && inline) return [`${head}${lead}${actors}`];

    const note = unsettled === 0 ? "" : `${markOf("warn", paint)} ${unsettled} unsettled`;

    return [
      `${head}${lead}${note}`.trimEnd(),
      ...wrapWords(actors, WIDTH - 5).map((line) => `${indent}${line}`),
    ];
  });

  const issueText = s.issues === 0 ? "" : counted(s.issues, "issue");

  const issuePart =
    s.unknowns > 0
      ? present([issueText, unknownSummary(s.unknowns)])
      : [counted(s.issues, "issue")];

  const withUnsettled = view.checkpoints.filter((cp) => unsettledOf(cp.name) > 0).length;

  const tally = [
    counted(s.steps, "step"),
    counted(s.turns, "turn"),
    counted(s.denials, "denial"),
    ...issuePart,
    counted(view.checkpoints.length, "checkpoint"),
  ].join(" · ");

  const checkpointLines =
    view.checkpoints.length === 0 ? [] : ["", paint.bold("checkpoints"), ...checkpoints.flat()];

  return [
    `story ${story}`,
    ...checkpointLines,
    ...footer(
      "ok",
      `passed · ${tally}${withUnsettled === 0 ? "" : ` (${withUnsettled} with unsettled work)`}`,
      paint,
    ),
  ].join("\n");
};

/**
 * The Stories a listing found, grouped by app in order of first appearance, those of no app last.
 */
export const storyListText = (
  found: ReadonlyArray<Found>,
  app: Option.Option<string>,
  paint: Paint,
) => {
  const groups = new Map<string, Array<string>>();

  for (const story of found) {
    const name = Option.getOrElse(story.app, () => "");
    const group = groups.get(name);

    if (group === undefined) groups.set(name, [escaped(story.id)]);
    else group.push(escaped(story.id));
  }

  const named = [...groups.entries()].filter(([name]) => name !== "");
  const standalone = groups.get("") ?? [];

  const sections = [...named, ["standalone", standalone] as const].filter(
    ([, ids]) => ids.length > 0,
  );

  const summary = Option.match(app, {
    onNone: () =>
      `${counted(found.length, "story", "stories")} · ${counted(named.length, "app")}${optionalText(
        standalone.length > 0 ? Option.some(standalone.length) : Option.none(),
        (n) => ` · ${n} standalone`,
      )}`,
    onSome: (id) => `${counted(found.length, "story", "stories")} · app ${escaped(id)}`,
  });

  const empty = Option.match(app, {
    onNone: () => [],
    onSome: (id) => [`${paint.bold(escaped(id))}${paint.dim(" · ")}0 stories`, ""],
  });

  return [
    ...(found.length === 0
      ? empty
      : sections.flatMap(([name, ids]) => [
          `${paint.bold(escaped(name))}${paint.dim(" · ")}${counted(ids.length, "story", "stories")}`,
          ...railList(ids, paint),
          "",
        ])),
    ...footer("ok", summary, paint),
  ].join("\n");
};
