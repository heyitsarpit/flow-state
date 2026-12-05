// @effect-diagnostics unstableApiUsage:off -- verdict formatting resolves project paths through effect/cli Path service.
import { Console, Data, Effect, Option, Path, Predicate } from "effect";
import type { Compiled } from "../../core/compiled.ts";
import { Evidence } from "../../core/evidence.ts";
import { parseOwner } from "../../core/record-key.ts";
import { type ActorId, actorKey, sameActor } from "../../core/world.ts";
import { compiledOption } from "../../compiled-of.ts";
import { escaped } from "../../render.ts";
import { actorDisplayName, matchesActor } from "../trace-filters.ts";
import { cliRedactedOf, cliRedactorOf, redactorOf } from "../trace-redact.ts";
import { traceDocument } from "../trace-text.ts";
import { traceStoryDocument } from "./trace-story-text.ts";
import { type TraceEvent, TraceRecord } from "../trace-record.ts";
import { type TraceViewOptions, traceViewOfTrace } from "../trace-view.ts";
import type { Broken, StoryFailed, Verdict } from "../testing/verdict.ts";
import { footer, framed, markOf, type Paint, railLines } from "../text-layout.ts";
import type { Found } from "./discover.ts";
import { type EnvelopeStatus, writeJsonOut } from "./envelope.ts";
import { locator, type RuleLocation } from "./locate.ts";
import { failureSummaryLine, horizonCard, storyRunData, verdictToJson } from "./story-refusal.ts";
import { currentPaint } from "./text.ts";

/**
 * Failure raised when a CLI Story verdict or trace contains broken rules, `neverBroke`, or hits
 * an unfinished turn/settle limit (`exit 1`).
 */
export class StoryVerdictFailed extends Data.TaggedError("StoryVerdictFailed")<{
  readonly verdict: Verdict;
}> {}

// FLOW_STATE_ALLOW_UNKNOWN: machine exports in app config are matched by identity in locator.
type MachineEntry = {
  readonly id: string;
  readonly value: Option.Option<unknown>;
  readonly compiled: Compiled;
};

type LocatedCard = {
  readonly mark: "error" | "warn";
  readonly label: string;
  readonly subject: string;
  readonly body: ReadonlyArray<string>;
  readonly close: { readonly label: "next" | "help"; readonly text: string };
};

const EMPTY_BODY: ReadonlyArray<string> = [];

const collectPlacedFragments = (
  compiled: Compiled,
  seen: Set<string>,
  out: Array<MachineEntry>,
) => {
  for (const slot of compiled.slots) {
    const frag = slot.fragment;

    if (!seen.has(frag.id)) {
      seen.add(frag.id);
      out.push({ id: frag.id, value: Option.none(), compiled: frag });
    }

    collectPlacedFragments(frag, seen, out);
  }
};

const machinesOfStory = (story: Found) => {
  const out: Array<MachineEntry> = [];
  const seen = new Set<string>();

  for (const value of Object.values(story.subject.config.app.machines)) {
    const compiled = compiledOption(value);

    if (Option.isNone(compiled)) continue;

    if (!seen.has(compiled.value.id)) {
      seen.add(compiled.value.id);
      out.push({ id: compiled.value.id, value: Option.some(value), compiled: compiled.value });
    }

    collectPlacedFragments(compiled.value, seen, out);
  }

  return out;
};

const ruleOwnerMachine = (story: Found, ruleName: string) => {
  for (const entry of machinesOfStory(story)) {
    if (Option.isNone(entry.compiled.rules)) continue;

    const rules = entry.compiled.rules.value;

    if (
      rules.invariants.some((r) => r.id === ruleName) ||
      rules.turns.some((r) => r.id === ruleName)
    )
      return Option.some(entry);
  }

  return Option.none<MachineEntry>();
};

const evidenceActor = (record: Option.Option<TraceRecord>) => {
  if (Option.isNone(record) || !TraceRecord.$is("Runtime")(record.value))
    return Option.none<ActorId>();

  const ev = record.value.evidence;

  return Predicate.hasProperty(ev, "actor") &&
    Predicate.isObject(ev.actor) &&
    Predicate.hasProperty(ev.actor, "machine") &&
    Predicate.hasProperty(ev.actor, "name") &&
    Predicate.isString(ev.actor.machine) &&
    Predicate.isString(ev.actor.name)
    ? Option.some({ machine: ev.actor.machine, name: ev.actor.name })
    : Option.none<ActorId>();
};

