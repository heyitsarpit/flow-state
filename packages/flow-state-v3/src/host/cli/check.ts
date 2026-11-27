// @effect-diagnostics unstableApiUsage:off -- check runs inside effect/cli's environment and uses its Path service, which Effect marks unstable.
import { Console, Data, Effect, Option, Path, Result } from "effect";
import { compiledOption } from "../../compiled-of.ts";
import { writeCanonical } from "../../core/codec.ts";
import type { Compiled } from "../../core/compiled.ts";
import { CHECKS, type CheckReason, type WarningReason } from "../../core/checks.ts";
import { appWarnings, machineWarnings } from "../../core/warnings.ts";
import type { Machine } from "../../definition.ts";
import { diagnosticOf, type Diagnostic, type Finding, invalid } from "../../error.ts";
import { escaped, renderFinding, renderWords } from "../../render.ts";
import type { App } from "../runtime.ts";
import { constructionFindings, machineOf } from "../setup.ts";
import type { Silence } from "../testing/config.ts";
import { writeJsonOut } from "./envelope.ts";
import { configAt, unknownApp } from "./discover.ts";
import { type Location, locator } from "./locate.ts";

/**
 * `flow check` found an error: the command printed its findings and exits 1.
 */
export class ChecksFailed extends Data.TaggedError("ChecksFailed")<{
  readonly errors: number;
}> {}

const severityOf = (finding: Finding) =>
  finding.code === "InvalidConfiguration" && finding.details.reason !== undefined
    ? CHECKS[finding.details.reason].severity
    : "error";

// A warning's reason: an error is never silenced, whatever a config lists.
// RETURN_TYPE: a type guard states the type it narrows to.
const isWarning = (reason: CheckReason): reason is WarningReason =>
  CHECKS[reason].severity === "warning";

// Whether the config silences a warning for the id its path starts with.
const silenced = (finding: Finding, silence: Silence) => {
  const reason = finding.code === "InvalidConfiguration" ? finding.details.reason : undefined;

  if (reason === undefined || !isWarning(reason)) return false;

  const target = String(finding.path[0]);

  return (Object.entries(silence).find(([k]) => k === reason)?.[1] ?? []).includes(target);
};

// One machine's findings, in the order of its construction: what refused or blocked it, else
// its Compiled's verdict and warnings.
const machineFindings = (machine: Machine) =>
  Option.match(compiledOption(machine), {
    onNone: () => constructionFindings([machine]),
    onSome: (compiled) => [...constructionFindings([machine]), ...machineWarnings(compiled)],
  });

// Each finding once, at its first owner: a fragment two machines place warns under the first. Two
// findings are one only when code, path and details all match.
const once = <F extends { readonly finding: Finding }>(found: ReadonlyArray<F>) => {
  const seen = new Set<string>();

  return found.filter(({ finding }) =>
    Result.match(writeCanonical(finding), {
      onFailure: () => true,
      onSuccess: (key) => {
        const first = !seen.has(key);

        seen.add(key);

        return first;
      },
    }),
  );
};

const walkPlacedCompiled = (
  root: Compiled,
  visit: (compiled: Compiled) => void,
  seen = new Set<Compiled>(),
) => {
  if (seen.has(root)) return;

  seen.add(root);
  visit(root);

  for (const slot of root.slots) walkPlacedCompiled(slot.fragment, visit, seen);
};

const collectRuledAppById = (apps: ReadonlyArray<{ readonly app: App }>) => {
  const ruledById = new Map<string, string>();

  for (const { app } of apps) {
    for (const entry of Object.values(app.machines)) {
      Option.map(compiledOption(machineOf(entry)), (compiled) => {
        walkPlacedCompiled(compiled, (part) => {
          if (Option.isSome(part.rules) && !ruledById.has(part.id)) {
            ruledById.set(part.id, app.id);
          }
        });
      });
    }
  }

  return ruledById;
};

const bypassedFindings = (app: App, machine: Machine, ruledById: ReadonlyMap<string, string>) => {
  const found: Array<Finding> = [];

  Option.map(compiledOption(machine), (compiled) => {
    walkPlacedCompiled(compiled, (part) => {
      if (Option.isSome(part.rules)) return;

      const ruledApp = ruledById.get(part.id);

      if (ruledApp !== undefined && ruledApp !== app.id) {
        found.push(
          invalid([part.id, "rules"], "RulesBypassed", { name: part.id, other: ruledApp }),
        );
      }
    });
  });

  return found;
};

// Every finding of an app: each machine's in key order, then cross-app RulesBypassed, then app's own.
const appFindings = (app: App, ruledById: ReadonlyMap<string, string>) => {
  const machines = Object.values(app.machines).map(machineOf);

  return once([
    ...machines.flatMap((machine) =>
      [...machineFindings(machine), ...bypassedFindings(app, machine, ruledById)].map(
        (finding) => ({
          finding,
          owner: machine,
          id: machine.definition.id,
        }),
      ),
    ),
    ...appWarnings(machines.flatMap((m) => Option.toArray(compiledOption(m)))).map((finding) => ({
      finding,
      owner: app,
      id: app.id,
    })),
  ]);
};

const writtenAt = (location: Option.Option<Location>) =>
  Option.match(location, {
    onNone: () => [],
    onSome: ({ file, export: name, line }) => [
      `at ${Option.match(line, { onNone: () => file, onSome: (n) => `${file}:${n}` })}`,
      name,
    ],
  });

const plural = (count: number, word: string) => (count === 1 ? word : `${word}s`);

