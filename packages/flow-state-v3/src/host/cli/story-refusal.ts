import { Data, Effect, Option } from "effect";
import { Evidence } from "../../core/evidence.ts";
import { actorKey } from "../../core/world.ts";
import { type FlowError, flowError } from "../../error.ts";
import { escaped } from "../../render.ts";
import { type RunFault, runFaultDetails, type StoryRun } from "../testing/run.ts";
import { Horizon, StoryFailed, type Verdict } from "../testing/verdict.ts";
import { counted, type Paint, present } from "../text-layout.ts";
import { actorDisplayName } from "../trace-filters.ts";
import { sanitizedStepLabel } from "../trace-labels.ts";
import { type Trace, TraceRecord } from "../trace-record.ts";
import { cliRedactedOf, cliRedactorOf, redactorOf } from "../trace-redact.ts";
import type { JsonValue } from "../trace-sanitize.ts";
import { traceViewOfTrace } from "../trace-view.ts";
import type { Found } from "./discover.ts";
import type { EnvelopeStatus } from "./envelope.ts";
import { refusalText } from "./story-text.ts";

/**
 * Failure raised when a Story run fails before reaching a verdict (script fault or schema refusal, `exit 2`).
 */
export class StoryRunRefused extends Data.TaggedError("StoryRunRefused")<{
  readonly command: string;
  readonly error: FlowError;
  readonly data: JsonValue;
  readonly text: (paint: Paint) => string;
}> {}

const runRejected = (id: string) =>
  flowError([{ code: "RunFailed", path: ["story", id], details: {} }]);

const ignoreNote = () => "";

const runtimeNote = (evidence: Evidence) =>
  Evidence.$match(evidence, {
    Incarnated: ({ actor }) => `${actorDisplayName(escaped(actorKey(actor)), false)} started`,
    Finished: ({ actor }) => `${actorDisplayName(escaped(actorKey(actor)), false)} finished`,
    RuntimeDisposed: () => "the runtime was disposed",
    Published: ignoreNote,
    Turn: ignoreNote,
    ListRepair: ignoreNote,
    Exited: ignoreNote,
    Called: ignoreNote,
    Sent: ignoreNote,
    Delivered: ignoreNote,
    Parked: ignoreNote,
    Unparked: ignoreNote,
    Recorded: ignoreNote,
    Denied: ignoreNote,
    Unhandled: ignoreNote,
    InvalidInput: ignoreNote,
    RefetchDropped: ignoreNote,
    InvalidUpdate: ignoreNote,
    InvalidKey: ignoreNote,
    SendTargetAbsent: ignoreNote,
    Lane: ignoreNote,
    Issue: ignoreNote,
    Emitted: ignoreNote,
    Heard: ignoreNote,
    PropsChanged: ignoreNote,
    Minted: ignoreNote,
    Ended: ignoreNote,
    Reported: ignoreNote,
    Schedule: ignoreNote,
    HoldForgotten: ignoreNote,
    SlowWork: ignoreNote,
    TurnStorm: ignoreNote,
    EndedWithWork: ignoreNote,
    DiscardedOnRelease: ignoreNote,
    DeliveryDenied: ignoreNote,
    Stale: ignoreNote,
    ContestedField: ignoreNote,
    HiddenOrder: ignoreNote,
    VersionRequiredOnDelta: ignoreNote,
    PredictionFault: ignoreNote,
    RecordHeld: ignoreNote,
    RepairOverdue: ignoreNote,
    GuardContradicted: ignoreNote,
    StreamDown: ignoreNote,
    StreamFlagged: ignoreNote,
  });

const beforeItLines = (raw: Trace, count = 6) => {
  const cli = cliRedactedOf(raw);

  const lines = cli.events.flatMap((ev) => {
    if (!TraceRecord.$is("Runtime")(ev.record)) return [];

    const note = runtimeNote(ev.record.evidence);

    return note === "" ? [] : [note];
  });

  if (lines.length > 0) return lines.slice(-count);

  return cli.events
    .flatMap((ev) =>
      TraceRecord.$is("Step")(ev.record)
        ? [sanitizedStepLabel(ev.record.step, (s) => s, false)]
        : [],
    )
    .slice(-count);
};

