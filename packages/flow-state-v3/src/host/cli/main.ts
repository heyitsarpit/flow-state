// @effect-diagnostics unstableApiUsage:off -- the CLI is built on effect/cli and its Path service, which Effect marks unstable; chosen over parsing argv by hand.
import { redactorOf } from "../trace-redact.ts";
import { Cause, Console, Data, Effect, Layer, Option, Path, Predicate, Result } from "effect";
import { Argument, CliOutput, Command, Flag } from "effect/cli";
import { type FlowError, flowError } from "../../error.ts";
import { escaped } from "../../render.ts";
import { type RunFault, runFaultDetails } from "../testing/run.ts";
import { StoryFailed } from "../testing/verdict.ts";
import { recentTraceLines, traceDocument } from "../trace-text.ts";
import type { Paint } from "../text-layout.ts";
import type { JsonValue } from "../trace-sanitize.ts";
import { type StepRange, traceViewOfTrace, type TraceViewOptions } from "../trace-view.ts";
import { check } from "./check.ts";
import { graph } from "./graph.ts";

export { runFlowMain } from "./run-main.ts";

import { discover, type Found } from "./discover.ts";
import {
  emitStoryVerdictFailure,
  emitTraceVerdictFailure,
  explain,
  storyRunData,
} from "./explain.ts";
import {
  commandLeafOf,
  printFailureEnvelope,
  wantsJsonFormat,
  writeJsonErr,
  writeJsonOut,
} from "./envelope.ts";
import { refusalText, storyListText, storyRunPassText } from "./story-text.ts";
import { currentPaint, diagnosticBlocks, errorPaint, textPresenterLayer } from "./text.ts";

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

const invalidArgs = (name: string) =>
  flowError([{ code: "InvalidUsage", path: ["cli"], details: { reason: "Arguments", name } }]);

// A run the Story rejected: the run's own failure diagnostic (its rich report is rendered beside it).
const runRejected = (id: string) =>
  flowError([{ code: "RunFailed", path: ["story", id], details: {} }]);

// A defect while the command ran: a Diagnostic with no stack, Cause or thrown message.
const commandDied = flowError([
  { code: "Defect", path: ["flow"], details: { reason: "CommandDied" } },
]);

// Every diagnostic of a refusal, printed for people on stderr, the exit code 2.
const refused = (error: FlowError) =>
  Effect.flatMap(errorPaint, (paint) =>
    Effect.as(Console.error(diagnosticBlocks(error, paint)), 2),
  );

const VERSION = "0.0.0";

const projectRoot = Flag.String("project-root").pipe(
  Flag.withDescription('The folder that holds flow.config.ts (default: ".")'),
  Flag.withDefault("."),
);

const formatFlag = Flag.Literals("format", ["text", "json"]).pipe(
  Flag.withDescription('Output format: text or json (default: "text")'),
  Flag.withMetavar("text|json"),
  Flag.withDefault("text"),
);

const appFlag = Flag.optional(Flag.String("app")).pipe(
  Flag.withDescription("Filter to one app id from flow.config.ts"),
);

const cleanFlag = Flag.Boolean("all").pipe(
  Flag.withDescription("Include clean apps"),
  Flag.withDefault(false),
);

const allFlag = Flag.Boolean("all").pipe(
  Flag.withDescription("Include internal/routine plumbing events"),
  Flag.withDefault(false),
);

const fullFlag = Flag.Boolean("full").pipe(
  Flag.withDescription("Include full sanitized memory on every published event"),
  Flag.withDefault(false),
);

const issuesFlag = Flag.Boolean("issues").pipe(
  Flag.withDescription("Show only issue, denial, dropped, refused or failed events"),
  Flag.withDefault(false),
);

const stepFlag = Flag.optional(Flag.String("step")).pipe(
  Flag.withDescription("Filter trace to one step (<n>) or closed range (<from>..<to>)"),
);

const actorFlag = Flag.optional(Flag.String("actor")).pipe(
  Flag.withDescription("Filter trace to events matching an actor substring"),
);

const limitFlag = Flag.Int("limit").pipe(
  Flag.withDescription("Maximum trace body lines in text mode, 0 for unlimited (default: 200)"),
  Flag.withDefault(200),
);

const storyId = Argument.String("story-id").pipe(Argument.withDescription("The Story's own id"));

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

const operands = Argument.String("operand").pipe(
  Argument.withDescription(
    "A code, a check's reason, or a machine id with an optional state path and event",
  ),
  Argument.variadic({ min: 1, max: 3 }),
);

const machineOperand = Argument.String("machine").pipe(
  Argument.withDescription("A machine id: print that machine alone"),
  Argument.optional,
);

