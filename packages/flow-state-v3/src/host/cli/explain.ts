// @effect-diagnostics unstableApiUsage:off -- explain runs inside effect/cli's environment and uses its Path service, which Effect marks unstable.
import { redactorOf } from "../trace-redact.ts";
import { Console, Data, Effect, Option } from "effect";
import { type CheckReason, severityOf } from "../../core/checks.ts";
import { type Code, flowError } from "../../error.ts";
import type { Model } from "../inspect-model.ts";
import { escaped } from "../../render.ts";
import type { StoryRun } from "../testing/run.ts";
import { Horizon, type StoryFailed, type Verdict } from "../testing/verdict.ts";
import type { JsonValue } from "../trace-sanitize.ts";
import { traceDocument } from "../trace-text.ts";
import {
  counted,
  footer,
  framed,
  markOf,
  type Paint,
  railLines,
  optionalText,
  present,
  sectionHeader,
} from "../text-layout.ts";
import { traceViewOfTrace, type TraceViewOptions } from "../trace-view.ts";
import type { Found } from "./discover.ts";
import { type EnvelopeStatus, writeJsonOut } from "./envelope.ts";
import {
  codeExplained,
  handlersOf,
  isCode,
  isReason,
  isSilenceable,
  machineExplained,
  reasonExplained,
  reasonRows,
  stateExplained,
  triedBy,
} from "./explain-text.ts";
import { machineIn, modelsAt } from "./graph.ts";
import { currentPaint } from "./text.ts";

/**
 * Failure raised when a CLI Story verdict or trace contains broken rules, `neverBroke`, or hits
 * an unfinished turn/settle limit (`exit 1`).
 */
export class StoryVerdictFailed extends Data.TaggedError("StoryVerdictFailed")<{
  readonly verdict: Verdict;
}> {}

const UNFINISHED = {
  Settle: "settle limit reached before queued work drained",
  Turns: "turn limit reached before the run went quiet",
} as const;

const horizonItem = (horizon: Horizon) =>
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

const verdictItems = (verdict: Verdict, storyId: string) => {
  const story = escaped(storyId);

  return [
    ...verdict.broken.map((b) => ({
      mark: "error" as const,
      label: "broken",
      subject: `${escaped(b.rule)}  step ${b.step} · ${escaped(b.at)}`,
      text: escaped(b.summary),
      close: {
        label: "next" as const,
        text: `flow trace ${story} --step ${Math.max(0, b.step - 1)}..${b.step}`,
      },
    })),
    ...verdict.neverBroke.map((rule) => ({
      mark: "warn" as const,
      label: "neverBroke",
      subject: escaped(rule),
      text: "declared in expectBroken, but never broke during a completed quiet run",
      close: {
        label: "help" as const,
        text: `Remove ${escaped(rule)} from expectBroken, or exercise the failing path.`,
      },
    })),
    ...Option.toArray(verdict.unfinished).map((limit) => ({
      mark: "warn" as const,
      label: "unfinished",
      subject: limit,
      text: UNFINISHED[limit],
      close: { label: "next" as const, text: `flow trace ${story} --issues` },
    })),
    ...Option.toArray(verdict.inconclusive).map((horizon) => {
      const { subject, text, help } = horizonItem(horizon);

      return {
        mark: "warn" as const,
        label: "inconclusive",
        subject,
        text,
        close: { label: "help" as const, text: help },
      };
    }),
  ];
};

/**
 * Frames a {@link Verdict}'s broken rules, `neverBroke` rules, unfinished limit and inconclusive
 * horizon for CLI `story run` and `trace`, each item followed by a blank line.
 */
export const verdictLines = (verdict: Verdict, storyId: string, paint: Paint) => {
  const items = verdictItems(verdict, storyId);
  const width = Math.max(...items.map((item) => item.label.length)) + 2;

  return items.flatMap((item) => [
    ...framed(
      `  ${markOf(item.mark, paint)} ${paint.bold(item.label.padEnd(width))}${item.subject}`,
      railLines(item.text),
      item.close,
      paint,
    ),
    "",
  ]);
};

/**
 * What a {@link Verdict} found, counted: `1 broken rule, 1 neverBroke`.
 */
export const verdictCounts = (verdict: Verdict) =>
  present([
    verdict.broken.length === 0 ? "" : counted(verdict.broken.length, "broken rule"),
    verdict.neverBroke.length === 0 ? "" : `${verdict.neverBroke.length} neverBroke`,
    optionalText(verdict.unfinished, (limit) => `unfinished: ${limit}`),
    Option.isSome(verdict.inconclusive) ? "inconclusive" : "",
  ]).join(", ");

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

// A failed run's verdict as it leaves the process: every secret its run learned a digest.
const shownVerdict = (failed: StoryFailed) => redactorOf(failed.run.trace).value(failed.verdict);

/**
 * Emits a `story run` verdict failure to stdout and fails with {@link StoryVerdictFailed} (`exit 1`).
 */
