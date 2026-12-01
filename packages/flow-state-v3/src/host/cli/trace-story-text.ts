import type { AnyDefinition } from "../../definition.ts";
import { compactStepUnits } from "../trace-default-steps.ts";
import { actorDisplayName, isCountedIssue } from "../trace-filters.ts";
import { type TraceMeta, traceMetaOf } from "../trace-meta.ts";
import type { TraceView, TraceViewEvent, TraceViewStep } from "../trace-view.ts";
import type { TraceTextOptions } from "../trace-text.ts";
import { counted, footer, type Paint, plainPaint, WIDTH, wrapWords } from "../text-layout.ts";

type View = TraceView<string, AnyDefinition, boolean, boolean>;

type AnyEvent = TraceViewEvent<AnyDefinition, boolean, boolean>;

const tabSummaryOf = (tabs: ReadonlyArray<string>) => {
  if (tabs.length === 0) return "0 tabs";

  if (tabs.length === 1) return "1 tab";

  return `${counted(tabs.length, "tab")} (${tabs.join(", ")})`;
};

const joinList = (items: ReadonlyArray<string>) => {
  if (items.length <= 1) return items[0] ?? "";

  if (items.length === 2) return `${items[0]} and ${items[1]}`;

  return `${items.slice(0, -1).join(", ")} and ${items.at(-1) ?? ""}`;
};

type StoryGroup =
  | {
      readonly kind: "ensures";
      readonly steps: ReadonlyArray<TraceViewStep>;
      readonly tab: string;
    }
  | {
      readonly kind: "reload";
      readonly steps: ReadonlyArray<TraceViewStep>;
      readonly tab: string;
    }
  | {
      readonly kind: "single";
      readonly step: TraceViewStep;
    };

const EMPTY_STEPS: ReadonlyArray<TraceViewStep> = [];

const isSimpleEnsure = (s: TraceViewStep, events: ReadonlyArray<AnyEvent>) =>
  s.label.startsWith("ensure ") &&
  events.every((e) => e.kind === "incarnated" || e.kind === "published");

const continuesEnsureGroup = (
  candidate: TraceViewStep,
  firstTab: string,
  byStep: ReadonlyMap<number, ReadonlyArray<AnyEvent>>,
) => candidate.tab === firstTab && isSimpleEnsure(candidate, byStep.get(candidate.step) ?? []);

const takeSimpleEnsures = (
  steps: ReadonlyArray<TraceViewStep>,
  startIndex: number,
  byStep: ReadonlyMap<number, ReadonlyArray<AnyEvent>>,
) => {
  const first = steps[startIndex];

  if (first === undefined || !isSimpleEnsure(first, byStep.get(first.step) ?? []))
    return EMPTY_STEPS;

  const group: Array<TraceViewStep> = [first];

  for (let i = startIndex + 1; i < steps.length; i += 1) {
    const next = steps[i];

    if (next === undefined || !continuesEnsureGroup(next, first.tab, byStep)) break;

    group.push(next);
  }

  return group;
};

const groupSteps = (
  steps: ReadonlyArray<TraceViewStep>,
  byStep: ReadonlyMap<number, ReadonlyArray<AnyEvent>>,
) => {
  const out: Array<StoryGroup> = [];

  for (let i = 0; i < steps.length; i += 1) {
    const s = steps[i];

    if (s === undefined) continue;

    if (s.label.startsWith("reload ")) {
      const next = steps[i + 1];

      if (next !== undefined && next.label.startsWith("ensure ")) {
        out.push({ kind: "reload", steps: [s, next], tab: next.tab });
        i += 1;
      } else {
        out.push({ kind: "reload", steps: [s], tab: s.tab });
      }

      continue;
    }

    const ensures = takeSimpleEnsures(steps, i, byStep);

    if (ensures.length > 1) {
      out.push({ kind: "ensures", steps: ensures, tab: s.tab });
      i += ensures.length - 1;
      continue;
    }

    out.push({ kind: "single", step: s });
  }

  return out;
};

const stepLeadSentence = (step: TraceViewStep, lines: ReadonlyArray<string>) => {
  if (step.label.startsWith("send ")) return `${step.label.slice("send ".length)}.`;

  if (step.label.startsWith("world ")) return `World setup: ${step.label.slice("world ".length)}.`;

  if (step.label.startsWith("advance")) return `Time ${step.label}.`;

  if (step.label.startsWith("checkpoint ")) {
    const body = lines.slice(1).map((l) => l.replace(/^\s*(?:│|╰─)\s*/u, "").trim());

    return `At ${step.label}${body.length === 0 ? "." : `, states: ${body.join("; ")}.`}`;
  }

  return `${step.label}.`;
};

const stepProseSentences = (step: TraceViewStep, lines: ReadonlyArray<string>) => {
  const sentences = [stepLeadSentence(step, lines)];

  if (step.label.startsWith("checkpoint ")) return sentences;

  for (const rawLine of lines.slice(1)) {
    const clean = rawLine.replace(/^\s*(?:│|╰─|!|×)\s*/u, "").trim();

    if (clean !== "") sentences.push(`${clean}.`);
  }

  return sentences;
};

