// @effect-diagnostics unstableApiUsage:off -- the CLI is built on effect/cli and its Path service, which Effect marks unstable; chosen over parsing argv by hand.
import { redactedCut, redactorOf } from "../trace-redact.ts";
import { Console, Data, Effect, Option, Path, Result } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { type FlowError, flowError } from "../../error.ts";
import { escaped } from "../../render.ts";
import { type RunFault, runFaultDetails } from "../testing/run.ts";
import { StoryFailed } from "../testing/verdict.ts";
import { recentTraceLines, traceDocument } from "../trace-text.ts";
import type { Paint } from "../text-layout.ts";
import type { JsonValue } from "../trace-sanitize.ts";
import { type StepRange, traceViewOfTrace, type TraceViewOptions } from "../trace-view.ts";

import { discover, type Found } from "./discover.ts";
import { emitStoryVerdictFailure, emitTraceVerdictFailure, storyRunData } from "./explain.ts";
import { writeJsonOut } from "./envelope.ts";
import { refusalText, storyListText, storyRunPassText } from "./story-text.ts";
import {
  checkpointAt,
  checkpointsOf,
  coverageOf,
  coverageText,
  describeText,
  destinationChecked,
  isArtifact,
  kindOf,
  publishArtifact,
  queryOf,
  readArtifact,
  selectedTrace,
  serversOf,
} from "./story-commands.ts";
import { stepText } from "../trace-record.ts";
import { cutText } from "./cut-text.ts";
import { currentPaint } from "./text.ts";

import {
  actorFlag,
  allFlag,
  appFlag,
  formatFlag,
  fullFlag,
  invalidArgs,
  issuesFlag,
  limitFlag,
  projectRoot,
  stepFlag,
} from "./flags.ts";

class StoryRunRefused extends Data.TaggedError("StoryRunRefused")<{
  readonly command: string;
  readonly error: FlowError;
  readonly data: JsonValue;
  readonly text: (paint: Paint) => string;
}> {}

// A Story id no Story of the config has.
const unknownStory = (id: string) =>
  flowError([
    { code: "InvalidUsage", path: ["story", id], details: { reason: "UnknownStory", name: id } },
  ]);

// A run the Story rejected: the run's own failure diagnostic (its rich report is rendered beside it).
const runRejected = (id: string) =>
  flowError([{ code: "RunFailed", path: ["story", id], details: {} }]);

const storyId = Argument.String("story-id").pipe(Argument.withDescription("The Story's own id"));

const traceOperand = Argument.String("story-id").pipe(
  Argument.withDescription("A Story's own id, or an exported Trace artifact's path"),
);

const coverageFlag = Flag.Boolean("coverage").pipe(
  Flag.withDescription("List what no Story of the app reaches, as reached or not"),
  Flag.withDefault(false),
);

const traceOutputFlag = Flag.optional(Flag.String("trace-output")).pipe(
  Flag.withDescription("Write the run's Trace artifact to this path, even when the run fails"),
);

const overwriteFlag = Flag.Boolean("overwrite").pipe(
  Flag.withDescription("Replace an existing --trace-output file"),
  Flag.withDefault(false),
);

const atFlag = Flag.optional(Flag.String("at")).pipe(
  Flag.withDescription("Print the run up to this checkpoint and its cut"),
);

const attemptFlag = Flag.optional(Flag.String("attempt")).pipe(
  Flag.withDescription("Over an artifact: one Attempt's records"),
);

const readFlag = Flag.optional(Flag.String("read")).pipe(
  Flag.withDescription("Over an artifact: a domain entry's repairs and causes (<domain.entry>)"),
);

const entityFlag = Flag.optional(Flag.String("entity")).pipe(
  Flag.withDescription("Over an artifact: an entity record's sources (<Entity:key>)"),
);

const sequenceFlag = Flag.optional(Flag.String("sequence")).pipe(
  Flag.withDescription("With --entity: the cut at this trace sequence"),
);

const stories = Effect.fn("stories")(function* (root: string, app: Option.Option<string>) {
  const path = yield* Path.Path;

  return yield* discover(path.resolve(root), app);
});

const find = Effect.fn("find")(function* (root: string, id: string) {
  const story = (yield* stories(root, Option.none())).find((found) => found.id === id);

  if (story === undefined) return yield* Effect.fail(unknownStory(id));

  return story;
});

const parseStepRange = (raw: Option.Option<string>) => {
  if (Option.isNone(raw)) return Effect.succeed(Option.none<StepRange>());

  const text = raw.value.trim();
  const single = /^(\d+)$/u.exec(text);

  if (single?.[1] !== undefined) {
    const value = Number(single[1]);

    if (Number.isSafeInteger(value)) return Effect.succeed(Option.some<StepRange>(value));
  }

  const range = /^(\d+)\.\.(\d+)$/u.exec(text);

  if (range?.[1] !== undefined && range[2] !== undefined) {
    const from = Number(range[1]);
    const to = Number(range[2]);

    if (Number.isSafeInteger(from) && Number.isSafeInteger(to) && from <= to)
      return Effect.succeed(Option.some<StepRange>({ from, to }));
  }

  return Effect.fail(invalidArgs(raw.value));
};

