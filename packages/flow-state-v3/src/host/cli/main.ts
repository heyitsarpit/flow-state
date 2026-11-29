// @effect-diagnostics unstableApiUsage:off -- the CLI is built on effect/cli and its Path service, which Effect marks unstable; chosen over parsing argv by hand.
import { Cause, Console, Effect, Layer, Predicate } from "effect";
import { Argument, CliOutput, Command, Flag } from "effect/cli";
import { type FlowError, flowError } from "../../error.ts";
import { check } from "./check.ts";
import { graph } from "./graph.ts";

export { runFlowMain } from "./run-main.ts";

import { explain } from "./explain.ts";
import { commandLeafOf, printFailureEnvelope, wantsJsonFormat, writeJsonErr } from "./envelope.ts";
import { diagnosticBlocks, errorPaint, textPresenterLayer } from "./text.ts";

import { appFlag, cleanFlag, formatFlag, invalidArgs, projectRoot } from "./flags.ts";
import { storyCommand, traceCommand } from "./story-cli.ts";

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
  Command.withSubcommands([checked, explained, graphed, storyCommand, traceCommand]),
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
