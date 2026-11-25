import type { Fault } from "./faults.ts";

const CHECK = "tests/cli/check.test.ts";

const SILENCED = "tests/cli/silenced.test.ts";

const DISCOVERY = "tests/cli/cli.test.ts";

/**
 * Planted faults of `flow check` as data: its findings, their severity, the source adapter's
 * locations, the warnings it derives and the config's silencing, each with the tests that must
 * catch it.
 */
export const checkFaults: ReadonlyArray<Fault> = [
  {
    name: "check-first-finding-only",
    tests: [CHECK],
    says: "check lists only the first finding of each machine",
    rule: "Types I6",
    edits: [
      {
        file: "src/host/cli/check.ts",
        find: "      machineFindings(machine).map((finding) => ({",
        replace: "      machineFindings(machine).slice(0, 1).map((finding) => ({",
      },
    ],
  },
  {
    name: "check-hides-machine",
    tests: [CHECK],
    says: "check lists only the first machine of each app",
    rule: "Types R4",
    edits: [
      {
        file: "src/host/cli/check.ts",
        find: "    ...machines.flatMap((machine) =>",
        replace: "    ...machines.slice(0, 1).flatMap((machine) =>",
      },
    ],
  },
  {
    name: "location-invented",
    tests: [CHECK],
    says: "a key the reader cannot follow is given a line anyway",
    rule: "Diagnostics O4",
    edits: [
      {
        file: "src/host/cli/check.ts",
        find: "      `at ${Option.match(line, { onNone: () => file, onSome: (n) => `${file}:${n}` })}`,",
        replace:
          "      `at ${Option.match(line, { onNone: () => `${file}:1`, onSome: (n) => `${file}:${n}` })}`,",
      },
    ],
  },
  {
    name: "location-line-shifted",
    tests: [CHECK],
    says: "the source adapter reads a key's line one past where it is written",
    rule: "Types Q7",
    edits: [
      {
        file: "src/host/cli/locate.ts",
        find: 'const lineAt = (text: string, offset: number) => text.slice(0, offset).split("\\n").length;',
        replace:
          'const lineAt = (text: string, offset: number) => text.slice(0, offset).split("\\n").length + 1;',
      },
    ],
  },
  {
    name: "location-first-match",
    tests: [CHECK],
    says: "the source adapter reads the first written key of the name in the file, not the one along the definition path",
    rule: "Types Q7",
    edits: [
      {
        file: "src/host/cli/locate.ts",
        find: "        ({ start }) => lineAt(w.text, start),",
        replace: "        () => lineAt(w.text, w.text.indexOf(`${String(at.at(-1))}:`)),",
      },
    ],
  },
  {
    name: "warning-fails-check",
    tests: [CHECK],
    says: "a warning counts as an error, so check exits 1",
    rule: "CommandLine O5",
    edits: [
      {
        file: "src/host/cli/check.ts",
        find: '    errors: found.filter(({ finding }) => severityOf(finding) === "error").length,',
        replace: "    errors: found.length,",
      },
    ],
  },
  {
    name: "silence-ignored",
    tests: [SILENCED],
    says: "a warning the config silences is still printed",
    rule: "CommandLine O5",
    edits: [
      {
        file: "src/host/cli/check.ts",
        find: "    found: appFindings(app).filter(({ finding }) => !silenced(finding, config.silence)),",
        replace: "    found: appFindings(app),",
      },
    ],
  },
  {
    name: "silence-whole-reason",
    tests: [SILENCED],
    says: "silencing a warning for one id silences it for every id",
    rule: "CommandLine O5",
    edits: [
      {
        file: "src/host/cli/check.ts",
        find: "    (silence[reason] ?? []).includes(String(finding.path[0]))",
        replace: "    silence[reason] !== undefined",
      },
    ],
  },
  {
    name: "exit-reach-every-state",
    tests: [CHECK],
    says: "every state of a subroutine counts as reachable, so an exit only an unreachable state takes is not reported",
    rule: "CommandLine O5",
    edits: [
      {
        file: "src/core/warnings.ts",
        find: "  const pending = [...entered(compiled, Target.State({ path: compiled.initial }))];",
        replace: "  const pending = [...compiled.states.keys()];",
      },
    ],
  },
  {
    name: "shared-transaction-needs-three",
    tests: [SILENCED],
    says: "a transaction committed by two machines is not reported",
    rule: "CommandLine O5",
    edits: [
      {
        file: "src/core/warnings.ts",
        find: "    first !== undefined && rest.length > 0",
        replace: "    first !== undefined && rest.length > 1",
      },
    ],
  },
  {
    name: "owned-cancel-at-dispose-false",
    tests: [CHECK],
    says: "a saved actor's listed cancel that applies at its disposal is not reported",
    rule: "CommandLine O5",
    edits: [
      {
        file: "src/core/warnings.ts",
        find: "            abandon.onDispose &&",
        replace: "            !abandon.onDispose &&",
      },
    ],
  },
  {
    name: "saved-never-kept-missed",
    tests: [CHECK],
    says: "a saved read kept no time once unheld is not reported",
    rule: "Operations Q15",
    edits: [
      {
        file: "src/core/warnings.ts",
        find: '    operation._tag === "Read" && operation.persisted && operation.gcTime <= 0',
        replace: '    operation._tag === "Read" && operation.persisted && operation.gcTime < 0',
      },
    ],
  },

  {
    name: "config-brand-only",
    tests: [DISCOVERY],
    says: "a lookalike carrying only the config's brand is read as a config",
    rule: "CommandLine O6",
    edits: [
      {
        file: "src/host/cli/discover.ts",
        find: '  Predicate.hasProperty(value, "apps") &&',
        replace: '  (true as boolean) ||\n  Predicate.hasProperty(value, "apps") &&',
      },
    ],
  },
  {
    name: "package-json-unchecked",
    tests: [DISCOVERY],
    says: "a root with no package.json is read as a project",
    rule: "CommandLine O6",
    edits: [
      {
        file: "src/host/cli/discover.ts",
        find: "  if (!marked) return",
        replace: '  if (!marked && root === "") return',
      },
    ],
  },
  {
    name: "link-escapes-root",
    tests: [DISCOVERY],
    says: "a Story file is judged inside the root by its link, not by where the link leads",
    rule: "CommandLine O6",
    edits: [
      {
        file: "src/host/cli/discover.ts",
        find: '    const inside = path.relative(top, reals[n] ?? "");',
        replace: '    const inside = path.relative(top, path.resolve(top, files[n] ?? ""));',
      },
    ],
  },
];
