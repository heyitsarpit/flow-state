// @effect-diagnostics unstableApiUsage:off -- check runs inside effect/cli's environment and uses its Path service, which Effect marks unstable.
import { Console, Data, Effect, Option, Path, Result } from "effect";
import { compiledOption } from "../../compiled-of.ts";
import { writeCanonical } from "../../core/codec.ts";
import { CHECKS, type CheckReason, type WarningReason } from "../../core/checks.ts";
import { appWarnings, machineWarnings } from "../../core/warnings.ts";
import type { Machine } from "../../definition.ts";
import { diagnosticOf, type Finding } from "../../error.ts";
import { renderFinding, renderWords } from "../../render.ts";
import type { App } from "../runtime.ts";
import { constructionFindings, machineOf } from "../setup.ts";
import type { Silence } from "../testing/config.ts";
import { configAt } from "./discover.ts";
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

  return (
    reason !== undefined &&
    isWarning(reason) &&
    (silence[reason] ?? []).includes(String(finding.path[0]))
  );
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

// Every finding of an app: each machine's in key order, then the app's own.
const appFindings = (app: App) => {
  const machines = Object.values(app.machines).map(machineOf);

  return once([
    ...machines.flatMap((machine) =>
      machineFindings(machine).map((finding) => ({
        finding,
        owner: machine,
        id: machine.definition.id,
      })),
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

/**
 * Checks every app a project's config lists: one line per finding, each with its severity, its
 * code and reason, its path, where it is written and what it says, after one line per app naming
 * its count of errors and warnings. Silenced warnings are not printed. Fails `ChecksFailed` when
 * any finding is an error.
 */
export const check = Effect.fn("check")(function* (projectRoot: string) {
  const path = yield* Path.Path;
  const root = path.resolve(projectRoot);
  const config = yield* configAt(root);

  const apps = config.apps.map(({ app }) => ({
    app,
    found: appFindings(app).filter(({ finding }) => !silenced(finding, config.silence)),
  }));

  const locate = apps.some(({ found }) => found.length > 0)
    ? Option.some(yield* locator(root, path.join(root, "flow.config.ts")))
    : Option.none();

  const errorsOf = (found: ReadonlyArray<{ readonly finding: Finding }>) =>
    found.filter(({ finding }) => severityOf(finding) === "error").length;

  const lines = apps.flatMap(({ app, found }) => [
    renderWords([
      "app",
      app.id,
      `${errorsOf(found)} errors,`,
      `${found.length - errorsOf(found)} warnings`,
    ]),
    ...found.map(({ finding, owner, id }) =>
      renderFinding(
        diagnosticOf(finding, Option.none()),
        severityOf(finding),
        writtenAt(
          Option.flatMap(locate, (at) =>
            finding.path[0] === id
              ? at.of(owner, finding.path.slice(1))
              : Option.orElse(at.named(String(finding.path[0]), finding.path.slice(1)), () =>
                  at.of(owner, []),
                ),
          ),
        ),
      ),
    ),
  ]);

  yield* Console.log(lines.join("\n"));

  const errors = errorsOf(apps.flatMap(({ found }) => found));

  if (errors > 0) return yield* new ChecksFailed({ errors });
});