export const emitStoryVerdictFailure = Effect.fn("emitStoryVerdictFailure")(function* (
  story: Found,
  failed: StoryFailed,
  format: "text" | "json",
) {
  const status: EnvelopeStatus = Option.isSome(shownVerdict(failed).unfinished)
    ? "incomplete"
    : "failed";

  if (format === "json") {
    yield* writeJsonOut(
      "story run",
      status,
      storyRunData(story.id, status, failed.run, verdictToJson(shownVerdict(failed))),
    );

    return yield* new StoryVerdictFailed({ verdict: shownVerdict(failed) });
  }

  const paint = yield* currentPaint;
  const mark = status === "incomplete" ? "warn" : "error";
  const label = status === "incomplete" ? "INCOMPLETE" : "FAILED";
  const id = escaped(story.id);

  const lines = [
    sectionHeader(`story ${id}`, `${markOf(mark, paint)} ${paint.bold(label)}`, paint),
    ...verdictLines(shownVerdict(failed), story.id, paint),
    ...footer(
      mark,
      status === "incomplete"
        ? `${id} incomplete · ${Option.match(shownVerdict(failed).unfinished, { onNone: () => "", onSome: (limit) => `unfinished: ${limit}` })}`
        : `${id} failed · ${verdictCounts(shownVerdict(failed))}`,
      paint,
    ),
  ];

  yield* Console.log(lines.join("\n"));

  return yield* new StoryVerdictFailed({ verdict: shownVerdict(failed) });
});

/**
 * Emits a `trace` verdict failure with its partial trace and verdict summary to stdout (`exit 1`).
 */
export const emitTraceVerdictFailure = Effect.fn("emitTraceVerdictFailure")(function* (
  failed: StoryFailed,
  viewOptions: TraceViewOptions,
  limit: number,
  format: "text" | "json",
) {
  const status: EnvelopeStatus = Option.isSome(shownVerdict(failed).unfinished)
    ? "incomplete"
    : "failed";

  if (format === "json") {
    const view = traceViewOfTrace(failed.run.trace, failed.run.checkpoints, viewOptions);

    yield* writeJsonOut("trace", status, {
      ...view,
      verdict: verdictToJson(shownVerdict(failed)),
    });

    return yield* new StoryVerdictFailed({ verdict: shownVerdict(failed) });
  }

  const paint = yield* currentPaint;
  const options = { ...viewOptions, limit };
  const view = traceViewOfTrace(failed.run.trace, {}, options);
  const { body } = traceDocument(view, options, paint);
  const counts = verdictCounts(shownVerdict(failed));
  const id = view.summary.story;

  const lines = [
    ...body,
    "",
    sectionHeader("verdict", counts, paint),
    ...verdictLines(shownVerdict(failed), id, paint),
    ...footer(
      status === "incomplete" ? "warn" : "error",
      `${id} ${status === "incomplete" ? "incomplete" : "failed"} · ${counts}`,
      paint,
    ),
  ];

  yield* Console.log(lines.join("\n"));

  return yield* new StoryVerdictFailed({ verdict: shownVerdict(failed) });
});

/**
 * Options for `flow explain`: the project root, an optional app, the operand (a code, a check's
 * reason, or a machine id with an optional state and event) and the output format.
 */
export type ExplainOptions = {
  readonly projectRoot: string;
  readonly app: Option.Option<string>;
  readonly operands: ReadonlyArray<string>;
  readonly format: "text" | "json";
};

type MachineModel = Model["machines"][number];

const arguments_ = (operands: ReadonlyArray<string>) =>
  flowError([
    {
      code: "InvalidUsage",
      path: ["explain", ...operands],
      details: { reason: "Arguments", name: operands.join(" ") },
    },
  ]);

const printed = (lines: ReadonlyArray<string>) => Console.log(lines.join("\n"));

// What a code or a check's reason means: catalog facts, no app read.
const catalogExplained = Effect.fn("catalogExplained")(function* (
  operand: Code | CheckReason,
  format: "text" | "json",
) {
  const paint = yield* currentPaint;

  if (isCode(operand))
    return yield* format === "json"
      ? writeJsonOut("explain", "completed", { code: operand, reasons: reasonRows(operand) })
      : printed(codeExplained(operand, paint));

  return yield* format === "json"
    ? writeJsonOut("explain", "completed", {
        reason: operand,
        severity: severityOf(operand),
        silenceable: isSilenceable(operand),
      })
    : printed(reasonExplained(operand, paint));
});

// What a state of a machine does with an event: the alternatives it tries, or Unhandled there.
const eventExplained = Effect.fn("eventExplained")(function* (
  machine: MachineModel,
  state: string,
  event: string,
  format: "text" | "json",
) {
  if (format === "json")
    return yield* writeJsonOut("explain", "completed", {
      machine: machine.id,
      state,
      event,
      alternatives: triedBy(machine, state, event),
      handledIn: handlersOf(machine, event),
    });

  return yield* printed(stateExplained(machine, state, event, yield* currentPaint));
});

/**
 * Explains, from the app's Model and the catalog alone, with no guard evaluated and no Story run: a
 * code's reasons with their severities, a check's reason and how to comply, a machine's rules and
 * facts, or what a state of a machine does with an event.
 */
export const explain = Effect.fn("explain")(function* (options: ExplainOptions) {
  const [operand = "", state, event, ...extra] = options.operands;

  if (extra.length > 0 || (state === undefined) !== (event === undefined))
    return yield* Effect.fail(arguments_(options.operands));

  if (state === undefined && (isCode(operand) || isReason(operand)))
    return yield* catalogExplained(operand, options.format);

  // Only what a state does with an event shows its guards, so only it reads the type facts.
  const models = yield* modelsAt(
    options.projectRoot,
    options.app,
    state !== undefined,
    Option.some(operand),
  );

  const { machine } = yield* machineIn(models, operand, "explain");

  if (state === undefined || event === undefined)
    return yield* options.format === "json"
      ? writeJsonOut("explain", "completed", { machine })
      : printed(machineExplained(machine, yield* currentPaint));

  if (!machine.states.some((s) => s.path === state))
    return yield* Effect.fail(arguments_(options.operands));

  return yield* eventExplained(machine, state, event, options.format);
});
