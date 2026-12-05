import { Option } from "effect";
import { type CheckReason, severityOf } from "../../core/checks.ts";
import { type Diagnostic, diagnosticOf, type Finding } from "../../error.ts";
import type { Machine } from "../../definition.ts";
import { escaped } from "../../render.ts";
import type { App } from "../setup.ts";
import { lazyEntriesOf } from "../setup.ts";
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
import type { Location } from "./locate.ts";

/**
 * One checked app and its redacted findings.
 */
export type CheckedApp = {
  readonly app: App;
  readonly found: ReadonlyArray<{
    readonly finding: Finding;
    readonly owner: App | Machine;
    readonly id: string;
  }>;
};

/**
 * Severity of one compiler check finding (`"error"` or `"warning"`).
 */
export const findingSeverity = (finding: Finding) =>
  severityOf(
    finding.code === "InvalidConfiguration" && finding.details.reason !== undefined
      ? finding.details.reason
      : finding.code,
  );

/**
 * Number of error findings in one app's checked list.
 */
export const errorsOf = (found: ReadonlyArray<{ readonly finding: Finding }>) =>
  found.filter(({ finding }) => findingSeverity(finding) === "error").length;

const lazyNote = (app: App) => {
  const ids = lazyEntriesOf(app).map(({ entry }) => escaped(entry.id));

  return ids.length === 0 ? "" : ` · lazy ${ids.join(", ")}`;
};

const tally = (errors: number, warnings: number) =>
  `${counted(errors, "error")}, ${counted(warnings, "warning")}`;

const nonzeroTally = (errors: number, warnings: number) =>
  present([
    errors === 0 ? "" : counted(errors, "error"),
    warnings === 0 ? "" : counted(warnings, "warning"),
  ]).join(", ");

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
    onSome: ({ file, line, export: exported }) =>
      Option.match(line, {
        onNone: () => `${escaped(file)}${paint.dim(` · export ${escaped(exported)}`)}`,
        onSome: (n) => escaped(`${file}:${n}`),
      }),
  });

  const place = diagnostic.path.map((segment) => escaped(String(segment))).join(".");
  const subject = String(diagnostic.path[0] ?? "");

  const keepPlace =
    place !== "" &&
    subject !== "" &&
    reason !== "SavedNeverKept" &&
    !diagnostic.summary.includes(subject);

  const summaryLines = railLines(escaped(diagnostic.summary));
  const lines = keepPlace ? [place, ...summaryLines] : summaryLines;

  return framed(
    where === ""
      ? `  ${mark}${paint.bold(reason)}`
      : `  ${mark}${paint.bold(reason.padEnd(reasonWidth))}${where}`,
    lines,
    { label: "help", text: escaped(diagnostic.help) },
    paint,
  );
};

const noDigestKeyBlock = (reasonWidth: number, paint: Paint) => {
  const diagnostic = diagnosticOf({ code: "NoDigestKey", path: [], details: {} }, Option.none());
  const mark = `${markOf("warn", paint)} ${paint.bold(paint.yellow("warn"))}   `;

  return framed(
    `  ${mark}${paint.bold("NoDigestKey".padEnd(reasonWidth))}flow.config.ts`,
    railLines(escaped(diagnostic.summary)),
    { label: "help", text: escaped(diagnostic.help) },
    paint,
  );
};

const reasonOf = (finding: Finding) =>
  finding.code === "InvalidConfiguration" && finding.details.reason !== undefined
    ? finding.details.reason
    : finding.code;

/**
 * Formats `flow check` findings in text mode with optional `NoDigestKey` config warning.
 */
export const checkTextOutput = (
  apps: ReadonlyArray<CheckedApp>,
  unkeyedWarning: boolean,
  targetApp: Option.Option<string>,
  all: boolean,
  cleanCount: number,
  totalErrors: number,
  totalWarnings: number,
  locationOf: (
    owner: App | Machine,
    id: string,
    findingPath: Finding["path"],
  ) => Option.Option<Location>,
  paint: Paint,
) => {
  const visibleApps = all ? apps : apps.filter(({ found }) => found.length > 0);

  const reasonWidth =
    Math.max(
      unkeyedWarning ? "NoDigestKey".length : 0,
      ...apps.flatMap(({ found }) => found.map(({ finding }) => reasonOf(finding).length)),
    ) + 2;

  const idWidth = Math.max(0, ...apps.map(({ app }) => app.id.length)) + 2;

  const blocks = (found: CheckedApp["found"]) =>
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

    if (all)
      return [
        `${paint.bold(id.padEnd(idWidth))}${markOf(markOfCounts(appErrors, appWarnings), paint)} ${tally(appErrors, appWarnings)}${paint.dim(lazyNote(app))}`,
        ...blocks(found),
      ];

    return [
      `${sectionHeader(id, nonzeroTally(appErrors, appWarnings), paint)}${paint.dim(lazyNote(app))}`,
      ...blocks(found),
    ];
  });

  const scope = Option.match(targetApp, {
    onNone: () => counted(apps.length, "app"),
    onSome: (id) => escaped(id),
  });

  const hiddenNote =
    !all && cleanCount > 0
      ? paint.dim(`  (${counted(cleanCount, "clean app")} hidden; pass --all to list)`)
      : "";

  const configSections = unkeyedWarning ? [...noDigestKeyBlock(reasonWidth, paint), ""] : [];
  const mark = markOfCounts(totalErrors, totalWarnings);
  const summary = `${scope} checked · ${tally(totalErrors, totalWarnings)}`;

  if (sections.length === 0 && configSections.length === 0)
    return `${markOf(mark, paint)} ${summary}`;

  const body = [...sections, ...configSections];
  // A clean app's line under --all closes no block, so the footer needs its own blank line.
  const spacer = body.at(-1) === "" ? [] : [""];

  return [...body, ...spacer, ...footer(mark, `${summary}${hiddenNote}`, paint)].join("\n");
};

export type { CheckReason };