const validateLimit = (limit: number) =>
  Number.isSafeInteger(limit) && limit >= 0
    ? Effect.succeed(limit)
    : Effect.fail(invalidArgs(String(limit)));

const buildTraceOptions = (
  step: Option.Option<StepRange>,
  actor: Option.Option<string>,
  issuesOnly: boolean,
  all: boolean,
  full: boolean,
) => {
  const base: TraceViewOptions = { issues: issuesOnly, all, full };

  if (Option.isSome(step) && Option.isSome(actor))
    return { ...base, step: step.value, actor: actor.value };

  if (Option.isSome(step)) return { ...base, step: step.value };

  if (Option.isSome(actor)) return { ...base, actor: actor.value };

  return base;
};

const buildTextOptions = (viewOpts: TraceViewOptions, limit: number) => ({
  ...viewOpts,
  limit,
});

const buildStoryRunRefusal = (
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

  const text = (paint: Paint) =>
    refusalText(
      story.id,
      { code: details.code, summary: details.summary, step: details.step, now: details.now },
      Option.match(details.trace, { onNone: () => [], onSome: (t) => recentTraceLines(t, 10) }),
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

// Whether this process warned that the project gives no digest key: it warns once.
let warnedNoDigestKey = false;

// The warning that digests will not repeat across runs, once per process.
const noDigestKey = (story: Found) => {
  if (story.keyed || warnedNoDigestKey) return Effect.void;

  // oxlint-disable-next-line lint-bomb/no-module-level-mutable-state -- the Spec's rule is once per process, so its one mark lives as long as the process
  warnedNoDigestKey = true;

  return Console.error(
    `warning ${flowError([{ code: "NoDigestKey", path: [], details: {} }]).message}`,
  );
};

const runOnce = (command: "story run" | "trace", story: Found, includePartialData: boolean) =>
  Effect.andThen(
    noDigestKey(story),
    Effect.mapError(story.run, (fault) =>
      fault instanceof StoryFailed
        ? fault
        : buildStoryRunRefusal(command, story, fault, includePartialData),
    ),
  );

const list = Command.make(
  "list",
  { projectRoot, app: appFlag, format: formatFlag, coverage: coverageFlag },
  ({ projectRoot, app, format, coverage }) =>
    Effect.flatMap(stories(projectRoot, app), (found) => {
      if (coverage)
        return Effect.flatMap(coverageOf(projectRoot, found, app), (rows) =>
          format === "json"
            ? writeJsonOut("story list", "completed", {
                coverage: rows.map(({ app: id, unreached }) => ({
                  app: escaped(id),
                  notReached: Object.fromEntries(
                    Object.entries(unreached).map(([k, v]) => [k, v.map(escaped)]),
                  ),
                })),
              })
            : Console.log(coverageText(rows)),
        );

      if (format === "json")
        return writeJsonOut("story list", "completed", {
          stories: found.map(({ id, app: storyApp }) => ({
            id: escaped(id),
            app: Option.match(storyApp, { onNone: () => null, onSome: escaped }),
          })),
        });

      return Effect.flatMap(currentPaint, (paint) => Console.log(storyListText(found, app, paint)));
    }),
).pipe(Command.withDescription("Name every Story the config lists, with its app"));

const run = Command.make(
  "run",
  {
    projectRoot,
    storyId,
    format: formatFlag,
    traceOutput: traceOutputFlag,
    overwrite: overwriteFlag,
  },
  ({ projectRoot, storyId, format, traceOutput, overwrite }) =>
    Effect.gen(function* () {
      const destination = yield* destinationChecked(traceOutput, overwrite);
      const story = yield* find(projectRoot, storyId);
      const outcome = yield* Effect.result(Effect.andThen(noDigestKey(story), story.run));

      // The artifact is written even after an execution failure, which stays the primary result.
      const traced = Result.match(outcome, {
        onSuccess: (ran) => Option.some(ran.trace),
        onFailure: (fault) =>
          fault instanceof StoryFailed
            ? Option.some(fault.run.trace)
            : runFaultDetails(fault).trace,
      });

      // A failure to write is OutputFailed, unless the run failed: its failure stays primary.
      if (Option.isSome(destination) && Option.isSome(traced)) {
        const published = publishArtifact(destination.value, traced.value, overwrite);

        yield* Result.isFailure(outcome) ? Effect.ignore(published) : published;
      }

      if (Result.isFailure(outcome)) {
        if (outcome.failure instanceof StoryFailed) {
          return yield* emitStoryVerdictFailure(story, outcome.failure, format);
        }

        return yield* Effect.fail(buildStoryRunRefusal("story run", story, outcome.failure, true));
      }

      const ran = outcome.success;

      if (format === "json") {
        yield* writeJsonOut(
          "story run",
          "completed",
          storyRunData(story.id, "completed", ran, null),
        );

        return;
      }

      yield* Console.log(storyRunPassText(story.id, ran, yield* currentPaint));
    }),
).pipe(Command.withDescription("Run a Story once and print its checkpoints"));

const describe = Command.make(
  "describe",
  { projectRoot, storyId, format: formatFlag },
  ({ projectRoot, storyId, format }) =>
    Effect.gen(function* () {
      const story = yield* find(projectRoot, storyId);

      if (format === "json")
        return yield* writeJsonOut("story describe", "completed", {
          story: escaped(story.id),
          subject: { kind: kindOf(story), app: escaped(story.subject.config.app.id) },
          steps: story.steps.map((step, index) => ({ index, step: escaped(stepText(step)) })),
          checkpoints: checkpointsOf(story.steps).map(escaped),
          servers: serversOf(story).map((server) => escaped(server.name)),
        });

      yield* Console.log(describeText(story, yield* currentPaint));
    }),
).pipe(Command.withDescription("Print a Story's plan: its steps, checkpoints and fake servers"));

const trace = Command.make(
  "trace",
  {
    projectRoot,
    storyId: traceOperand,
    format: formatFlag,
    step: stepFlag,
    actor: actorFlag,
    issues: issuesFlag,
    all: allFlag,
    full: fullFlag,
    limit: limitFlag,
    at: atFlag,
    attempt: attemptFlag,
    read: readFlag,
    entity: entityFlag,
    sequence: sequenceFlag,
  },
  ({
    projectRoot,
    storyId,
    format,
    step,
    actor,
    issues,
    all,
    full,
    limit,
    at,
    attempt,
    read,
    entity,
    sequence,
  }) =>
    Effect.gen(function* () {
      const parsedStep = yield* parseStepRange(step);
      const validLimit = yield* validateLimit(limit);
      const query = yield* queryOf(attempt, read, entity, sequence);

      // An exported artifact is read alone: no config and no app.
      if (yield* isArtifact(storyId)) {
        const selected = yield* Effect.flatMap(readArtifact(storyId), (run) =>
          selectedTrace(storyId, run, query),
        );

        const viewOptions = buildTraceOptions(parsedStep, actor, issues, all, full);
        const scope = { selection: selected.selection, completeness: selected.completeness };

        if (format === "json")
          return yield* writeJsonOut("trace", "completed", {
            ...scope,
            ...traceViewOfTrace(selected.trace, {}, viewOptions),
          });

        const textOptions = { ...buildTextOptions(viewOptions, validLimit), ...scope };

        const { body, footer: end } = traceDocument(
          traceViewOfTrace(selected.trace, {}, textOptions),
          textOptions,
          yield* currentPaint,
        );

        return yield* Console.log([...body, "", ...end].join("\n"));
      }

      const story = yield* find(projectRoot, storyId);

      const cutAt = yield* Effect.transposeOption(
        Option.map(at, (name) => checkpointAt(story, name)),
      );

      const viewOptions = Option.match(cutAt, {
        onNone: () => buildTraceOptions(parsedStep, actor, issues, all, full),
        onSome: (index) =>
          buildTraceOptions(Option.some({ from: 0, to: index }), actor, issues, all, full),
      });

      const outcome = yield* Effect.result(runOnce("trace", story, false));

      if (Result.isFailure(outcome)) {
        if (outcome.failure instanceof StoryFailed) {
          return yield* emitTraceVerdictFailure(outcome.failure, viewOptions, validLimit, format);
        }

        return yield* Effect.fail(outcome.failure);
      }

      const ran = outcome.success;

      if (format === "json") {
        yield* writeJsonOut(
          "trace",
          "completed",
          traceViewOfTrace(ran.trace, ran.checkpoints, viewOptions),
        );

        return;
      }

      const textOptions = buildTextOptions(viewOptions, validLimit);

      const paint = yield* currentPaint;

      const { body, footer: end } = traceDocument(
        traceViewOfTrace(ran.trace, {}, textOptions),
        textOptions,
        paint,
      );

      // With --at: the run up to the checkpoint, then the cut it holds, its sensitive values
      // digests as the trace's are.
      const cut = Option.flatMap(at, (name) =>
        Option.map(Option.fromUndefinedOr(ran.checkpoints[name]), (c) =>
          cutText(
            story.id,
            name,
            Option.getOrElse(cutAt, () => 0),
            redactorOf(ran.trace).value({ ...c, inspection: redactedCut(ran.trace, c.inspection) }),
            paint,
          ),
        ),
      );

      yield* Console.log(
        Option.match(cut, {
          onNone: () => [...body, "", ...end].join("\n"),
          onSome: (text) => [...body, "", text].join("\n"),
        }),
      );
    }),
).pipe(
  Command.withDescription(
    "Run a Story once, or read an exported Trace artifact, and print its trace",
  ),
);

/**
 * The `story` command: list, describe and run Stories.
 */
export const storyCommand = Command.make("story").pipe(
  Command.withDescription("List, describe and run Stories (list, describe, run)"),
  Command.withSubcommands([list, describe, run]),
);

/**
 * The `trace` command: run a Story once, or read an exported Trace artifact, and print its trace.
 */
export const traceCommand = trace;
