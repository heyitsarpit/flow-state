// @effect-diagnostics unstableApiUsage:off -- help and invocation errors are presented through effect/cli's Presenter, which Effect marks unstable.
import { Config, Console, Effect, Match, Option, Predicate, Stdio } from "effect";
import { CliOutput, type HelpDoc, TerminalCapabilities } from "effect/cli";
import type { Diagnostic, FlowError } from "../../error.ts";
import { escaped } from "../../render.ts";
import {
  framed,
  markOf,
  type Paint,
  paintOf,
  sectionHeader,
  WIDTH,
  widthOf,
  wrapWords,
} from "../text-layout.ts";

/**
 * The paint for this process's output: ANSI colour on a terminal that can show it, and never
 * under `NO_COLOR` or a pipe (effect/cli's terminal capabilities decide).
 */
export const currentPaint = Effect.gen(function* () {
  const { canColor } = yield* TerminalCapabilities.TerminalCapabilities;

  return paintOf(canColor);
});

/**
 * The paint for stderr, decided by stderr alone: colour only on a terminal, never under
 * `NO_COLOR` or `TERM=dumb`, whatever stdout is; with no Stdio service, no colour.
 */
export const errorPaint = Effect.gen(function* () {
  const stdio = yield* Effect.serviceOption(Stdio.Stdio);

  const terminal = yield* Option.match(stdio, {
    onNone: () => Effect.succeed(false),
    onSome: (io) => io.stderrIsTerminal,
  });

  const { noColor, term } = yield* Effect.orDie(
    Config.all({
      noColor: Config.option(Config.String("NO_COLOR")),
      term: Config.option(Config.String("TERM")),
    }),
  );

  const muted = Option.exists(noColor, (value) => value !== "") || Option.contains(term, "dumb");

  return paintOf(terminal && !muted);
});

// FLOW_STATE_ALLOW_UNKNOWN: a detail's value is what its code's Schema holds: text, a number or null.
const detailText = (value: unknown) =>
  Predicate.isString(value) ? Option.some(escaped(value)) : Option.none<string>();

const detailOf = (diagnostic: Diagnostic, key: string) =>
  Option.flatMap(
    Option.fromUndefinedOr(Object.entries(diagnostic.details).find(([k]) => k === key)),
    ([, value]) => detailText(value),
  );

/**
 * One Diagnostic framed for people: `× <message>` and its help line.
 */
export const diagnosticBlock = (diagnostic: Diagnostic, paint: Paint) => {
  const summary = escaped(diagnostic.summary);
  const suppressName = Option.contains(detailOf(diagnostic, "other"), "step-range");

  const named = Option.match(detailOf(diagnostic, "name"), {
    onNone: () => summary,
    onSome: (name) => (suppressName || summary.includes(name) ? summary : `${summary} (${name})`),
  });

  const [head = "", ...rest] = wrapWords(named, WIDTH - 4);

  return framed(
    `  ${markOf("error", paint)} ${head}`,
    rest,
    { label: "help", text: escaped(diagnostic.help) },
    paint,
  );
};

/**
 * Every Diagnostic of a FlowError framed, a blank line between two.
 */
export const diagnosticBlocks = (error: FlowError, paint: Paint) =>
  error.diagnostics.map((diagnostic) => diagnosticBlock(diagnostic, paint).join("\n")).join("\n\n");

const INVOCATION_HELP = "Run flow --help for the commands and their flags.";