const ensuresProse = (
  group: Extract<StoryGroup, { readonly kind: "ensures" }>,
  byStep: ReadonlyMap<number, ReadonlyArray<AnyEvent>>,
  multiTab: boolean,
  paint: Paint,
) => {
  const first = group.steps[0];
  const last = group.steps.at(-1);

  if (first === undefined || last === undefined) return { heading: "", text: "" };

  const heading = multiTab
    ? `steps ${first.step} to ${last.step} · ${group.tab}`
    : `steps ${first.step} to ${last.step}`;

  const started: Array<{ readonly actor: string; readonly state: string }> = [];

  for (const s of group.steps) {
    const pub = (byStep.get(s.step) ?? []).find(
      (e): e is Extract<AnyEvent, { readonly kind: "published" }> => e.kind === "published",
    );

    const target = s.label.slice("ensure ".length).split(" ")[0] ?? "";

    if (pub !== undefined)
      started.push({ actor: actorDisplayName(pub.actor, false), state: pub.state });
    else if (target !== "") started.push({ actor: target, state: "started" });
  }

  const actorsText = joinList(started.map((a) => a.actor));
  const statesText = joinList(started.map((a) => a.state));

  return { heading: paint.bold(heading), text: `${actorsText} start, in ${statesText}.` };
};

const recordReloadOrigin = (
  ev: Extract<AnyEvent, { readonly kind: "incarnated" }>,
  state: string,
  meta: TraceMeta,
  fresh: Array<string>,
  restored: Array<string>,
) => {
  const name = actorDisplayName(ev.actor, false);
  const origin = meta.incarnationOrigins.get(ev.seq);

  if (origin === "fresh") {
    fresh.push(state === "" ? name : `${name} starts fresh in ${state}`);

    return;
  }

  if (origin === "restored") restored.push(state === "" ? name : `${name} (${state})`);
};

const reloadOrigins = (
  steps: ReadonlyArray<TraceViewStep>,
  byStep: ReadonlyMap<number, ReadonlyArray<AnyEvent>>,
  meta: TraceMeta,
) => {
  const fresh: Array<string> = [];
  const restored: Array<string> = [];

  for (const s of steps) {
    const evs = byStep.get(s.step) ?? [];

    for (let i = 0; i < evs.length; i += 1) {
      const ev = evs[i];

      if (ev?.kind !== "incarnated") continue;

      const published = evs
        .slice(i + 1)
        .find(
          (e): e is Extract<AnyEvent, { readonly kind: "published" }> =>
            e.kind === "published" && e.actor === ev.actor,
        );

      const state = published === undefined ? "" : published.state;

      recordReloadOrigin(ev, state, meta, fresh, restored);
    }
  }

  return { fresh, restored };
};

const isOriginLine = (clean: string) => {
  const body = clean.replace(/^\[[^\]]+\]\s+/u, "");

  if (body.startsWith("also back:")) return true;

  return !body.includes(":") && !body.includes("·") && /\s+(?:fresh|restored)$/u.test(body);
};

const reloadFollowupSentences = (
  steps: ReadonlyArray<TraceViewStep>,
  unitByStep: ReadonlyMap<number, ReadonlyArray<string>>,
) =>
  steps.flatMap((s) =>
    (unitByStep.get(s.step) ?? [])
      .slice(1)
      .map((rawLine) => rawLine.replace(/^\s*(?:│|╰─|!|×)\s*/u, "").trim())
      .filter((clean) => clean !== "" && !isOriginLine(clean))
      .map((clean) => `${clean}.`),
  );

const reloadProse = (
  group: Extract<StoryGroup, { readonly kind: "reload" }>,
  byStep: ReadonlyMap<number, ReadonlyArray<AnyEvent>>,
  unitByStep: ReadonlyMap<number, ReadonlyArray<string>>,
  meta: TraceMeta,
  paint: Paint,
) => {
  const first = group.steps[0];
  const last = group.steps.at(-1);

  if (first === undefined || last === undefined) return { heading: "", text: "" };

  const heading =
    first.step === last.step
      ? `step ${first.step} · reload`
      : `steps ${first.step} to ${last.step} · reload`;

  const newTab = meta.reloadNextTab.get(first.step) ?? last.tab;
  const parts = [`Tab ${first.tab} is replaced by ${newTab}.`];
  const { fresh, restored } = reloadOrigins(group.steps, byStep, meta);

  if (fresh.length > 0) parts.push(`${fresh.join("; ")}.`);

  if (restored.length > 0) parts.push(`${joinList(restored)} restored.`);

  parts.push(...reloadFollowupSentences(group.steps, unitByStep));

  return { heading: paint.bold(heading), text: parts.join(" ") };
};

