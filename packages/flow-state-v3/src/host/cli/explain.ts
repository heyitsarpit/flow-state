// @effect-diagnostics unstableApiUsage:off -- explain runs inside effect/cli's environment and uses its Path service, which Effect marks unstable.
import { redactorOf } from "../trace-redact.ts";
import { Console, Data, Effect, Option, Path } from "effect";
import { compiledOption } from "../../compiled-of.ts";
import type { Compiled } from "../../core/compiled.ts";
import { flowError } from "../../error.ts";
import { escaped } from "../../render.ts";
import { machineOf, type App } from "../runtime.ts";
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
  railList,
  sectionHeader,
} from "../text-layout.ts";
import { traceViewOfTrace, type TraceViewOptions } from "../trace-view.ts";
import type { Found } from "./discover.ts";
import { configAt } from "./discover.ts";
import { type EnvelopeStatus, writeJsonOut } from "./envelope.ts";
import { currentPaint } from "./text.ts";

/**
 * Failure raised when a CLI Story verdict or trace contains broken rules, `neverBroke`, or hits
 * an unfinished turn/settle limit (`exit 1`).
 */
export class StoryVerdictFailed extends Data.TaggedError("StoryVerdictFailed")<{
  readonly verdict: Verdict;
}> {}

const unknownTarget = (id: string) =>
  flowError([
    { code: "InvalidUsage", path: ["explain", id], details: { reason: "Arguments", name: id } },
  ]);

const collectById = (apps: ReadonlyArray<{ readonly app: App }>) => {
  const byId = new Map<string, Compiled>();

  const visit = (compiled: Compiled) => {
    const existing = byId.get(compiled.id);

    if (
      existing === undefined ||
      (Option.isNone(existing.rules) && Option.isSome(compiled.rules))
    ) {
      byId.set(compiled.id, compiled);
    }

    for (const slot of compiled.slots) visit(slot.fragment);
  };

  for (const { app } of apps) {
    for (const entry of Object.values(app.machines)) {
      Option.map(compiledOption(machineOf(entry)), visit);
    }
  }

  return byId;
};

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
const shownVerdict = (failed: StoryFailed) =>
  // SAFETY: a redacted copy keeps every field of the verdict; only its text becomes digests.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the redacted copy of a Verdict
  redactorOf(failed.run.trace).value(failed.verdict) as Verdict;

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
 * Prints declared invariants, turns rules, and terminals for a machine or placed fragment id, or
 * notes `no rules` when none are attached.
 */
export const explain = Effect.fn("explain")(function* (options: {
  readonly projectRoot: string;
  readonly id: string;
  readonly format: "text" | "json";
}) {
  const path = yield* Path.Path;
  const config = yield* configAt(path.resolve(options.projectRoot));
  const byId = collectById(config.apps);
  const target = byId.get(options.id);

  if (target === undefined) return yield* Effect.fail(unknownTarget(options.id));

  if (Option.isNone(target.rules)) {
    if (options.format === "json") {
      yield* writeJsonOut("explain", "completed", {
        id: escaped(target.id),
        rules: null,
      });

      return;
    }

    const paint = yield* currentPaint;
    const id = escaped(target.id);

    yield* Console.log(
      [
        sectionHeader(id, "0 rules", paint),
        ...railList(["no invariants, turn rules, or terminals declared"], paint),
        "",
        ...footer("ok", `explained ${id}`, paint),
      ].join("\n"),
    );

    return;
  }

  const rules = target.rules.value;

  if (options.format === "json") {
    yield* writeJsonOut("explain", "completed", {
      id: escaped(target.id),
      rules: {
        invariants: rules.invariants.map((inv) => ({
          name: escaped(inv.name),
          in: Option.match(inv.state, { onNone: () => null, onSome: escaped }),
        })),
        turns: rules.turns.map((trn) => ({
          name: escaped(trn.name),
          on: Option.match(trn.on, { onNone: () => null, onSome: escaped }),
        })),
        terminals: rules.terminals.map(escaped),
      },
    });

    return;
  }

  const paint = yield* currentPaint;
  const id = escaped(target.id);

  const rows = [
    ...rules.invariants.map((inv) => ({
      kind: "invariant",
      name: escaped(inv.name),
      scope: optionalText(inv.state, (state) => `in ${escaped(state)}`),
    })),
    ...rules.turns.map((trn) => ({
      kind: "turn",
      name: escaped(trn.name),
      scope: optionalText(trn.on, (event) => `on ${escaped(event)}`),
    })),
  ];

  const nameWidth = Math.max(0, ...rows.map((row) => row.name.length)) + 2;

  const terminals = rules.terminals.length === 0 ? "none" : rules.terminals.map(escaped).join(", ");

  const header = [
    counted(rules.invariants.length, "invariant"),
    counted(rules.turns.length, "turn"),
    counted(rules.terminals.length, "terminal"),
  ].join(", ");

  yield* Console.log(
    [
      sectionHeader(id, header, paint),
      ...railList(
        [
          ...rows.map(
            (row) =>
              `${paint.cyan(row.kind.padEnd(11))}${
                row.scope === ""
                  ? paint.bold(row.name)
                  : `${paint.bold(row.name.padEnd(nameWidth))}${paint.dim(row.scope)}`
              }`,
          ),
          `${paint.cyan("terminals".padEnd(11))}${terminals}`,
        ],
        paint,
      ),
      "",
      ...footer("ok", `explained ${id}`, paint),
    ].join("\n"),
  );
});