const turnAtStep = (events: ReadonlyArray<TraceEvent>, step: number, target: ActorId) => {
  for (const ev of events) {
    if (
      ev.step === step &&
      TraceRecord.$is("Runtime")(ev.record) &&
      Evidence.$is("Turn")(ev.record.evidence) &&
      sameActor(ev.record.evidence.actor, target)
    )
      return Option.some(ev.record.evidence);
  }

  return Option.none();
};

const publishedAtStep = (events: ReadonlyArray<TraceEvent>, step: number, target: ActorId) => {
  for (const ev of events) {
    if (
      ev.step === step &&
      TraceRecord.$is("Runtime")(ev.record) &&
      Evidence.$is("Published")(ev.record.evidence) &&
      sameActor(ev.record.evidence.actor, target)
    )
      return Option.some(ev.record.evidence);
  }

  return Option.none();
};

const turnSummaryForBreak = (
  events: ReadonlyArray<TraceEvent>,
  broken: Broken,
  actor: Option.Option<ActorId>,
) => {
  if (!broken.summary.includes("returned false") || Option.isNone(actor))
    return Option.none<string>();

  const target = actor.value;
  const label = actorDisplayName(actorKey(target), false);
  const turn = turnAtStep(events, broken.step, target);

  if (Option.isSome(turn)) {
    const { event, from, to } = turn.value;

    const move =
      from === to
        ? `${escaped(event)} ran in ${escaped(to)} on ${label}`
        : `${escaped(event)} moved ${label} ${escaped(from)} -> ${escaped(to)}`;

    return Option.some(`after step ${broken.step}, ${move}, and the rule returned false`);
  }

  return Option.map(
    publishedAtStep(events, broken.step, target),
    (pub) =>
      `after step ${broken.step}, ${label} was in ${escaped(pub.state)}, and the rule returned false`,
  );
};

const snippetLines = (loc: RuleLocation) => {
  const maxWidth = Math.max(2, String(loc.snippet.at(-1)?.number ?? loc.line).length);

  return loc.snippet.map(
    ({ number, text }) => `${String(number).padStart(maxWidth)} │ ${escaped(text)}`,
  );
};

const shortRuleName = (rule: string, machineId: string) => {
  if (machineId !== "" && rule.startsWith(`${machineId}.`)) return rule.slice(machineId.length + 1);

  const slash = rule.indexOf("/");
  const dot = slash >= 0 ? rule.indexOf(".", slash) : rule.indexOf(".");

  return dot >= 0 ? rule.slice(dot + 1) : rule;
};

const brokenCard = (
  broken: Broken,
  story: Found,
  events: ReadonlyArray<TraceEvent>,
  locateRule: (
    machine: Option.Option<MachineEntry>,
    rule: string,
    machineId: string,
  ) => Option.Option<RuleLocation>,
) => {
  const actor = Option.orElse(evidenceActor(Option.fromUndefinedOr(broken.evidence[0])), () =>
    Option.map(parseOwner(broken.at), ({ machine, name }) => ({ machine, name })),
  );

  const owner = Option.orElse(ruleOwnerMachine(story, broken.rule), () =>
    Option.flatMap(actor, (a) =>
      Option.fromUndefinedOr(machinesOfStory(story).find((m) => m.id === a.machine)),
    ),
  );

  const machineLabel = Option.match(owner, {
    onSome: (m) => escaped(m.id),
    onNone: () =>
      Option.match(actor, { onSome: (a) => escaped(a.machine), onNone: () => escaped(broken.at) }),
  });

  const displayRule = shortRuleName(broken.rule, machineLabel);
  const loc = locateRule(owner, displayRule, machineLabel);

  const place = Option.match(loc, {
    onNone: () => "",
    onSome: (l) => ` (${l.file}:${l.line})`,
  });

  const subject =
    broken.rule === "RuleThrew"
      ? `${escaped(broken.rule)}  step ${broken.step} · ${actorDisplayName(escaped(broken.at), false)}`
      : `${escaped(displayRule)}, your rule on ${machineLabel}${place}`;

  const reason = Option.getOrElse(turnSummaryForBreak(events, broken, actor), () =>
    railLines(escaped(broken.summary)).join(" "),
  );

  return {
    mark: "error" as const,
    label: "broken",
    subject,
    body: [...Option.match(loc, { onNone: () => [], onSome: snippetLines }), ...railLines(reason)],
    close: {
      label: "next" as const,
      text: `flow trace ${escaped(story.id)} --step ${Math.max(0, broken.step)} --full   (memory at the failing step)`,
    },
  };
};

