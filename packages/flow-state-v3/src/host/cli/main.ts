// @effect-diagnostics unstableApiUsage:off -- the CLI is built on effect/cli and its Path service, which Effect marks unstable; chosen over parsing argv by hand.
import { Console, Effect, Option, Path } from "effect";
import { type FlowError, flowError } from "../../error.ts";
import { renderAll } from "../../render.ts";
import { Argument, Command, Flag } from "effect/cli";
import type { StoryRun } from "../testing/run.ts";
import { render } from "../trace.ts";
import { check } from "./check.ts";
import { discover, type Found } from "./discover.ts";

// A Story id no Story of the config has.
const unknownStory = (id: string) =>
  flowError([
    { code: "InvalidUsage", path: ["story", id], details: { reason: "UnknownStory", name: id } },
  ]);

// A run the Story rejected: the run's own failure, never what it threw.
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

const storyId = Argument.String("story-id").pipe(Argument.withDescription("The Story's own id"));

const stories = Effect.fn("stories")(function* (root: string) {
  const path = yield* Path.Path;

  return yield* discover(path.resolve(root));
});

const find = Effect.fn("find")(function* (root: string, id: string) {
  const story = (yield* stories(root)).find((found) => found.id === id);

  if (story === undefined) return yield* Effect.fail(unknownStory(id));

  return story;
});

const runOnce = Effect.fn("runOnce")(function* (story: Found) {
  return yield* Effect.mapError(story.run, (_error) => runRejected(story.id));
});

const checkpointLines = (run: StoryRun<string>) =>
  run.trace.events.flatMap(({ sequence, record }) =>
    record._tag === "Step" && record.step._tag === "checkpoint"
      ? [
          `checkpoint ${record.step.name} ${sequence}`,
          ...(run.checkpoints[record.step.name]?.inspection.actors ?? []).map(
            ({ actor, snapshot }) => `  ${actor} ${snapshot.state}`,
          ),
        ]
      : [],
  );

const list = Command.make("list", { projectRoot }, ({ projectRoot }) =>
  Effect.flatMap(stories(projectRoot), (found) =>
    document(found.map(({ id, app }) => `${id} ${Option.getOrElse(app, () => "-")}`)),
  ),
).pipe(Command.withDescription("Name every Story the config lists, with its app"));

const run = Command.make("run", { projectRoot, storyId }, ({ projectRoot, storyId }) =>
  Effect.gen(function* () {
    const story = yield* find(projectRoot, storyId);
    const ran = yield* runOnce(story);

    yield* document([`story ${story.id}`, ...checkpointLines(ran)]);
  }),
).pipe(Command.withDescription("Run a Story once and print its checkpoints"));

const trace = Command.make("trace", { projectRoot, storyId }, ({ projectRoot, storyId }) =>
  Effect.gen(function* () {
    const ran = yield* runOnce(yield* find(projectRoot, storyId));

    // The text render ends with one newline of its own; `Console.log` adds that one.
    yield* document([render(ran.trace, "text").replace(/\n$/, "")]);
  }),
).pipe(Command.withDescription("Run a Story once and print its trace"));

const checked = Command.make("check", { projectRoot }, ({ projectRoot }) =>
  check(projectRoot),
).pipe(Command.withDescription("Check every app the config lists and print each finding"));

const flow = Command.make("flow").pipe(
  Command.withSubcommands([
    checked,
    Command.make("story").pipe(
      Command.withDescription("List and run Stories"),
      Command.withSubcommands([list, run]),
    ),
    trace,
  ]),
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
 * `flow check` prints, for every app `flow.config.ts` lists, one line naming its count of errors
 * and warnings and one line per finding (severity, code and reason, path, the file, line and
 * export it is written at when the source adapter finds them, summary and details), and returns 1
 * when any finding is an error; warnings, and those the config silences, never fail it.
 * `flow story list` names every Story `flow.config.ts` lists, with its app id; `flow story run
 * <story-id>` runs the Story once and prints each checkpoint with its trace sequence and each
 * actor's state; `flow trace <story-id>` runs it once and prints `render(run.trace, "text")`. Each
 * takes `--project-root`, the folder holding `flow.config.ts`, by default the working folder.
 * Every result is one newline-terminated document written with `Console.log`. A config that does
 * not load (`ConfigLoadFailed`), an unknown Story (`InvalidUsage`), a rejected run (`RunFailed`) or
 * a defect (`Defect`) writes its Diagnostics with `Console.error`, rendered, never a Cause or a
 * stack, and returns 2. A usage error prints the command's help with `Console.log` and its errors with
 * `Console.error`, as effect/cli renders them, and returns 2; help asked for, or a command named
 * without its subcommand, prints help and returns 0. Otherwise it returns 0.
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
export const main = (argv: ReadonlyArray<string>) =>
  Command.runWith(flow, { version: "0.0.0" })(argv).pipe(
    Effect.as(0),
    Effect.catchTag("ChecksFailed", () => Effect.succeed(1)),
    Effect.catchTag("FlowError", refused),
    Effect.catchTag("ShowHelp", (help) => Effect.succeed(help.errors.length === 0 ? 0 : 2)),
    Effect.catchCause((_cause) => refused(commandDied)),
  );
