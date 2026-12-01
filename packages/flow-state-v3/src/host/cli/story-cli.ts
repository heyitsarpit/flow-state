// @effect-diagnostics unstableApiUsage:off -- the CLI is built on effect/cli and its Path service, which Effect marks unstable; chosen over parsing argv by hand.
import { cliRedactedOf } from "../trace-redact.ts";
import { Console, Effect, Option, Path, Result } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { flowError } from "../../error.ts";
import { escaped } from "../../render.ts";
import { runFaultDetails } from "../testing/run.ts";
import { StoryFailed } from "../testing/verdict.ts";
import { traceDocument } from "../trace-text.ts";
import { type StepRange, traceViewOfTrace, type TraceViewOptions } from "../trace-view.ts";

import { discover } from "./discover.ts";
import { buildStoryRunRefusal, runOnce, storyRunData } from "./story-refusal.ts";
import { emitStoryVerdictFailure, emitTraceVerdictFailure } from "./verdict-text.ts";
import { writeJsonOut } from "./envelope.ts";
import { storyListText, storyRunPassText } from "./story-text.ts";
import { formatTraceStoryText } from "./trace-story-text.ts";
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
import { cutText, shownCut } from "./cut-text.ts";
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

// A Story id no Story of the config has.
const unknownStory = (id: string) =>
  flowError([
    { code: "InvalidUsage", path: ["story", id], details: { reason: "UnknownStory", name: id } },
  ]);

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
  Flag.withDescription("Print only this checkpoint's cut"),
);

const viewFlag = Flag.Literals("view", ["text", "story"]).pipe(
  Flag.withDescription("Text layout: event rows (text) or grouped narrative (story)"),
  Flag.withMetavar("text|story"),
  Flag.withDefault("text"),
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

    if (Number.isSafeInteger(from) && Number.isSafeInteger(to)) {
      if (from <= to) return Effect.succeed(Option.some<StepRange>({ from, to }));

      return Effect.fail(
        flowError([
          {
            code: "InvalidUsage",
            path: ["trace", "--step"],
            details: { reason: "Arguments", name: text, other: "step-range" },
          },
        ]),
      );
    }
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
      const outcome = yield* Effect.result(story.run);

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
          return yield* emitStoryVerdictFailure(projectRoot, story, outcome.failure, format);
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
    view: viewFlag,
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
    view: viewMode,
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
        const paint = yield* currentPaint;
        const view = traceViewOfTrace(cliRedactedOf(selected.trace), {}, textOptions);

        if (viewMode === "story")
          return yield* Console.log(formatTraceStoryText(view, textOptions, paint));

        const { body, footer: end } = traceDocument(view, textOptions, paint);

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
          return yield* emitTraceVerdictFailure(
            projectRoot,
            story,
            outcome.failure,
            viewOptions,
            validLimit,
            format,
            viewMode,
          );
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
      const cliTrace = cliRedactedOf(ran.trace);

      const cut = Option.flatMap(at, (name) =>
        Option.map(Option.fromUndefinedOr(ran.checkpoints[name]), (c) =>
          cutText(
            story.id,
            name,
            Option.getOrElse(cutAt, () => 0),
            shownCut(ran.trace, c),
            cliTrace,
            paint,
          ),
        ),
      );

      if (Option.isSome(cut)) {
        yield* Console.log(cut.value);

        return;
      }

      const traceView = traceViewOfTrace(cliTrace, {}, textOptions);

      if (viewMode === "story") {
        yield* Console.log(formatTraceStoryText(traceView, textOptions, paint));

        return;
      }

      const { body, footer: end } = traceDocument(traceView, textOptions, paint);

      yield* Console.log([...body, "", ...end].join("\n"));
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