const neverBrokeCard = (
  rule: string,
  story: Found,
  locateRule: (
    machine: Option.Option<MachineEntry>,
    rule: string,
    machineId: string,
  ) => Option.Option<RuleLocation>,
) => {
  const owner = ruleOwnerMachine(story, rule);

  const machineId = Option.match(owner, {
    onNone: () => "",
    onSome: (m) => escaped(m.id),
  });

  const displayRule = shortRuleName(rule, machineId);
  const loc = locateRule(owner, displayRule, machineId);

  const place = Option.match(loc, {
    onNone: () => "",
    onSome: (l) => ` (${l.file}:${l.line})`,
  });

  const onMachine = machineId === "" ? "" : `, your rule on ${machineId}`;

  return {
    mark: "warn" as const,
    label: "neverBroke",
    subject: `${escaped(displayRule)}${onMachine}${place}`,
    body: ["the Story lists it in expectBroken, but it never broke in a run that finished"],
    close: {
      label: "help" as const,
      text: `Remove ${escaped(displayRule)} from expectBroken, or make the Story reach the failing path.`,
    },
  };
};

const buildCards = Effect.fn("buildCards")(function* (
  root: string,
  story: Found,
  verdict: Verdict,
  events: ReadonlyArray<TraceEvent>,
) {
  const path = yield* Path.Path;
  const resolvedRoot = path.resolve(root);

  const loc = yield* Effect.option(
    locator(resolvedRoot, path.join(resolvedRoot, "flow.config.ts")),
  );

  const locateRule = (machine: Option.Option<MachineEntry>, rule: string, machineId: string) =>
    Option.flatMap(loc, (table) =>
      Option.orElse(
        Option.flatMap(machine, (entry) =>
          Option.flatMap(entry.value, (val) => table.rule(val, rule)),
        ),
        () => (machineId === "" ? Option.none() : table.ruleNamed(machineId, rule)),
      ),
    );

  return [
    ...verdict.broken.map((b) => brokenCard(b, story, events, locateRule)),
    ...verdict.neverBroke.map((rule) => neverBrokeCard(rule, story, locateRule)),
    ...Option.toArray(verdict.unfinished).map((limit) => ({
      mark: "warn" as const,
      label: "unfinished",
      subject:
        limit === "Turns"
          ? "the turn limit was reached before the run went quiet"
          : "the settle limit was reached before queued work drained",
      body: EMPTY_BODY,
      close: { label: "next" as const, text: `flow trace ${escaped(story.id)} --issues` },
    })),
    ...Option.toArray(verdict.inconclusive).map((horizon) => {
      const { subject, text, help } = horizonCard(horizon);

      return {
        mark: "warn" as const,
        label: "inconclusive",
        subject,
        body: [text],
        close: { label: "help" as const, text: help },
      };
    }),
  ];
});

const renderCardLines = (card: LocatedCard, includeLabel: boolean, paint: Paint) => {
  const lead = includeLabel
    ? `  ${markOf(card.mark, paint)} ${paint.bold(card.label)}  ${card.subject}`
    : `  ${markOf(card.mark, paint)} ${card.subject}`;

  return framed(lead, card.body, card.close, paint);
};

const jsonVerdict = (failed: StoryFailed) => redactorOf(failed.run.trace).value(failed.verdict);

const textVerdict = (failed: StoryFailed) => cliRedactorOf(failed.run.trace).value(failed.verdict);

/**
 * Emits a `story run` verdict failure to stdout and fails with {@link StoryVerdictFailed} (`exit 1`).
 */
export const emitStoryVerdictFailure = Effect.fn("emitStoryVerdictFailure")(function* (
  root: string,
  story: Found,
  failed: StoryFailed,
  format: "text" | "json",
) {
  const redactedJson = jsonVerdict(failed);
  const status: EnvelopeStatus = Option.isSome(redactedJson.unfinished) ? "incomplete" : "failed";

  if (format === "json") {
    yield* writeJsonOut(
      "story run",
      status,
      storyRunData(story.id, status, failed.run, verdictToJson(redactedJson)),
    );

    return yield* new StoryVerdictFailed({ verdict: redactedJson });
  }

  const paint = yield* currentPaint;
  const shown = textVerdict(failed);
  const mark = status === "incomplete" ? "warn" : "error";
  const cards = yield* buildCards(root, story, shown, cliRedactedOf(failed.run.trace).events);

  const lines = [
    `story ${escaped(story.id)}`,
    "",
    ...cards.flatMap((card) => [...renderCardLines(card, true, paint), ""]),
    ...footer(mark, failureSummaryLine(shown), paint),
  ];

  yield* Console.log(lines.join("\n"));

  return yield* new StoryVerdictFailed({ verdict: redactedJson });
});

