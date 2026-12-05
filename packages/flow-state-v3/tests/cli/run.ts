// @effect-diagnostics unstableApiUsage:off -- main needs effect/cli's environment, whose services Effect marks unstable; these are its test layers.
import {
  access,
  glob,
  link,
  readFile,
  readlink,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { inspect } from "node:util";
import {
  Effect,
  FileSystem,
  Layer,
  Path,
  PlatformError,
  Predicate,
  Stdio,
  Stream,
  Terminal,
} from "effect";
import { TerminalCapabilities } from "effect/cli";
import { ChildProcessSpawner } from "effect/process";
import { TestConsole } from "effect/testing";
import { main } from "../../src/host/cli/main.ts";

const unused = Effect.die("unused");

// A write the harness's file system could not make, as the platform reports one.
// FLOW_STATE_ALLOW_UNKNOWN: Node's promise API rejects with whatever it threw.
const written = (method: string, cause: unknown) =>
  PlatformError.systemError({
    // oxlint-disable-next-line lint-bomb/no-hand-tagged-literal -- foreign library PlatformError.systemError takes a SystemErrorKind object literal
    _tag: "Unknown",
    module: "FileSystem",
    method,
    cause,
  });

// Everything the CLI wrote, as a person would read it: a value that is no string is shown whole,
// so a Cause written as an object fails every leak check.
// FLOW_STATE_ALLOW_UNKNOWN: Console records whatever it was given; main gives it strings.
const text = (lines: ReadonlyArray<unknown>) =>
  lines
    .map((line) => `${Predicate.isString(line) ? line : inspect(line, { depth: 8 })}\n`)
    .join("");

/**
 * Runs `flow` over `argv` with a real file system glob and file reads and a test console: its exit code and
 * everything it wrote to stdout and stderr. Stdout shows colour only when `color` says it does, and
 * stderr only when `stderrTerminal` says it is a terminal.
 */
export const cli = async (
  argv: ReadonlyArray<string>,
  { color = false, stderrTerminal = false } = {},
) => {
  const environment = Layer.mergeAll(
    FileSystem.layerNoop({
      // A Story's Trace artifact is written and read through the CLI's FileSystem.
      readFile: (file) =>
        // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: the harness reads an artifact with Node's promise API.
        Effect.tryPromise({
          try: async () => new Uint8Array(await readFile(file)),
          catch: (cause) => written("readFile", cause),
        }),
      writeFile: (file, data, options) =>
        // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: the harness writes with Node's promise API.
        Effect.tryPromise({
          try: () => writeFile(file, data, { flag: options?.flag ?? "w" }),
          catch: (cause) => written("writeFile", cause),
        }),
      rename: (from, to) =>
        // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: the harness renames with Node's promise API.
        Effect.tryPromise({
          try: () => rename(from, to),
          catch: (cause) => written("rename", cause),
        }),
      link: (from, to) =>
        // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: the harness links with Node's promise API.
        Effect.tryPromise({ try: () => link(from, to), catch: (cause) => written("link", cause) }),
      remove: (file) =>
        // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: the harness removes with Node's promise API.
        Effect.tryPromise({ try: () => rm(file), catch: (cause) => written("remove", cause) }),
      readFileString: (file) =>
        // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: the harness reads the project's files with Node's promise API.
        Effect.tryPromise({
          try: () => readFile(file, "utf8"),
          catch: (cause) =>
            PlatformError.systemError({
              // oxlint-disable-next-line lint-bomb/no-hand-tagged-literal -- foreign library PlatformError.systemError takes a SystemErrorKind object literal
              _tag: "NotFound",
              module: "FileSystem",
              method: "readFileString",
              cause,
            }),
        }),
      exists: (file) =>
        // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: the harness asks Node's promise API whether a file is there.
        Effect.tryPromise({ try: () => access(file), catch: (cause) => String(cause) }).pipe(
          Effect.as(true),
          Effect.orElseSucceed((_cause) => false),
        ),
      readLink: (file) =>
        // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: the harness reads a symlink with Node's promise API.
        Effect.tryPromise({
          try: () => readlink(file),
          catch: (cause) => written("readLink", cause),
        }),
      realPath: (file) =>
        // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: the harness resolves links with Node's promise API.
        Effect.tryPromise({
          try: () => realpath(file),
          catch: (cause) =>
            PlatformError.systemError({
              // oxlint-disable-next-line lint-bomb/no-hand-tagged-literal -- foreign library PlatformError.systemError takes a SystemErrorKind object literal
              _tag: "NotFound",
              module: "FileSystem",
              method: "realPath",
              cause,
            }),
        }),
      glob: (pattern, options) =>
        Stream.runCollect(
          Stream.fromAsyncIterable(glob(pattern, { cwd: options?.root ?? "." }), (cause) =>
            PlatformError.systemError({
              // oxlint-disable-next-line lint-bomb/no-hand-tagged-literal -- foreign library PlatformError.systemError takes a SystemErrorKind object literal
              _tag: "Unknown",
              module: "FileSystem",
              method: "glob",
              cause,
            }),
          ),
        ),
    }),
    Path.layer,
    Stdio.layerTest({ stderrIsTerminal: Effect.succeed(stderrTerminal) }),
    Layer.succeed(
      Terminal.Terminal,
      Terminal.make({
        columns: Effect.succeed(80),
        rows: Effect.succeed(24),
        size: unused,
        readInput: unused,
        readLine: unused,
        display: () => Effect.void,
      }),
    ),
    Layer.succeed(
      ChildProcessSpawner.ChildProcessSpawner,
      ChildProcessSpawner.make(() => unused),
    ),
    TestConsole.layer,
    Layer.succeed(TerminalCapabilities.TerminalCapabilities, {
      canColor: color,
      canAnimate: false,
      canPrompt: false,
    }),
  );

  // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- a test runs the CLI once, at its edge
  return Effect.runPromise(
    Effect.gen(function* () {
      const code = yield* main(argv);

      return {
        code,
        stdout: text(yield* TestConsole.logLines),
        stderr: text(yield* TestConsole.errorLines),
      };
    }).pipe(Effect.provide(environment)),
  );
};

/**
 * What the CLI wrote to stderr, without its one warning that a project gives no digest key: it is
 * written once per process, so whether a command shows it depends on what ran before.
 */
export const withoutKeyWarning = (stderr: string) =>
  stderr
    .split("\n")
    .filter((line) => !line.startsWith("warning NoDigestKey"))
    .join("\n");
