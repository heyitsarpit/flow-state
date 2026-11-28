import { Option } from "effect";
import { escaped } from "../../render.ts";
import type { StoryRun } from "../testing/run.ts";
import { actorDisplayName } from "../trace-sanitize.ts";
import { traceViewOfTrace } from "../trace-view.ts";
import {
  counted,
  footer,
  framed,
  markOf,
  optionalText,
  type Paint,
  railList,
  sectionHeader,
  WIDTH,
  wrapWords,
} from "../text-layout.ts";
import type { Found } from "./discover.ts";

/**
 * Where a run that could not finish stopped: its fault's code and summary, and its step and
 * virtual time when it had reached one.
 */
export type Stopped = {
  readonly code: string;
  readonly summary: string;
  readonly step: Option.Option<number>;
  readonly now: Option.Option<number>;
};

/**
 * A run refused before its end: the fault, the trace's recent events and the trace to read next.
 */
export const refusalText = (
  storyId: string,
  stopped: Stopped,
  recent: ReadonlyArray<string>,
  paint: Paint,
) => {
  const id = escaped(storyId);
  const step = Option.filter(stopped.step, (n) => n >= 0);
  const clock = optionalText(stopped.now, (now) => ` (@${now}ms)`);
  const where = optionalText(step, (n) => `step ${n}${clock}`);

  const next = Option.match(step, {
    onNone: () => `flow trace ${id} --issues`,
    onSome: (n) => `flow trace ${id} --step ${Math.max(0, n - 1)}..${n}`,
  });

  const failedAt = where === "" ? "(before step 0)" : `at ${where}`;

  const recentRail = recent.length === 0 ? [] : ["recent:", ...recent.map((line) => `  ${line}`)];

  return [
    sectionHeader(
      `story ${id}`,
      `${markOf("error", paint)} ${paint.bold("FAILED")} ${failedAt}`,
      paint,
    ),
    ...framed(
      `  ${markOf("error", paint)} ${paint.bold(stopped.code)}`,
      [escaped(stopped.summary), ...recentRail],
      { label: "next", text: next },
      paint,
    ),
    "",
    ...footer("error", `${id} aborted · ${where === "" ? "before step 0" : where}`, paint),
  ].join("\n");
};

/**
 * A passing `story run`: its totals, then each checkpoint's name, sequence and virtual time with
 * its actors or the work left unsettled.
 */
export const storyRunPassText = (id: string, ran: StoryRun<string>, paint: Paint) => {
  const view = traceViewOfTrace(ran.trace, ran.checkpoints);
  const s = view.summary;
  const story = escaped(id);

  const totals = [
    counted(s.steps, "step"),
    counted(s.turns, "turn"),
    counted(s.denials, "denial"),
    counted(s.issues, "issue"),
  ].join(", ");

  const width = view.checkpoints.reduce((max, cp) => Math.max(max, cp.name.length), 0) + 2;
  const unsettledOf = (name: string) => ran.checkpoints[name]?.unsettled.length ?? 0;

  const checkpoints = view.checkpoints.map((cp, index) => {
    const last = index === view.checkpoints.length - 1;

    const actors = Object.entries(cp.actors)
      .map(([actor, snap]) => `${actorDisplayName(actor, false)}=${snap.state}`)
      .join(", ");

    const unsettled = unsettledOf(cp.name);

    const lead = `checkpoint ${paint.bold(cp.name.padEnd(width))}${paint.dim(`#${cp.seq}`.padEnd(6))}${paint.dim(`@${cp.now}ms`.padEnd(10))}`;
    const head = last ? paint.dim("  ╰─ ") : `${paint.dim("  │")} `;
    const indent = last ? "      " : `${paint.dim("  │")}   `;
    const inline = 5 + 11 + width + 16 + actors.length <= WIDTH;

    if (unsettled === 0 && inline) return [`${head}${lead}${actors}`];

    const note = unsettled === 0 ? "" : `${markOf("warn", paint)} ${unsettled} unsettled`;

    return [
      `${head}${lead}${note}`.trimEnd(),
      ...wrapWords(actors, WIDTH - 6).map((line) => `${indent}${line}`),
    ];
  });

  const withUnsettled = view.checkpoints.filter((cp) => unsettledOf(cp.name) > 0).length;

  return [
    sectionHeader(`story ${story}`, `${markOf("ok", paint)} ok  (${totals})`, paint),
    ...checkpoints.flat(),
    "",
    ...footer(
      "ok",
      `${story} passed · ${counted(view.checkpoints.length, "checkpoint")}${withUnsettled === 0 ? "" : ` (${withUnsettled} with unsettled work)`}`,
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

  const scope = Option.match(app, {
    onNone: () => `${counted(named.length, "app")}, ${standalone.length} standalone`,
    onSome: (id) => `app ${escaped(id)}`,
  });

  const empty = Option.match(app, {
    onNone: () => [],
    onSome: (id) => [
      sectionHeader(escaped(id), "0 stories", paint),
      ...railList([`no stories listed for app ${escaped(id)}`], paint),
      "",
    ],
  });

  return [
    ...(found.length === 0
      ? empty
      : sections.flatMap(([name, ids]) => [
          sectionHeader(escaped(name), counted(ids.length, "story", "stories"), paint),
          ...railList(ids, paint),
          "",
        ])),
    ...footer("ok", `${counted(found.length, "story", "stories")} listed · ${scope}`, paint),
  ].join("\n");
};
