import type { DetailsOf } from "./core/catalog.ts";
import { said, type Wording } from "./check-messages.ts";

/**
 * CLI argument and configuration load messages in Flow's message table.
 */
export const CLI_USAGE_MESSAGES: {
  readonly [C in DetailsOf<"InvalidUsage">["reason"]]: Wording<"InvalidUsage">;
} = {
  UnknownStory: (_, { name }) =>
    said(`no Story has the id ${name ?? ""}`, "Run flow story list to see the ids."),
  UnknownMachine: (_, { name }) =>
    said(`no machine has the id ${name ?? ""}`, "Name a machine of the config's apps."),
  AmbiguousMachine: (_, { name, other }) =>
    said(
      `${name ?? ""} is in more than one app: ${other ?? ""}`,
      "Pass --app with one of those apps.",
    ),
  Arguments: (_, { name, other }) => {
    if (other === "step-range") {
      const [first = "0", second = "0"] = (name ?? "").split("..");

      return said(
        `--step ${name ?? ""} is not a range: the first step is larger than the last`,
        `Write the smaller step first: --step ${second}..${first}, or one step: --step ${first}.`,
      );
    }

    return said(
      "the command's arguments are not valid",
      "Run flow --help for the commands and their flags.",
    );
  },
  UnknownCheckpoint: (_, { name, other }) =>
    said(
      `the Story has no checkpoint named "${name ?? ""}"; it has: ${other ?? "none"}`,
      "Pass one of those names to --at.",
    ),
  TraceOutput: (_, { name }) =>
    said(
      name ?? "the trace output is refused",
      "Give --trace-output a file, --overwrite beside it.",
    ),
};

const FROM_ROOT = "Run the CLI from the project's root, or give --project-root.";

/**
 * Configuration load failure messages in Flow's message table.
 */
export const CONFIG_LOAD_MESSAGES: {
  readonly [C in DetailsOf<"ConfigLoadFailed">["reason"]]: Wording<"ConfigLoadFailed">;
} = {
  Missing: (_, { name }) => said(`the project root has no ${name ?? "flow.config.ts"}`, FROM_ROOT),
  NotLoaded: (_, { name, other }) =>
    said(
      other === undefined || other === ""
        ? `${name ?? "a module"} did not load`
        : `${name ?? "a module"} did not load: ${other}`,
      other === undefined || other === ""
        ? "Fix the module so it imports on its own."
        : `Install the package, or fix the import path, so ${name ?? "the module"} loads on its own.`,
    ),
  NotAConfig: () =>
    said(
      "flow.config.ts does not export a defineConfig result as its default",
      "Export defineConfig({ apps, stories }) as the default.",
    ),
  Unreadable: () =>
    said("flow.config.ts could not be read", "Make the config's apps and stories plain values."),
  GlobUnreadable: (_, { name, other }) =>
    other === undefined
      ? said(`the glob ${name ?? ""} could not be read`, "List globs of readable folders.")
      : said(
          `${name ?? "a path"} could not be read while matching the glob ${other}`,
          "Make the project root and every file a glob matches readable, links included.",
        ),
  GlobEmpty: (_, { name }) =>
    said(`the glob ${name ?? ""} matches no file`, "List globs that match Story files."),
  OutsideRoot: (_, { name }) =>
    said(
      `${name ?? "a file"} is outside the project root`,
      "List only files under the project root.",
    ),
  ForeignStory: (_, { name }) =>
    said(
      `the Story ${name ?? ""} is listed under an app it does not run`,
      "List each Story under the app it runs.",
    ),
  DuplicateStory: (_, { name }) =>
    said(`two Stories have the id ${name ?? ""}`, "Give every Story its own id."),
  NoStory: () => said("flow.config.ts lists no Story", "List the Story files of each app."),
};