const inRange = (step: number, range: TraceViewOptions["step"]) => {
  if (range === undefined) return true;

  return Predicate.isNumber(range) ? step === range : step >= range.from && step <= range.to;
};

const brokenStepsMap = (verdict: Verdict, viewOptions: TraceViewOptions) => {
  const actorFilter = viewOptions.actor;
  const map = new Map<number, Array<string>>();

  for (const broken of verdict.broken) {
    if (!inRange(broken.step, viewOptions.step)) continue;

    const actor = Option.orElse(evidenceActor(Option.fromUndefinedOr(broken.evidence[0])), () =>
      Option.map(parseOwner(broken.at), ({ machine, name }) => ({ machine, name })),
    );

    const actorStr = Option.match(actor, {
      onNone: () => escaped(broken.at),
      onSome: (a) => escaped(actorKey(a)),
    });

    if (actorFilter !== undefined && !matchesActor(actorStr, actorFilter)) continue;

    const existing = map.get(broken.step);

    if (existing === undefined) map.set(broken.step, [broken.rule]);
    else existing.push(broken.rule);
  }

  return map;
};

const unfilteredSteps = (cliTrace: ReturnType<typeof cliRedactedOf>, opts: TraceViewOptions) => {
  if (opts.step !== undefined && opts.actor !== undefined)
    return traceViewOfTrace(cliTrace, {}, { step: opts.step, actor: opts.actor }).steps;

  if (opts.step !== undefined) return traceViewOfTrace(cliTrace, {}, { step: opts.step }).steps;

  if (opts.actor !== undefined) return traceViewOfTrace(cliTrace, {}, { actor: opts.actor }).steps;

  return traceViewOfTrace(cliTrace, {}, {}).steps;
};

/**
 * Emits a `trace` verdict failure with its partial trace and verdict summary to stdout (`exit 1`).
 */
export const emitTraceVerdictFailure = Effect.fn("emitTraceVerdictFailure")(function* (
  root: string,
  story: Found,
  failed: StoryFailed,
  viewOptions: TraceViewOptions,
  limit: number,
  format: "text" | "json",
  viewMode: "text" | "story" = "text",
) {
  const redactedJson = jsonVerdict(failed);
  const status: EnvelopeStatus = Option.isSome(redactedJson.unfinished) ? "incomplete" : "failed";

  if (format === "json") {
    const view = traceViewOfTrace(failed.run.trace, failed.run.checkpoints, viewOptions);

    yield* writeJsonOut("trace", status, { ...view, verdict: verdictToJson(redactedJson) });

    return yield* new StoryVerdictFailed({ verdict: redactedJson });
  }

  const paint = yield* currentPaint;
  const options = { ...viewOptions, limit };
  const cliTrace = cliRedactedOf(failed.run.trace);
  const shown = textVerdict(failed);
  const brokenByStep = brokenStepsMap(shown, viewOptions);
  const baseView = traceViewOfTrace(cliTrace, {}, options);

  const existingSteps = new Set(baseView.steps.map((s) => s.step));
  const missingBrokenSteps = [...brokenByStep.keys()].filter((step) => !existingSteps.has(step));

  const view =
    missingBrokenSteps.length === 0
      ? baseView
      : {
          ...baseView,
          steps: [
            ...baseView.steps,
            ...unfilteredSteps(cliTrace, options).filter((s) =>
              missingBrokenSteps.includes(s.step),
            ),
          ].toSorted((a, b) => a.step - b.step),
        };

  const { body } =
    viewMode === "story"
      ? traceStoryDocument(view, options, paint, brokenByStep)
      : traceDocument(view, options, paint, brokenByStep);

  const cards = yield* buildCards(root, story, shown, cliTrace.events);
  const mark = status === "incomplete" ? "warn" : "error";

  const lines = [
    ...body,
    "",
    ...footer(mark, failureSummaryLine(shown), paint),
    ...cards.flatMap((card) => renderCardLines(card, false, paint)),
  ];

  yield* Console.log(lines.join("\n"));

  return yield* new StoryVerdictFailed({ verdict: redactedJson });
});
