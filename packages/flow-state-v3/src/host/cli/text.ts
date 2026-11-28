// @effect-diagnostics unstableApiUsage:off -- help and invocation errors are presented through effect/cli's Presenter, which Effect marks unstable.
import { Console, Effect, Match, Option, Predicate } from "effect";
import { CliOutput, type HelpDoc, TerminalCapabilities } from "effect/cli";
import type { Diagnostic, FlowError } from "../../error.ts";
import { escaped } from "../../render.ts";
import { framed, markOf, type Paint, paintOf, railList, sectionHeader } from "../text-layout.ts";

/**
 * The paint for this process's output: ANSI colour on a terminal that can show it, and never
 * under `NO_COLOR` or a pipe (effect/cli's terminal capabilities decide).
 */
export const currentPaint = Effect.gen(function* () {
  const { canColor } = yield* TerminalCapabilities.TerminalCapabilities;

  return paintOf(canColor);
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
 * One Diagnostic framed for people: `× code  reason  path`, its summary on the rail and its help.
 */
export const diagnosticBlock = (diagnostic: Diagnostic, paint: Paint) => {
  const summary = escaped(diagnostic.summary);
  const reason = detailOf(diagnostic, "reason");

  const named = Option.match(detailOf(diagnostic, "name"), {
    onNone: () => summary,
    onSome: (name) => (summary.includes(name) ? summary : `${summary} (${name})`),
  });

  const place =
    diagnostic.path.length === 0
      ? "(root)"
      : diagnostic.path.map((segment) => escaped(String(segment))).join(".");

  const anchor = [
    `  ${markOf("error", paint)} ${paint.bold(diagnostic.code)}`,
    ...Option.toArray(reason),
    place,
  ].join("  ");

  return framed(anchor, [named], { label: "help", text: escaped(diagnostic.help) }, paint);
};

/**
 * Every Diagnostic of a FlowError framed, a blank line between two.
 */
export const diagnosticBlocks = (error: FlowError, paint: Paint) =>
  error.diagnostics.map((diagnostic) => diagnosticBlock(diagnostic, paint).join("\n")).join("\n\n");

const INVOCATION_HELP = "Run flow --help for the commands and their flags.";

// An invocation effect/cli refused, framed like a Diagnostic: its own message on the rail.
const invocationBlock = (message: string, paint: Paint) => {
  const firstLine = message.split("\n")[0] ?? "";

  return framed(
    `  ${markOf("error", paint)} ${paint.bold("InvalidUsage")}  Arguments  cli`,
    [escaped(firstLine.charAt(0).toLowerCase() + firstLine.slice(1))],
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

// A flag's description, its choices listed once: dropped when its value name already lists them.
const flagText = (flag: HelpDoc.FlagDoc) =>
  Option.getOrElse(flag.description, () => "").replace(
    / ?\(choices: ([^)]*)\)/u,
    (_, list: string) => (list.split(", ").join("|") === valueOf(flag) ? "" : ` (${list})`),
  );

const FLAG_COLUMN = 25;
const COMMAND_COLUMN = 15;

// A help section: its rows on a rail, the second column aligned though `╰─` is one column wider
// than `│`.
const helpSection = (
  title: string,
  rows: ReadonlyArray<readonly [string, string]>,
  minimum: number,
  paint: Paint,
) => {
  if (rows.length === 0) return [];

  const width = Math.max(minimum, ...rows.map(([name]) => name.length + 2));

  const aligned = rows.map(([name, text], index) =>
    `${name.padEnd(index === rows.length - 1 ? width - 1 : width)}${text}`.trimEnd(),
  );

  return ["", paint.bold(title), ...railList(aligned, paint)];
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
    ...railList([doc.usage], paint),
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
              Console.error(invocationBlock(errors[0]?.message ?? "invalid invocation", paint)),
            Version: (shown) => CliOutput.defaultPresenter.present(shown),
          }),
        ),
      ),
  });