/**
 * Options for running `flow check`: target project root, optional single-app filter, whether to
 * print clean apps, and output format (`text` or `json`).
 */
export type CheckOptions = {
  readonly projectRoot: string;
  readonly app: Option.Option<string>;
  readonly all: boolean;
  readonly format: "text" | "json";
};

/**
 * Checks every app a project's config lists (or the single `--app` selected): summarizes totals,
 * collapses clean apps unless `--all`, prints one line per finding in `text` mode or one JSON
 * envelope in `json` mode, and fails `ChecksFailed` (exit 1) when any finding is an error.
 */
export const check = Effect.fn("check")(function* (options: CheckOptions) {
  const path = yield* Path.Path;
  const root = path.resolve(options.projectRoot);
  const config = yield* configAt(root);

  if (Option.isSome(options.app)) {
    const targetApp = options.app.value;

    if (!config.apps.some(({ app }) => app.id === targetApp)) return yield* unknownApp(targetApp);
  }

  const selectedApps = Option.match(options.app, {
    onNone: () => config.apps,
    onSome: (id) => config.apps.filter(({ app }) => app.id === id),
  });

  const ruledById = collectRuledAppById(config.apps);

  const apps = selectedApps.map(({ app }) => ({
    app,
    found: appFindings(app, ruledById).filter(({ finding }) => !silenced(finding, config.silence)),
  }));

  const locate = apps.some(({ found }) => found.length > 0)
    ? Option.some(yield* locator(root, path.join(root, "flow.config.ts")))
    : Option.none();

  const locationOf = (
    owner: Parameters<
      NonNullable<typeof locate extends Option.Option<infer L> ? L : never>["of"]
    >[0],
    id: string,
    findingPath: Finding["path"],
  ) =>
    Option.flatMap(locate, (at) =>
      findingPath[0] === id
        ? at.of(owner, findingPath.slice(1))
        : Option.orElse(at.named(String(findingPath[0]), findingPath.slice(1)), () =>
            at.of(owner, []),
          ),
    );

  const errorsOf = (found: ReadonlyArray<{ readonly finding: Finding }>) =>
    found.filter(({ finding }) => severityOf(finding) === "error").length;

  const totalApps = apps.length;
  const totalErrors = apps.reduce((sum, { found }) => sum + errorsOf(found), 0);
  const totalFindings = apps.reduce((sum, { found }) => sum + found.length, 0);
  const totalWarnings = totalFindings - totalErrors;
  const cleanCount = apps.filter(({ found }) => found.length === 0).length;

  if (options.format === "json") {
    const allDiagnostics: Array<Diagnostic> = [];

    const jsonApps = apps.map(({ app, found }) => {
      const appErrors = errorsOf(found);
      const appWarningsCount = found.length - appErrors;

      const findings = found.map(({ finding, owner, id }) => {
        const severity = severityOf(finding);
        const loc = locationOf(owner, id, finding.path);
        const diagnostic = diagnosticOf(finding, Option.none());

        const reason =
          finding.code === "InvalidConfiguration" && finding.details.reason !== undefined
            ? finding.details.reason
            : diagnostic.code;

        allDiagnostics.push(diagnostic);

        return {
          severity,
          code: diagnostic.code,
          reason,
          path: diagnostic.path.map(String).join("."),
          file: Option.match(loc, { onNone: () => null, onSome: (l) => escaped(l.file) }),
          line: Option.match(loc, {
            onNone: () => null,
            onSome: (l) => Option.getOrElse(l.line, () => null),
          }),
          export: Option.match(loc, { onNone: () => null, onSome: (l) => escaped(l.export) }),
          summary: escaped(diagnostic.summary),
          help: escaped(diagnostic.help),
        };
      });

      return {
        id: escaped(app.id),
        errors: appErrors,
        warnings: appWarningsCount,
        findings,
      };
    });

    yield* writeJsonOut(
      "check",
      "completed",
      {
        summary: { apps: totalApps, errors: totalErrors, warnings: totalWarnings },
        apps: jsonApps,
      },
      allDiagnostics,
    );

    if (totalErrors > 0) return yield* new ChecksFailed({ errors: totalErrors });

    return;
  }

  const hiddenNote =
    !options.all && cleanCount > 0
      ? ` (${cleanCount} clean ${plural(cleanCount, "app")} hidden; pass --all to list)`
      : "";

  const summaryLine = renderWords([
    `${totalApps} ${plural(totalApps, "app")} checked:`,
    `${totalErrors} ${plural(totalErrors, "error")},`,
    `${totalWarnings} ${plural(totalWarnings, "warning")}${hiddenNote}`,
  ]);

  const visibleApps = options.all ? apps : apps.filter(({ found }) => found.length > 0);

  const lines = [
    summaryLine,
    ...visibleApps.flatMap(({ app, found }) => {
      const appErrors = errorsOf(found);
      const appWarningsCount = found.length - appErrors;

      return [
        renderWords([
          "app",
          app.id,
          `${appErrors} ${plural(appErrors, "error")},`,
          `${appWarningsCount} ${plural(appWarningsCount, "warning")}`,
        ]),
        ...found.map(
          ({ finding, owner, id }) =>
            `  ${renderFinding(
              diagnosticOf(finding, Option.none()),
              severityOf(finding),
              writtenAt(locationOf(owner, id, finding.path)),
            )}`,
        ),
      ];
    }),
  ];

  yield* Console.log(lines.join("\n"));

  if (totalErrors > 0) return yield* new ChecksFailed({ errors: totalErrors });
});