const proseForGroup = (
  group: StoryGroup,
  byStep: ReadonlyMap<number, ReadonlyArray<AnyEvent>>,
  unitByStep: ReadonlyMap<number, ReadonlyArray<string>>,
  view: View,
  paint: Paint,
) => {
  if (group.kind === "ensures")
    return ensuresProse(group, byStep, view.summary.tabs.length > 1, paint);

  if (group.kind === "reload")
    return reloadProse(group, byStep, unitByStep, traceMetaOf(view), paint);

  const s = group.step;
  const tabPart = view.summary.tabs.length > 1 ? ` · ${s.tab}` : "";
  const timePart = s.now === 0 ? "" : ` · @${s.now}ms`;
  const heading = paint.bold(`step ${s.step}${tabPart}${timePart}`);

  return { heading, text: stepProseSentences(s, unitByStep.get(s.step) ?? []).join(" ") };
};

const EMPTY_LINES: ReadonlyArray<string> = [];

const stepBlockLines = (compactUnits: ReadonlyArray<ReadonlyArray<string>>, stepNum: number) => {
  const headerIndex = compactUnits.findIndex((u) => (u[0] ?? "").startsWith(`step ${stepNum} `));

  if (headerIndex < 0) return EMPTY_LINES;

  const lines: Array<string> = [];

  for (let j = headerIndex; j < compactUnits.length; j += 1) {
    const u = compactUnits[j];

    if (u === undefined) break;

    if (j > headerIndex && (u[0]?.startsWith("step ") || u[0] === "")) break;

    lines.push(...u);
  }

  return lines;
};

const unitLinesByStep = (
  steps: ReadonlyArray<TraceViewStep>,
  compactUnits: ReadonlyArray<ReadonlyArray<string>>,
) => {
  const out = new Map<number, ReadonlyArray<string>>();

  for (const s of steps) out.set(s.step, stepBlockLines(compactUnits, s.step));

  return out;
};

const eventsByStepMap = (
  viewEvents: ReadonlyArray<TraceViewEvent<AnyDefinition, boolean, boolean>>,
) => {
  const byStep = new Map<number, Array<AnyEvent>>();

  for (const e of viewEvents) {
    if (e.kind === "step") continue;

    const list = byStep.get(e.step);

    if (list === undefined) byStep.set(e.step, [e]);
    else list.push(e);
  }

  return byStep;
};

const endingSummaryParts = (events: ReadonlyArray<AnyEvent>, issues: number) => {
  const unknowns = events.filter(
    (e): e is Extract<AnyEvent, { readonly kind: "ended" }> =>
      e.kind === "ended" && e.channel === "unknown",
  );

  const parts: Array<string> = [];

  if (issues > 0 || unknowns.length === 0) parts.push(counted(issues, "issue"));

  if (unknowns.length === 1 && unknowns[0] !== undefined)
    parts.push(`1 unknown ending (step ${unknowns[0].step}, ${unknowns[0].op})`);
  else if (unknowns.length > 1) parts.push(`${unknowns.length} unknown endings`);

  return parts;
};

/**
 * Narrative prose blocks and footer for `--view story` in parts.
 */
export const traceStoryDocument = (
  view: View,
  options: TraceTextOptions,
  paint: Paint,
  brokenByStep: ReadonlyMap<number, ReadonlyArray<string>> = new Map(),
) => {
  const compactUnits = compactStepUnits(view, traceMetaOf(view), options, brokenByStep, plainPaint);
  const unitByStep = unitLinesByStep(view.steps, compactUnits);
  const byStep = eventsByStepMap(view.events);
  const groups = groupSteps(view.steps, byStep);

  const blocks: Array<string> = [
    `${paint.bold(`story ${view.summary.story}`)}${paint.dim(" · ")}${tabSummaryOf(view.summary.tabs)}`,
  ];

  let sectionNum = 0;

  for (const group of groups) {
    const { heading, text } = proseForGroup(group, byStep, unitByStep, view, paint);

    if (heading === "") continue;

    sectionNum += 1;
    blocks.push("", `${String(sectionNum).padStart(2)}  ${heading}`);

    for (const line of wrapWords(text, WIDTH - 4)) blocks.push(`    ${line}`);
  }

  const events = view.events.filter((e) => e.kind !== "step");
  const turns = events.filter((e) => e.kind === "turn").length;
  const denials = events.filter((e) => e.kind === "denied").length;
  const endingParts = endingSummaryParts(events, events.filter(isCountedIssue).length);

  const summary = `passed · ${[counted(turns, "turn"), counted(denials, "denial"), ...endingParts].join(" · ")}`;

  return { body: blocks, footer: footer("ok", summary, paint) };
};

/**
 * Formats a trace in narrative prose blocks (`--view story`).
 */
export const formatTraceStoryText = (
  view: View,
  options: TraceTextOptions,
  paint: Paint,
  brokenByStep: ReadonlyMap<number, ReadonlyArray<string>> = new Map(),
) => {
  const { body, footer: end } = traceStoryDocument(view, options, paint, brokenByStep);

  return [...body, ...end].join("\n");
};
