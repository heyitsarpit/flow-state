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
        find: "      [...machineFindings(machine), ...bypassedFindings(machine, ruledById)].map((finding) => ({",
        replace:
          "      [...machineFindings(machine), ...bypassedFindings(machine, ruledById)]\n        .slice(0, 1)\n        .map((finding) => ({",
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
        file: "src/host/cli/check-text.ts",
        find: "      Option.match(line, {\n        onNone: () => `${escaped(file)}${paint.dim(` · export ${escaped(exported)}`)}`,\n        onSome: (n) => escaped(`${file}:${n}`),\n      }),",
        replace:
          "      Option.match(line, {\n        onNone: () => `${escaped(`${file}:1`)}${paint.dim(` · export ${escaped(exported)}`)}`,\n        onSome: (n) => escaped(`${file}:${n}`),\n      }),",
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
        file: "src/host/cli/check-text.ts",
        find: '  found.filter(({ finding }) => findingSeverity(finding) === "error").length;',
        replace: "  found.length;",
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
        find: "          ({ finding }) => !silenced(finding, config.silence),",
        replace: "          () => true,",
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
        find: "  return (Object.entries(silence).find(([k]) => k === reason)?.[1] ?? []).includes(target);",
        replace: "  return Object.entries(silence).find(([k]) => k === reason)?.[1] !== undefined;",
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
        file: "src/core/reach.ts",
        find: "  const pending = [...entered(compiled, Target.State({ path: compiled.initial }))];",
        replace: "  const pending = [...compiled.states.keys()];",
      },
    ],
  },
  {
    name: "shared-transaction-reads-only",
    tests: [CHECK, SILENCED],
    says: "a transaction two machines commit is not reported: only reads are grouped",
    rule: "CommandLine O5",
    edits: [
      {
        file: "src/core/warnings.ts",
        find: '      if (Operation.$is("Write")(operation)) {',
        replace: '      if (operation._tag === "Read") {',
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
        find: '    Operation.$is("Read")(operation) && operation.persisted && operation.gcTime <= 0',
        replace:
          '    Operation.$is("Read")(operation) && operation.persisted && operation.gcTime < 0',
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
        find: "    (file) => Effect.map(real(file), (at) => ({ file, at })),",
        replace: "    (file) => Effect.succeed({ file, at: path.resolve(top, file) }),",
      },
    ],
  },

  {
    name: "owned-cancel-ignores-persist",
    tests: [CHECK],
    says: "a listed cancel warns on an actor that is not saved",
    rule: "CommandLine O5",
    edits: [
      {
        file: "src/core/warnings.ts",
        find: "    ...ownedCancels(at, compiled.persist),",
        replace: "    ...ownedCancels(at, true),",
      },
    ],
  },

  {
    name: "check-dedup-code-and-path",
    tests: [CHECK],
    says: "check counts two findings at one path as one",
    rule: "Types I6",
    edits: [
      {
        file: "src/host/cli/check.ts",
        find: "Result.match(writeCanonical(finding), {",
        replace: "Result.match(writeCanonical([finding.code, ...finding.path]), {",
      },
    ],
  },

  {
    name: "check-dedup-none",
    tests: [CHECK],
    says: "a fragment two machines place warns once per placing machine",
    rule: "CommandLine O5",
    edits: [
      {
        file: "src/host/cli/check.ts",
        find: "        const first = !seen.has(key);",
        replace: "        const first = key.length > 0;",
      },
    ],
  },

  {
    name: "fragment-located-at-placer",
    tests: [CHECK],
    says: "a finding about a trait, a subroutine or a contract is named at the machine or app that holds it",
    rule: "Types Q7",
    edits: [
      {
        file: "src/host/cli/check.ts",
        find: ": Option.orElse(at.named(String(findingPath[0]), findingPath.slice(1)), () =>",
        replace: ': Option.orElse(at.named("", findingPath.slice(1)), () =>',
      },
    ],
  },

  {
    name: "fillings-not-walked",
    tests: [CHECK],
    says: "a subroutine's exits reached only through its fillings of a placed subroutine warn",
    rule: "CommandLine O5",
    edits: [
      {
        file: "src/core/reach.ts",
        find: "      take([...node.on.values(), ...fillingsAt(compiled, path)]);",
        replace: "      take([...node.on.values()]);",
      },
    ],
  },
];
