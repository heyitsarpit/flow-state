// @effect-diagnostics unstableApiUsage:off -- explain runs inside effect/cli's environment and uses its Path service, which Effect marks unstable.
import { Console, Data, Effect, Option, Path } from "effect";
import { compiledOption } from "../../compiled-of.ts";
import type { Compiled } from "../../core/compiled.ts";
import { flowError } from "../../error.ts";
import { escaped } from "../../render.ts";
import { machineOf, type App } from "../runtime.ts";
import type { StoryRun } from "../testing/run.ts";
import { Horizon, type StoryFailed, type Verdict } from "../testing/verdict.ts";
import type { JsonValue } from "../trace-sanitize.ts";
import { render } from "../trace.ts";
import { traceViewOfTrace, type TraceViewOptions } from "../trace-view.ts";
import type { Found } from "./discover.ts";
import { configAt } from "./discover.ts";
import { type EnvelopeStatus, writeJsonOut } from "./envelope.ts";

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

/**
 * Formats a {@link Verdict} into compact human-readable lines for CLI `story run` and `trace`.
 */
export const formatVerdictLines = (verdict: Verdict) => {
  const lines: Array<string> = [];

  for (const b of verdict.broken) {
    lines.push(
      `  broken ${escaped(b.rule)} (step ${b.step}, at ${escaped(b.at)}): ${escaped(b.summary)}`,
    );
  }

  for (const nb of verdict.neverBroke) {
    lines.push(`  neverBroke ${escaped(nb)}`);
  }

  if (Option.isSome(verdict.unfinished)) {
    lines.push(`  unfinished: ${verdict.unfinished.value}`);
  }

  if (Option.isSome(verdict.inconclusive)) {
    const label = Horizon.$match(verdict.inconclusive.value, {
      Pending: ({ pending }) => `pending (${pending.map(escaped).join(", ")})`,
      NoEvidence: () => "no evidence",
      Unshared: () => "unshared fixtures",
      Arbitrary: ({ reason }) => escaped(reason),
    });

    lines.push(`  inconclusive: ${label}`);
  }

  return lines;
};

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

/**
 * Emits a `story run` verdict failure to stdout and fails with {@link StoryVerdictFailed} (`exit 1`).
 */
export const emitStoryVerdictFailure = Effect.fn("emitStoryVerdictFailure")(function* (
  story: Found,
  failed: StoryFailed,
  format: "text" | "json",
) {
  const status: EnvelopeStatus = Option.isSome(failed.verdict.unfinished) ? "incomplete" : "failed";

  if (format === "json") {
    yield* writeJsonOut(
      "story run",
      status,
      storyRunData(story.id, status, failed.run, verdictToJson(failed.verdict)),
    );

    return yield* new StoryVerdictFailed({ verdict: failed.verdict });
  }

  const label = status === "incomplete" ? "INCOMPLETE" : "FAILED";
  const lines = [`story ${escaped(story.id)}  ${label}`, ...formatVerdictLines(failed.verdict)];

  yield* Console.log(lines.join("\n"));

  return yield* new StoryVerdictFailed({ verdict: failed.verdict });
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
  const status: EnvelopeStatus = Option.isSome(failed.verdict.unfinished) ? "incomplete" : "failed";

  if (format === "json") {
    const view = traceViewOfTrace(failed.run.trace, failed.run.checkpoints, viewOptions);

    yield* writeJsonOut("trace", status, {
      ...view,
      verdict: verdictToJson(failed.verdict),
    });

    return yield* new StoryVerdictFailed({ verdict: failed.verdict });
  }

  const rendered = render(failed.run.trace, "text", { ...viewOptions, limit });
  const verdictLines = formatVerdictLines(failed.verdict);

  yield* Console.log([rendered.replace(/\n$/u, ""), "verdict:", ...verdictLines].join("\n"));

  return yield* new StoryVerdictFailed({ verdict: failed.verdict });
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

    yield* Console.log(`${escaped(target.id)}: no rules`);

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

  const invLines = rules.invariants.map(
    (inv) =>
      `  invariant ${escaped(inv.name)}${Option.match(inv.state, { onNone: () => "", onSome: (s) => ` (in ${escaped(s)})` })}`,
  );

  const trnLines = rules.turns.map(
    (trn) =>
      `  turn ${escaped(trn.name)}${Option.match(trn.on, { onNone: () => "", onSome: (e) => ` (on ${escaped(e)})` })}`,
  );

  const termLine =
    rules.terminals.length === 0
      ? "  terminals: none"
      : `  terminals: ${rules.terminals.map(escaped).join(", ")}`;

  yield* Console.log([escaped(target.id), ...invLines, ...trnLines, termLine].join("\n"));
});