const graphFormat = Flag.Literals("format", ["text", "json", "mermaid"]).pipe(
  Flag.withDescription('Output format: text, json or mermaid (default: "text")'),
  Flag.withMetavar("text|json|mermaid"),
  Flag.withDefault("text"),
);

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
  { projectRoot, app: appFlag, format: formatFlag },
  ({ projectRoot, app, format }) =>
    Effect.flatMap(stories(projectRoot, app), (found) => {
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
  { projectRoot, storyId, format: formatFlag },
  ({ projectRoot, storyId, format }) =>
    Effect.gen(function* () {
      const story = yield* find(projectRoot, storyId);
      const outcome = yield* Effect.result(runOnce("story run", story, true));

      if (Result.isFailure(outcome)) {
        if (outcome.failure instanceof StoryFailed) {
          return yield* emitStoryVerdictFailure(story, outcome.failure, format);
        }

        return yield* Effect.fail(outcome.failure);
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

const trace = Command.make(
  "trace",
  {
    projectRoot,
    storyId,
    format: formatFlag,
    step: stepFlag,
    actor: actorFlag,
    issues: issuesFlag,
    all: allFlag,
    full: fullFlag,
    limit: limitFlag,
  },
  ({ projectRoot, storyId, format, step, actor, issues, all, full, limit }) =>
    Effect.gen(function* () {
      const parsedStep = yield* parseStepRange(step);
      const validLimit = yield* validateLimit(limit);
      const story = yield* find(projectRoot, storyId);
      const viewOptions = buildTraceOptions(parsedStep, actor, issues, all, full);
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

      const { body, footer: end } = traceDocument(
        traceViewOfTrace(ran.trace, {}, textOptions),
        textOptions,
        yield* currentPaint,
      );

      yield* Console.log([...body, "", ...end].join("\n"));
    }),
).pipe(Command.withDescription("Run a Story once and print its trace"));

const checked = Command.make(
  "check",
  { projectRoot, app: appFlag, all: cleanFlag, format: formatFlag },
  (options) => check(options),
).pipe(Command.withDescription("Check every app the config lists and print each finding"));

const explained = Command.make(
  "explain",
  { projectRoot, app: appFlag, operands, format: formatFlag },
  (options) => explain(options),
).pipe(
  Command.withDescription(
    "Explain a code, a check's reason, a machine's rules and facts, or a state's handling of an event",
  ),
);

const graphed = Command.make(
  "graph",
  { projectRoot, app: appFlag, machine: machineOperand, format: graphFormat },
  (options) => graph(options),
).pipe(Command.withDescription("Print an app's structure as text, JSON or Mermaid"));

const flow = Command.make("flow").pipe(
  Command.withSubcommands([
    checked,
    explained,
    graphed,
    Command.make("story").pipe(
      Command.withDescription("List and run Stories (list, run)"),
      Command.withSubcommands([list, run]),
    ),
    trace,
  ]),
);

const invalidCliArg = (message: string) => invalidArgs(message).diagnostics[0];

const jsonPresenterLayer = (fallbackCommand: string) =>
  Layer.mergeAll(
    CliOutput.layer(CliOutput.defaultFormatter({ colors: false })),
    CliOutput.layerPresenter({
      present: (event) => {
        if (!Predicate.isTagged(event, "InvalidInvocation"))
          return CliOutput.defaultPresenter.present(event);

        const command =
          event.commandPath.length > 1 ? event.commandPath.slice(1).join(" ") : fallbackCommand;

        return writeJsonErr(command, [
          invalidCliArg(event.errors[0]?.message ?? "invalid invocation"),
        ]);
      },
    }),
  );

/**
 * Runs the `flow` command line over its arguments and returns the process's exit code.
 *
 * **When to use**
 *
 * The `flow` bin calls it with the process's arguments; tests call it directly.
 *
 * **Details**
 *
 * `flow check`, `flow story list`, `flow story run` and `flow trace` accept `--format text|json`
 * (default `text`). In `text` mode, `flow check` collapses clean apps into a summary line unless
 * `--all` is passed and supports `--app <id>`; `flow story list` supports `--app <id>`; `flow
 * story run` summarizes run totals, checkpoints and real failure context; `flow trace` prints
 * step-grouped, sanitized traces hiding routine plumbing unless `--all` and filtering with
 * `--step`, `--actor`, `--issues`, `--full` and `--limit`. In `json` mode every command emits one
 * newline-terminated version-1 JSON envelope on stdout (or on stderr with `status: "failed"` and
 * exit 2 on failures), with zero mixed logs or ANSI codes.
 *
 * **Gotchas**
 *
 * - It needs effect/cli's environment (`Command.Environment`); stories are found with its
 *   `FileSystem.glob`, so the caller provides a real file system.
 *
 * @example
 * ```ts
 * const code = await Effect.runPromise(main(["trace", "shop/usual"]).pipe(Effect.provide(platform)))
 * ```
 */
export const main = (argv: ReadonlyArray<string>) => {
  const wantsJson = wantsJsonFormat(argv);
  const leafCommand = commandLeafOf(argv);
  const presenterLayer = wantsJson ? jsonPresenterLayer(leafCommand) : textPresenterLayer(VERSION);

  return Command.runWith(flow, { version: VERSION })(argv).pipe(
    Effect.provide(presenterLayer),
    Effect.as(0),
    Effect.catchTag("ChecksFailed", () => Effect.succeed(1)),
    Effect.catchTag("StoryVerdictFailed", () => Effect.succeed(1)),
    Effect.catchTag("StoryRunRefused", ({ command: cmd, error, data, text }) =>
      wantsJson
        ? printFailureEnvelope(cmd, error, data)
        : Effect.flatMap(errorPaint, (paint) => Effect.as(Console.error(text(paint)), 2)),
    ),
    Effect.catchTag("FlowError", (error) =>
      wantsJson ? printFailureEnvelope(leafCommand, error, null) : refused(error),
    ),
    Effect.catchTag("ShowHelp", (help) => Effect.succeed(help.errors.length === 0 ? 0 : 2)),
    Effect.catchCause((cause) => {
      // An interruption is the process's: its runner reports it once cleanup has run.
      if (Cause.hasInterruptsOnly(cause)) return Effect.failCause(cause);

      return wantsJson
        ? printFailureEnvelope(leafCommand, commandDied, null)
        : refused(commandDied);
    }),
  );
};