// An invocation effect/cli refused, framed in plain words with its help line.
const invocationBlock = (message: string, paint: Paint) => {
  const firstLine = message.split("\n")[0] ?? "";
  const lowered = firstLine.charAt(0).toLowerCase() + firstLine.slice(1);

  const cleaned = lowered.replace(
    /^unknown subcommand ("[^"]+") for "([^"]+)"$/u,
    "unknown subcommand $1 for $2",
  );

  const shown =
    cleaned.startsWith("unknown subcommand ") && !cleaned.includes(" for ")
      ? `${cleaned} for flow`
      : cleaned;

  const [head = "", ...rest] = wrapWords(escaped(shown), WIDTH - 4);

  return framed(
    `  ${markOf("error", paint)} ${head}`,
    rest,
    { label: "help", text: INVOCATION_HELP },
    paint,
  ).join("\n");
};

// The value names effect/cli's own choice flags take in help.
const METAVARS = new Map([
  ["completions", "shell"],
  ["log-level", "level"],
]);

// A flag's value name: effect/cli's own choice flags by their meaning, others by their type.
const valueOf = (flag: HelpDoc.FlagDoc) =>
  METAVARS.get(flag.name) ?? flag.type.replace(/^<(.*)>$/u, "$1");

const flagName = (flag: HelpDoc.FlagDoc) => {
  const names = [`--${flag.name}`, ...flag.aliases].join(", ");

  return flag.type === "boolean" ? names : `${names} <${valueOf(flag)}>`;
};

// effect/cli's own flags whose wording help gives in Flow's voice: the text before the choices.
const WORDING = new Map([["log-level", "Minimum log level"]]);

// A flag's description, its choices listed once: dropped when its value name already lists them.
const flagText = (flag: HelpDoc.FlagDoc) =>
  Option.getOrElse(flag.description, () => "")
    .replace(/^[^(]*?(?= ?\(choices: |$)/u, (head) => WORDING.get(flag.name) ?? head)
    .replace(/ ?\(choices: ([^)]*)\)/u, (_, list: string) =>
      list.split(", ").join("|") === valueOf(flag) ? "" : ` (${list})`,
    );

const FLAG_COLUMN = 25;
const COMMAND_COLUMN = 15;

// A help section: its rows on a rail, the text column aligned though `╰─` is one column wider than
// `│`, and each text wrapped to the output's width under its own column.
const helpSection = (
  title: string,
  rows: ReadonlyArray<readonly [string, string]>,
  minimum: number,
  paint: Paint,
) => {
  if (rows.length === 0) return [];

  const width = Math.max(minimum, ...rows.map(([name]) => widthOf(name) + 2));
  const column = 4 + width;

  const lines = rows.flatMap(([name, text], index) => {
    const last = index === rows.length - 1;
    const head = last ? paint.dim("  ╰─ ") : `${paint.dim("  │")} `;
    const indent = last ? " ".repeat(column) : `${paint.dim("  │")}${" ".repeat(column - 3)}`;
    const [first = "", ...rest] = wrapWords(text, WIDTH - column);
    const pad = " ".repeat(Math.max(0, column - (last ? 5 : 4) - widthOf(name)));

    return [`${head}${name}${pad}${first}`.trimEnd(), ...rest.map((line) => `${indent}${line}`)];
  });

  return ["", paint.bold(title), ...lines];
};

/**
 * A help document laid out like every other output: its title and usage, then its subcommands,
 * arguments and flags on rails; global flags at the root only.
 */
export const helpText = (doc: HelpDoc.HelpDoc, version: string, paint: Paint) => {
  const path = doc.commandPath ?? ["flow"];
  const root = path.length <= 1;
  const title = path.join(" ");

  const subcommands = (doc.subcommands ?? []).flatMap((group) =>
    group.commands.map(
      (command) => [command.name, command.shortDescription ?? command.description] as const,
    ),
  );

  const args = (doc.args ?? []).map(
    (arg) => [`${arg.name} <${arg.type}>`, Option.getOrElse(arg.description, () => "")] as const,
  );

  const flags = doc.flags.map((flag) => [flagName(flag), flagText(flag)] as const);
  const globals = (doc.globalFlags ?? []).map((flag) => [flagName(flag), flagText(flag)] as const);

  return [
    sectionHeader(title, root ? version : doc.description, paint),
    `${paint.dim("  ╰─ ")}${doc.usage}`,
    ...helpSection("subcommands", subcommands, COMMAND_COLUMN, paint),
    ...helpSection("arguments", args, FLAG_COLUMN, paint),
    ...helpSection("flags", flags, FLAG_COLUMN, paint),
    ...helpSection("global flags", root ? globals : [], FLAG_COLUMN, paint),
  ].join("\n");
};

/**
 * effect/cli's Presenter for text output: help and refused invocations in Flow's own layout.
 */
export const textPresenterLayer = (version: string) =>
  CliOutput.layerPresenter({
    present: (event) =>
      Effect.flatMap(currentPaint, (paint) =>
        Match.value(event).pipe(
          Match.tagsExhaustive({
            Help: ({ helpDoc }) => Console.log(helpText(helpDoc, version, paint)),
            InvalidInvocation: ({ errors }) =>
              Effect.flatMap(errorPaint, (stderr) =>
                Console.error(invocationBlock(errors[0]?.message ?? "invalid invocation", stderr)),
              ),
            Version: (shown) => CliOutput.defaultPresenter.present(shown),
          }),
        ),
      ),
  });
