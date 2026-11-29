// @effect-diagnostics unstableApiUsage:off -- check runs inside effect/cli's environment and uses its Path service, which Effect marks unstable.
import { Console, Data, Effect, Option, Path, Result } from "effect";
import { compiledOption } from "../../compiled-of.ts";
import { writeCanonical } from "../../core/codec.ts";
import type { Compiled } from "../../core/compiled.ts";
import { type CheckReason, severityOf, type WarningReason } from "../../core/checks.ts";
import { appWarnings, machineWarnings } from "../../core/warnings.ts";
import type { Machine } from "../../definition.ts";
import { diagnosticOf, type Diagnostic, type Finding, invalid } from "../../error.ts";
import { escaped } from "../../render.ts";
import type { App } from "../runtime.ts";
import { isMade } from "../../made.ts";
import { heldOf } from "../entries.ts";
import {
  constructionFindings,
  eagerMachines,
  type LazyEntry,
  lazyEntriesOf,
  ownFindingsOf,
} from "../setup.ts";
import type { Silence } from "../testing/config.ts";
import { redactedFindings, schemasOfApp } from "../redact-positions.ts";
import { writeJsonOut } from "./envelope.ts";
import { configAt, unknownApp } from "./discover.ts";
import { type Location, locator } from "./locate.ts";
import { currentPaint } from "./text.ts";
import {
  counted,
  footer,
  framed,
  markOf,
  markOfCounts,
  type Paint,
  present,
  railLines,
  sectionHeader,
} from "../text-layout.ts";

/**
 * `flow check` found an error: the command printed its findings and exits 1.
 */
export class ChecksFailed extends Data.TaggedError("ChecksFailed")<{
  readonly errors: number;
}> {}

const findingSeverity = (finding: Finding) =>
  severityOf(
    finding.code === "InvalidConfiguration" && finding.details.reason !== undefined
      ? finding.details.reason
      : finding.code,
  );