const stepLabelAt = (raw: Trace, stepNum: Option.Option<number>) => {
  if (Option.isNone(stepNum)) return Option.none<string>();

  const cli = cliRedactedOf(raw);

  for (const ev of cli.events) {
    if (TraceRecord.$is("Step")(ev.record) && ev.record.index === stepNum.value)
      return Option.some(sanitizedStepLabel(ev.record.step, (s) => s, false));
  }

  return Option.none<string>();
};

/**
 * Builds a CLI refusal error from an unexpected {@link RunFault} during `story run` or `trace`.
 */
export const buildStoryRunRefusal = (
  command: "story run" | "trace",
  story: Found,
  fault: RunFault,
  includePartialData: boolean,
) => {
  const raw = runFaultDetails(fault);

  // A failure's summary leaves with every secret its run learned as a digest.
  const details = {
    ...raw,
    summary: Option.match(raw.trace, {
      onNone: () => raw.summary,
      onSome: (t) => redactorOf(t).text(raw.summary),
    }),
  };

  const cliSummary = Option.match(raw.trace, {
    onNone: () => raw.summary,
    onSome: (t) => cliRedactorOf(t).text(raw.summary),
  });

  const step = Option.getOrElse(details.step, () => null);
  const now = Option.getOrElse(details.now, () => null);
  const view = Option.map(details.trace, (t) => traceViewOfTrace(t, {}));

  const recentEvents = Option.match(view, {
    onNone: () => [],
    onSome: (v) => {
      const nonStep = v.events.filter((e) => e.kind !== "step").slice(-10);

      return nonStep.length > 0 ? nonStep : v.events.slice(-10);
    },
  });

  const stepLabel = Option.flatMap(details.trace, (t) => stepLabelAt(t, details.step));

  const text = (paint: Paint) =>
    refusalText(
      story.id,
      {
        code: details.code,
        summary: cliSummary,
        step: details.step,
        now: details.now,
        stepLabel,
      },
      Option.match(details.trace, {
        onNone: () => [],
        onSome: (t) => beforeItLines(t),
      }),
      paint,
    );

  const data: JsonValue = includePartialData
    ? {
        story: escaped(story.id),
        status: "failed",
        steps: Option.match(view, { onNone: () => 0, onSome: (v) => v.summary.steps }),
        turns: Option.match(view, { onNone: () => 0, onSome: (v) => v.summary.turns }),
        denials: Option.match(view, { onNone: () => 0, onSome: (v) => v.summary.denials }),
        issues: Option.match(view, { onNone: () => 0, onSome: (v) => v.summary.issues }),
        unknowns: Option.match(view, { onNone: () => 0, onSome: (v) => v.summary.unknowns }),
        checkpoints: [],
        failure: {
          step,
          now,
          code: details.code,
          summary: escaped(details.summary),
          recentEvents,
        },
      }
    : null;

  return new StoryRunRefused({
    command,
    error: runRejected(story.id),
    data,
    text,
  });
};

/**
 * Runs one discovered Story and maps non-verdict runtime/script faults to {@link StoryRunRefused}.
 */
export const runOnce = (
  command: "story run" | "trace",
  story: Found,
  includePartialData: boolean,
) =>
  Effect.mapError(story.run, (fault) =>
    fault instanceof StoryFailed
      ? fault
      : buildStoryRunRefusal(command, story, fault, includePartialData),
  );

// RETURN_TYPE: unifies the four Horizon variants as a plain JsonValue.
const horizonToJson = (h: Horizon): JsonValue =>
  Horizon.$match(h, {
    Pending: ({ pending }) => ({ kind: "Pending", pending: pending.map(escaped) }),
    NoEvidence: () => ({ kind: "NoEvidence" }),
    Unshared: () => ({ kind: "Unshared" }),
    Arbitrary: ({ reason }) => ({ kind: "Arbitrary", reason: escaped(reason) }),
  });

