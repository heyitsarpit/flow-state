// @effect-diagnostics unstableApiUsage:off -- the CLI is built on effect/cli and its Path service, which Effect marks unstable; chosen over parsing argv by hand.
import { Console, Data, Effect, Layer, Option, Path, Result } from "effect";
import { Argument, CliOutput, Command, Flag } from "effect/cli";
import { type FlowError, flowError } from "../../error.ts";
import { escaped, renderAll, renderWords } from "../../render.ts";
import { type RunFault, runFaultDetails, type StoryRun } from "../testing/run.ts";
import { StoryFailed } from "../testing/verdict.ts";
import { recentTraceLines } from "../trace-text.ts";
import { actorDisplayName, type JsonValue } from "../trace-sanitize.ts";
import { type StepRange, traceViewOfTrace, type TraceViewOptions } from "../trace-view.ts";
import { render } from "../trace.ts";
import { check } from "./check.ts";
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

class StoryRunRefused extends Data.TaggedError("StoryRunRefused")<{
  readonly command: string;
  readonly error: FlowError;
  readonly data: JsonValue;
  readonly text: string;
}> {}

const plural = (count: number, word: string) => (count === 1 ? word : `${word}s`);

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
const refused = (error: FlowError) => Effect.as(Console.error(renderAll(error, "text")), 2);

const document = (texts: ReadonlyArray<string>) => Console.log(texts.join("\n"));

const projectRoot = Flag.String("project-root").pipe(
  Flag.withDescription("The folder that holds flow.config.ts"),
  Flag.withDefault("."),
);

const formatFlag = Flag.Literals("format", ["text", "json"]).pipe(
  Flag.withDescription("Output format: text or json"),
  Flag.withDefault("text"),
);

const appFlag = Flag.optional(Flag.String("app")).pipe(
  Flag.withDescription("Filter to one app id from flow.config.ts"),
);

const allFlag = Flag.Boolean("all").pipe(
  Flag.withDescription("Include clean apps or internal/routine plumbing events"),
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
  Flag.withDescription("Maximum trace body lines in text mode (0 for unlimited)"),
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
  const details = runFaultDetails(fault);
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

  const recentLines = Option.match(details.trace, {
    onNone: () => [],
    onSome: (t) => recentTraceLines(t, 10),
  });

  const nowNote = now === null ? "" : ` (@${now}ms)`;
  const whereText = step !== null && step >= 0 ? `at step ${step}${nowNote}` : "(before step 0)";

  const hint =
    step !== null && step >= 0
      ? `  next: flow trace ${escaped(story.id)} --step ${Math.max(0, step - 1)}..${step}`
      : `  next: flow trace ${escaped(story.id)} --issues`;

  const lines = [
    `story ${escaped(story.id)}  FAILED ${whereText}`,
    `  ${details.code}: ${escaped(details.summary)}`,
  ];

  if (recentLines.length > 0) lines.push("  recent:", ...recentLines);

  lines.push(hint);

  const text = lines.join("\n");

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

const targetId = Argument.String("id").pipe(
  Argument.withDescription("The machine or fragment definition id"),
);

const runOnce = (command: "story run" | "trace", story: Found, includePartialData: boolean) =>
  Effect.mapError(story.run, (fault) =>
    fault instanceof StoryFailed
      ? fault
      : buildStoryRunRefusal(command, story, fault, includePartialData),
  );

const formatStoryRunPass = (id: string, ran: StoryRun<string>) => {
  const view = traceViewOfTrace(ran.trace, ran.checkpoints);
  const s = view.summary;

  const summary = `story ${escaped(id)}  ok  (${s.steps} ${plural(s.steps, "step")}, ${s.turns} ${plural(s.turns, "turn")}, ${s.denials} ${plural(s.denials, "denial")}, ${s.issues} ${plural(s.issues, "issue")})`;

  const width = view.checkpoints.reduce((max, cp) => Math.max(max, cp.name.length), 0);

  const checkpoints = view.checkpoints.map((cp) => {
    const actors = Object.entries(cp.actors)
      .map(([actor, snap]) => `${actorDisplayName(actor, false)}=${snap.state}`)
      .join(", ");

    const unsettled = ran.checkpoints[cp.name]?.unsettled.length ?? 0;
    const unsettledSuffix = unsettled === 0 ? "" : ` (${unsettled} unsettled)`;

    return `  checkpoint ${cp.name.padEnd(width)}  #${String(cp.seq).padEnd(3)}  @${cp.now}ms   ${actors}${unsettledSuffix}`;
  });

  return [summary, ...checkpoints].join("\n");
};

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

      return found.length === 0
        ? Console.log("")
        : document(
            found.map(({ id, app: storyApp }) =>
              renderWords([id, Option.getOrElse(storyApp, () => "-")]),
            ),
          );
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

      yield* Console.log(formatStoryRunPass(story.id, ran));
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

      const rendered = render(ran.trace, "text", buildTextOptions(viewOptions, validLimit));

      // The text render ends with one newline of its own; `Console.log` adds that one.
      yield* document([rendered.replace(/\n$/u, "")]);
    }),
).pipe(Command.withDescription("Run a Story once and print its trace"));

const checked = Command.make(
  "check",
  { projectRoot, app: appFlag, all: allFlag, format: formatFlag },
  (options) => check(options),
).pipe(Command.withDescription("Check every app the config lists and print each finding"));

const explained = Command.make(
  "explain",
  { projectRoot, id: targetId, format: formatFlag },
  (options) => explain(options),
).pipe(Command.withDescription("Print declared rules and terminals for a machine or fragment id"));

const flow = Command.make("flow").pipe(
  Command.withSubcommands([
    checked,
    explained,
    Command.make("story").pipe(
      Command.withDescription("List and run Stories"),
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
        if (event._tag !== "InvalidInvocation") return CliOutput.defaultPresenter.present(event);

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
  const presenterLayer = wantsJson ? jsonPresenterLayer(leafCommand) : Layer.empty;

  return Command.runWith(flow, { version: "0.0.0" })(argv).pipe(
    Effect.provide(presenterLayer),
    Effect.as(0),
    Effect.catchTag("ChecksFailed", () => Effect.succeed(1)),
    Effect.catchTag("StoryVerdictFailed", () => Effect.succeed(1)),
    Effect.catchTag("StoryRunRefused", ({ command: cmd, error, data, text }) =>
      wantsJson ? printFailureEnvelope(cmd, error, data) : Effect.as(Console.error(text), 2),
    ),
    Effect.catchTag("FlowError", (error) =>
      wantsJson ? printFailureEnvelope(leafCommand, error, null) : refused(error),
    ),
    Effect.catchTag("ShowHelp", (help) => Effect.succeed(help.errors.length === 0 ? 0 : 2)),
    Effect.catchCause((_cause) =>
      wantsJson ? printFailureEnvelope(leafCommand, commandDied, null) : refused(commandDied),
    ),
  );
};