// A warning's reason: an error is never silenced, whatever a config lists.
// RETURN_TYPE: a type guard states the type it narrows to.
const isWarning = (reason: CheckReason): reason is WarningReason =>
  severityOf(reason) === "warning";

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
    for (const machine of eagerMachines(app)) {
      Option.map(compiledOption(machine), (compiled) => {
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

const bypassedFindings = (machine: Machine, ruledById: ReadonlyMap<string, string>) => {
  const found: Array<Finding> = [];

  Option.map(compiledOption(machine), (compiled) => {
    walkPlacedCompiled(compiled, (part) => {
      if (Option.isSome(part.rules)) return;

      const ruledApp = ruledById.get(part.id);

      if (ruledApp !== undefined) {
        found.push(
          invalid([part.id, "rules"], "RulesBypassed", { name: part.id, other: ruledApp }),
        );
      }
    });
  });

  return found;
};

// A loader that is a literal `import()` of a module, optionally selecting one export. A test
// runner's transform renames the dynamic import, so its name is read as one too.
const LITERAL_IMPORT =
  /^(?:async\s*)?\(\s*\)\s*=>\s*(?:import|__vite_ssr_dynamic_import__)\(\s*(["'`])[^"'`]+\1\s*\)(?:\s*\.then\(\s*\(?\s*(\w+)\s*\)?\s*=>\s*\2\.\w+\s*\))?\s*$/u;

// A lazy entry as `flow check` loads it: its machine, or the finding that says why it has none.
type Loaded = {
  readonly key: string;
  readonly entry: LazyEntry;
  readonly machine: Result.Result<Machine, Finding>;
};

// FLOW_STATE_ALLOW_UNKNOWN: whatever a loader resolved to, recognised as made before it is trusted.
// RETURN_TYPE: a type guard states the made value it narrows to.
const isMachine = (value: unknown): value is Machine => isMade("machine")(value);

// FLOW_STATE_ALLOW_UNKNOWN: a rejected import's reason, named by its message.
const loadFailed = (key: string, id: string, cause: unknown) =>
  ({
    code: "EntryLoadFailed",
    path: ["machines", key],
    details: { name: id, other: cause instanceof Error ? cause.message : String(cause) },
  }) satisfies Finding;

// A loaded value that is not the entry's machine: another machine's id, or no Flow machine.
// FLOW_STATE_ALLOW_UNKNOWN: whatever a loader resolved to, named by what it is.
const mismatchOf = (key: string, id: string, value: unknown) =>
  ({
    code: "EntryMismatch",
    path: ["machines", key],
    details: { name: id, other: isMachine(value) ? value.definition.id : "no Flow machine" },
  }) satisfies Finding;

// Each lazy entry of an app, loaded: a load that rejects, or resolves to anything but a Flow
// machine of the entry's id, has no machine.
const loadedOf = (app: App) =>
  Effect.forEach(
    lazyEntriesOf(app),
    ({ key, entry }) =>
      // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: a lazy entry's loader is the app's own import(), a Promise.
      Effect.tryPromise({
        try: () => entry.load(),
        catch: (cause) => loadFailed(key, entry.id, cause),
      }).pipe(
        Effect.flatMap((value) =>
          isMachine(value) && value.definition.id === entry.id
            ? Effect.succeed(value)
            : Effect.fail<Finding>(mismatchOf(key, entry.id, value)),
        ),
        Effect.result,
        Effect.map((machine) => ({ key, entry, machine }) satisfies Loaded),
      ),
    { concurrency: "unbounded" },
  );

// The lazy machines that loaded, by id.
const loadedMachines = (loaded: ReadonlyArray<Loaded>) =>
  new Map(
    loaded.flatMap(({ entry, machine }) =>
      Result.isSuccess(machine) ? [[entry.id, machine.success] as const] : [],
    ),
  );

// The findings only a lazy entry has: its load, its collisions with the machines it would run
// beside, eager wiring that holds it, and a loader that is no literal import().
const lazyFindings = (app: App, loaded: ReadonlyArray<Loaded>) => {
  const { held, findings } = heldOf(app, loadedMachines(loaded));

  return [
    ...loaded.flatMap(({ machine }) => (Result.isFailure(machine) ? [machine.failure] : [])),
    ...findings,
    ...[...held.keys()].map((id) => invalid([id], "LazyHeldEagerly", { name: id })),
    ...loaded
      .filter(({ entry }) => !LITERAL_IMPORT.test(entry.load.toString()))
      .map(({ entry }) => invalid([entry.id], "LoaderNotImport", { name: entry.id })),
  ];
};

// Every finding of an app: each machine's in key order, a lazy one's as loaded, then
// RulesBypassed, then the lazy entries' own, then the app's own.
const appFindings = (
  app: App,
  loaded: ReadonlyArray<Loaded>,
  ruledById: ReadonlyMap<string, string>,
) => {
  const machines = [...eagerMachines(app), ...loadedMachines(loaded).values()];

  return once([
    ...machines.flatMap((machine) =>
      [...machineFindings(machine), ...bypassedFindings(machine, ruledById)].map((finding) => ({
        finding,
        owner: machine,
        id: machine.definition.id,
      })),
    ),
    ...lazyFindings(app, loaded).map((finding) => ({ finding, owner: app, id: app.id })),
    ...ownFindingsOf(app).map((finding) => ({ finding, owner: app, id: app.id })),
    ...appWarnings(machines.flatMap((m) => Option.toArray(compiledOption(m)))).map((finding) => ({
      finding,
      owner: app,
      id: app.id,
    })),
  ]);
};

// The lazy entries an app line names as loaded and checked with it.
const lazyNote = (app: App) => {
  const ids = lazyEntriesOf(app).map(({ entry }) => escaped(entry.id));

  return ids.length === 0 ? "" : ` · lazy ${ids.join(", ")}`;
};

const tally = (errors: number, warnings: number) =>
  `${counted(errors, "error")}, ${counted(warnings, "warning")}`;

// An app header's counts: the nonzero ones only.
const nonzeroTally = (errors: number, warnings: number) =>
  present([
    errors === 0 ? "" : counted(errors, "error"),
    warnings === 0 ? "" : counted(warnings, "warning"),
  ]).join(", ");

// One finding framed: `× error  Reason  file:line`, its path and export, its summary and its help.
const findingBlock = (
  diagnostic: Diagnostic,
  reason: string,
  severity: "error" | "warning",
  location: Option.Option<Location>,
  reasonWidth: number,
  paint: Paint,
) => {
  const mark =
    severity === "error"
      ? `${markOf("error", paint)} ${paint.bold(paint.red("error"))}  `
      : `${markOf("warn", paint)} ${paint.bold(paint.yellow("warn"))}   `;

  const where = Option.match(location, {
    onNone: () => "",
    onSome: ({ file, line }) =>
      escaped(Option.match(line, { onNone: () => file, onSome: (n) => `${file}:${n}` })),
  });

  const place = diagnostic.path.map((segment) => escaped(String(segment))).join(".");

  const exported = Option.match(location, {
    onNone: () => "",
    onSome: (l) => paint.dim(` · export ${escaped(l.export)}`),
  });

  return framed(
    where === ""
      ? `  ${mark}${paint.bold(reason)}`
      : `  ${mark}${paint.bold(reason.padEnd(reasonWidth))}${where}`,
    [`${place}${exported}`, ...railLines(escaped(diagnostic.summary))],
    { label: "help", text: escaped(diagnostic.help) },
    paint,
  );
};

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

  const apps = yield* Effect.forEach(
    selectedApps,
    ({ app }) =>
      Effect.map(loadedOf(app), (loaded) => {
        const found = appFindings(app, loaded, ruledById).filter(
          ({ finding }) => !silenced(finding, config.silence),
        );

        const shown = redactedFindings(
          schemasOfApp(app),
          found.map(({ finding }) => finding),
        );

        return {
          app,
          found: found.map((f, i) => ({ ...f, finding: shown[i] ?? f.finding })),
        };
      }),
    { concurrency: 1 },
  );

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
    found.filter(({ finding }) => findingSeverity(finding) === "error").length;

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
        const severity = findingSeverity(finding);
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

  const paint = yield* currentPaint;
  const visibleApps = options.all ? apps : apps.filter(({ found }) => found.length > 0);

  const reasonOf = (finding: Finding) =>
    finding.code === "InvalidConfiguration" && finding.details.reason !== undefined
      ? finding.details.reason
      : finding.code;

  const reasonWidth =
    Math.max(
      0,
      ...apps.flatMap(({ found }) => found.map(({ finding }) => reasonOf(finding).length)),
    ) + 2;

  const idWidth = Math.max(0, ...apps.map(({ app }) => app.id.length)) + 2;

  const blocks = (found: (typeof apps)[number]["found"]) =>
    found.flatMap(({ finding, owner, id }) => [
      ...findingBlock(
        diagnosticOf(finding, Option.none()),
        reasonOf(finding),
        findingSeverity(finding),
        locationOf(owner, id, finding.path),
        reasonWidth,
        paint,
      ),
      "",
    ]);

  const sections = visibleApps.flatMap(({ app, found }) => {
    const appErrors = errorsOf(found);
    const appWarnings = found.length - appErrors;
    const id = escaped(app.id);

    if (options.all)
      return [
        `${paint.bold(id.padEnd(idWidth))}${markOf(markOfCounts(appErrors, appWarnings), paint)} ${tally(appErrors, appWarnings)}${paint.dim(lazyNote(app))}`,
        ...blocks(found),
      ];

    return [
      `${sectionHeader(id, nonzeroTally(appErrors, appWarnings), paint)}${paint.dim(lazyNote(app))}`,
      ...blocks(found),
    ];
  });

  const scope = Option.match(options.app, {
    onNone: () => counted(totalApps, "app"),
    onSome: (id) => escaped(id),
  });

  const hiddenNote =
    !options.all && cleanCount > 0
      ? paint.dim(`  (${counted(cleanCount, "clean app")} hidden; pass --all to list)`)
      : "";

  const mark = markOfCounts(totalErrors, totalWarnings);
  const summary = `${scope} checked · ${tally(totalErrors, totalWarnings)}`;

  if (sections.length === 0) yield* Console.log(`${markOf(mark, paint)} ${summary}`);
  else {
    // A clean app's line under --all closes no block, so the footer needs its own blank line.
    const spacer = sections.at(-1) === "" ? [] : [""];

    yield* Console.log(
      [...sections, ...spacer, ...footer(mark, `${summary}${hiddenNote}`, paint)].join("\n"),
    );
  }

  if (totalErrors > 0) return yield* new ChecksFailed({ errors: totalErrors });
});