/**
 * Serializes a {@link Verdict} into a plain JSON value for CLI `--format json` output.
 */
export const verdictToJson = (verdict: Verdict) => ({
  broken: verdict.broken.map((b) => ({
    rule: escaped(b.rule),
    step: b.step,
    tab: { name: escaped(b.tab.name), open: b.tab.open },
    at: escaped(b.at),
    summary: escaped(b.summary),
  })),
  neverBroke: verdict.neverBroke.map(escaped),
  unfinished: Option.getOrElse(verdict.unfinished, () => null),
  inconclusive: Option.match(verdict.inconclusive, {
    onNone: () => null,
    onSome: horizonToJson,
  }),
});

/**
 * Formats checkpoint summaries for CLI `story run --format json`.
 */
export const storyRunData = (
  storyId: string,
  status: EnvelopeStatus,
  ran: StoryRun<string>,
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- JSON field is null when run passes
  verdict: JsonValue,
) => {
  const view = traceViewOfTrace(ran.trace, ran.checkpoints);

  return {
    story: escaped(storyId),
    status,
    steps: view.summary.steps,
    turns: view.summary.turns,
    denials: view.summary.denials,
    issues: view.summary.issues,
    unknowns: view.summary.unknowns,
    checkpoints: view.checkpoints.map((cp) => ({
      name: cp.name,
      seq: cp.seq,
      now: cp.now,
      actors: Object.entries(cp.actors).map(([actor, snap]) => ({
        actor,
        state: snap.state,
      })),
      unsettled: ran.checkpoints[cp.name]?.unsettled.length ?? 0,
    })),
    verdict,
    failure: null,
  };
};

/**
 * Formats an inconclusive horizon card title, summary and help text.
 */
export const horizonCard = (horizon: Horizon) =>
  Horizon.$match(horizon, {
    Pending: ({ pending }) => ({
      subject: `pending (${pending.map(escaped).join(", ")})`,
      text: "pending operations prevented final verdict evaluation",
      help: "Advance virtual time or release held endpoints before finishing the Story.",
    }),
    NoEvidence: () => ({
      subject: "no evidence",
      text: "the run recorded no evidence for its rules to judge",
      help: "Exercise the behaviour the rules check, or drop the rules from this Story.",
    }),
    Unshared: () => ({
      subject: "unshared fixtures",
      text: "the run's fixtures are not shared, so its rules cannot judge it",
      help: "Share the fixtures the rules read with the run.",
    }),
    Arbitrary: ({ reason }) => ({
      subject: escaped(reason),
      text: "the run ended where its rules cannot judge it",
      help: "Finish the Story in a quiet state before its rules judge it.",
    }),
  });

const neverBrokeSummary = (count: number) => {
  if (count === 0) return "";

  return count === 1
    ? "1 rule expected to break never did"
    : `${count} rules expected to break never did`;
};

/**
 * Summarizes a failing {@link Verdict} for the CLI footer line.
 */
export const failureSummaryLine = (verdict: Verdict) => {
  const unfinished = verdict.unfinished;

  if (
    Option.isSome(unfinished) &&
    verdict.broken.length === 0 &&
    verdict.neverBroke.length === 0 &&
    Option.isNone(verdict.inconclusive)
  ) {
    const reason =
      unfinished.value === "Turns" ? "the turn limit was reached" : "the settle limit was reached";

    return `incomplete · the run never went quiet (${reason})`;
  }

  const parts = present([
    verdict.broken.length === 0
      ? ""
      : `${counted(verdict.broken.length, "broken rule")} in your program`,
    neverBrokeSummary(verdict.neverBroke.length),
    Option.match(unfinished, {
      onNone: () => "",
      onSome: (limit) => `unfinished: ${limit}`,
    }),
    Option.isSome(verdict.inconclusive) ? "inconclusive" : "",
  ]);

  return `failed · ${parts.join(", ")}`;
};
