import type { Fault } from "./faults.ts";

const RENDER = "src/render.test.ts";

const CATALOG = "src/catalog.test.ts";

/**
 * Planted faults of diagnostics as data: the catalog, the message table and the formatters, each
 * with the tests that must catch it.
 */
export const diagnosticsFaults: ReadonlyArray<Fault> = [
  {
    name: "render-skips-escape",
    tests: [RENDER],
    says: "the formatters print a value's control characters raw",
    rule: "Diagnostics I10",
    edits: [
      {
        file: "src/render.ts",
        find: '  text.replace(UNSAFE, (char) => `\\\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);',
        replace: "  text;",
      },
    ],
  },
  {
    name: "json-leaves-c1",
    tests: [RENDER],
    says: "the JSON format leaves what JSON.stringify leaves raw: C1, the separators and bidi controls",
    rule: "Diagnostics O4",
    edits: [
      {
        file: "src/render.ts",
        find: "    return escaped(asJson({ ...encode(d), summary, help }));",
        replace: "    return asJson({ ...encode(d), summary, help });",
      },
    ],
  },
  {
    name: "render-shows-cause",
    tests: [RENDER],
    says: "renderAll prints the FlowError's Cause after its diagnostics",
    rule: "Diagnostics O3, R9",
    edits: [
      {
        file: "src/render.ts",
        find: '  return format === "json" ? `[${each.join(",")}]` : each.join(BETWEEN[format]);',
        replace:
          '  return `${format === "json" ? `[${each.join(",")}]` : each.join(BETWEEN[format])}\\n${String(error.cause)}`;',
      },
    ],
  },
  {
    name: "message-reads-outside-data",
    tests: [CATALOG],
    says: "a message reads state outside its diagnostic's data, so a diagnostic decoded elsewhere reads differently",
    rule: "Diagnostics O1",
    edits: [
      {
        file: "src/check-messages.ts",
        find: "export const said = (summary: string, help: string) => ({ summary, help }) satisfies Message;",
        replace:
          "const read = { count: 0 };\nexport const said = (summary: string, help: string) => ({ summary: `${summary} ${(read.count += 1)}`, help }) satisfies Message;",
      },
    ],
  },
  {
    name: "reason-unchecked",
    tests: [CATALOG, "tests/compile/codes.test.ts"],
    says: "a Diagnostic decodes with details its code does not name, a reason outside its closed set among them",
    rule: "Diagnostics O1",
    edits: [
      {
        file: "src/error.ts",
        find: '      fits(code, details) ? undefined : { path: ["details"], issue: "not this code\'s details" },',
        replace:
          '      fits(code, details) || code !== undefined ? undefined : { path: ["details"], issue: "not this code\'s details" },',
      },
    ],
  },
  {
    name: "old-refusal-name-kept",
    tests: ["tests/restore/old-refusal-name.test.ts"],
    says: "a saved ending's old store refusal name is read as it was written, never renamed",
    rule: "Diagnostics O1",
    edits: [
      {
        file: "src/core/vocabulary.ts",
        find: 'export const RENAMED = new Map<string, Decline>([["StorageRefused", "StorageFailure"]]);',
        replace: "export const RENAMED = new Map<string, Decline>();",
      },
    ],
  },
  {
    name: "older-work-not-rewritten",
    tests: ["tests/restore/old-refusal-name.test.ts"],
    says: "a work record of an older format is read and never written again, so its old text stays stored",
    rule: "Diagnostics O1",
    edits: [
      {
        file: "src/core/admit.ts",
        find: "    dirty: read.dirty || work.older ? [[work.key, Mark.Work({ actor })]] : [],",
        replace: "    dirty: read.dirty ? [[work.key, Mark.Work({ actor })]] : [],",
      },
    ],
  },
  {
    name: "cleanup-failures-squashed",
    tests: ["src/host/close.test.ts"],
    says: "the cleanups that failed in a crossing are one CleanupFailed, not one each",
    rule: "Operations R9, I17",
    edits: [
      {
        file: "src/host/owners/failure.ts",
        find: '    ...inPhase("work"),',
        replace: '    ...inPhase("work").slice(0, 1),',
      },
    ],
  },
  {
    name: "cleanup-phase-reordered",
    tests: ["src/host/close.test.ts"],
    says: "the services' failed cleanups come before the forget's failure",
    rule: "Operations R9, I17",
    edits: [
      {
        file: "src/host/owners/failure.ts",
        find: '    ...forget,\n    ...inPhase("forget"),\n    ...inPhase("services"),',
        replace: '    ...inPhase("services"),\n    ...forget,\n    ...inPhase("forget"),',
      },
    ],
  },
  {
    name: "interrupt-not-primary",
    tests: ["src/host/runtime.test.ts"],
    says: "an aborted run's own failure is classed by its whole Cause, so the cleanup's die hides the cancellation",
    rule: "Diagnostics O3",
    edits: [
      {
        file: "src/host/owners/failure.ts",
        find: "        cause: interrupted ? interruptsOf(cause) : cause,",
        replace: "        cause: interrupted ? cause : interruptsOf(cause),",
      },
    ],
  },
  {
    name: "cleanup-unnamed",
    tests: ["tests/shop/cleanups.test.ts"],
    says: "a failed call cleanup's issue names no actor or operation",
    rule: "Diagnostics O2",
    edits: [
      {
        file: "src/host/driver.ts",
        find: "    for (const work of Option.toArray(workOfCall(world, id))) workOfTask.set(key, work);",
        replace: "    void workOfCall;",
      },
    ],
  },
  {
    name: "boot-cut-hangs",
    tests: ["src/host/close.test.ts"],
    says: "a boot whose load a disposal interrupts never ends, so ready hangs",
    rule: "Runtime O6",
    edits: [
      {
        file: "src/host/owners/owners.ts",
        find: "        Cut: (waited) => cut(waited.cause),",
        replace: "        Cut: () => Effect.never,",
      },
    ],
  },
  {
    name: "cli-prints-cause",
    tests: ["tests/cli/check.test.ts"],
    says: "a defect while a command runs prints its Cause, with the thrown message and stack",
    rule: "Diagnostics O3",
    edits: [
      {
        file: "src/host/cli/main.ts",
        find: "    Effect.catchCause(() => refused(commandDied)),",
        replace: "    Effect.catchCause((cause) => Effect.as(Console.error(String(cause)), 2)),",
      },
    ],
  },
  {
    name: "defect-uncatalogued",
    tests: ["src/core/tx.test.ts"],
    says: "a defect throws a plain Error, not the catalogued InvariantViolation",
    rule: "Diagnostics O1",
    edits: [
      {
        file: "src/core/defect.ts",
        find: '  raise(flowError([{ code: "InvariantViolation", path: [], details: { name: rule } }]));',
        replace: "  raise(new Error(rule) as never);",
      },
    ],
  },
  {
    name: "forget-defect-dropped",
    tests: ["src/host/close.test.ts"],
    says: "a forget that dies is no CleanupFailed",
    rule: "Operations I17",
    edits: [
      {
        file: "src/host/owners/owners.ts",
        find: "      Effect.succeed({ failed: Option.none<E>(), died: [{ cause: Cause.die(died), at }] }),",
        replace: "      Effect.succeed({ failed: Option.none<E>(), died: Arr.empty<Heard>() }),",
      },
    ],
  },
  {
    name: "services-failures-merged",
    tests: ["src/host/close.test.ts"],
    says: "the services' finalizers that failed are one CleanupFailed",
    rule: "Operations I17",
    edits: [
      {
        file: "src/host/owners/owners.ts",
        find: "          Cause.isInterruptReason(reason) ? [] : [Cause.fromReasons([reason])],",
        replace:
          "          Cause.isInterruptReason(reason) || reason !== released.cause.reasons[0] ? [] : [released.cause],",
      },
    ],
  },

  {
    name: "boot-cut-drops-failure",
    tests: ["src/host/close.test.ts"],
    says: "a boot dispose cut short fails ready RuntimeDisposed and drops what failed the boot",
    rule: "Runtime O6",
    edits: [
      {
        file: "src/host/runtime.ts",
        find: '[lifeRejection(code, "ready", "ready()", endedBy(driver.world().life))],\n                    Cause.fail(error),',
        replace:
          '[lifeRejection(code, "ready", "ready()", endedBy(driver.world().life))],\n                    Cause.empty,',
      },
    ],
  },

  {
    name: "rename-any-channel",
    tests: ["src/core/record-step.test.ts", "tests/restore/old-refusal-name.test.ts"],
    says: "the format 7 rename rewrites an application failure's tag",
    rule: "Operations Q8",
    edits: [
      {
        file: "src/core/record-step.ts",
        find: '  if (channel === "unknown")\n',
        replace: '  if (channel !== "notSent")\n',
      },
    ],
  },

  {
    name: "rename-inside-rest",
    tests: ["src/core/record-step.test.ts"],
    says: "the format 7 rename rewrites an input member named ending",
    rule: "Operations Q8",
    edits: [
      {
        file: "src/core/record-step.ts",
        find: '      (rows) => (isList(rows) ? rows.map((row) => withMember(row, "ending", renamedEnding)) : rows),',
        replace:
          '      (rows) =>\n        isList(rows)\n          ? rows.map((row) =>\n              withMember(withMember(row, "ending", renamedEnding), "rest", (rest) =>\n                withMember(rest, "ending", renamedEnding),\n              ),\n            )\n          : rows,',
      },
    ],
  },

  {
    name: "missing-names-config",
    tests: [CATALOG, "tests/cli/cli.test.ts"],
    says: "a root missing package.json is said to have no flow.config.ts",
    rule: "Diagnostics O2",
    edits: [
      {
        file: "src/messages.ts",
        find: 'said(`the project root has no ${name ?? "flow.config.ts"}`, FROM_ROOT)',
        replace:
          'said(`the project root has no ${name === undefined ? "flow.config.ts" : "flow.config.ts"}`, FROM_ROOT)',
      },
    ],
  },

  {
    name: "issue-help-names-slot",
    tests: [CATALOG],
    says: "an issue with no slot is told to fix the callback its slot names",
    rule: "Diagnostics O2",
    edits: [
      {
        file: "src/check-messages.ts",
        find: "  help = details.slot === undefined || details.slot === null ? FIX_SOURCE : FIX_CALLBACK,",
        replace:
          "  help = details.slot === undefined || details.slot === null ? FIX_CALLBACK : FIX_SOURCE,",
      },
    ],
  },

  {
    name: "forget-says-store-failed",
    tests: [CATALOG, "src/host/restore.test.ts"],
    says: "a forget on a Runtime that never booted says the store failed",
    rule: "Diagnostics O2",
    edits: [
      {
        file: "src/messages.ts",
        find: '  unbooted: { why: "the Runtime never booted", help: FROM_NEW_RUNTIME },',
        replace: '  unbooted: { why: "the store failed", help: FROM_NEW_RUNTIME },',
      },
    ],
  },

  {
    name: "cli-run-points-to-cause",
    tests: [CATALOG],
    says: "the CLI's RunFailed tells the reader to read a cause it does not print",
    rule: "CommandLine O3",
    edits: [
      {
        file: "src/messages.ts",
        find: '    path[0] === "story"\n      ? said(',
        replace: '    path[0] === "nowhere"\n      ? said(',
      },
    ],
  },

  {
    name: "owner-ending-throw-dropped",
    tests: ["src/host/cleanups.test.ts"],
    says: "a task whose ending callback throws is dropped, judged by no one",
    rule: "Actors R23",
    edits: [
      {
        file: "src/host/owners/owners.ts",
        find: "          Effect.catchDefect((thrown) => Effect.sync(() => failedCleanup(Cause.die(thrown)))),",
        replace: "          Effect.catchDefect(() => Effect.void),",
      },
    ],
  },

  {
    name: "typed-cleanup-as-defect",
    tests: ["src/host/close.test.ts"],
    says: "a cleanup that fails with a typed error is classed a Defect",
    rule: "Diagnostics R6",
    edits: [
      {
        file: "src/error.ts",
        find: '  return Cause.hasFails(cause.value) ? ("Failure" as const) : ("Interruption" as const);',
        replace:
          '  return Cause.hasFails(cause.value) ? ("Defect" as const) : ("Interruption" as const);',
      },
    ],
  },

  {
    name: "sweep-answered-hold-skips",
    tests: ["tests/rules/windows.test.ts"],
    says: "a wire hold its release answered still lets every later unattached reload skip",
    rule: "the sweep's skip bound",
    edits: [
      {
        file: "tests/rules/sweep.ts",
        find: "    else if (closes(word)) open.get(slot)?.shift();",
        replace: "    else if (closes(word)) open.get(slot);",
      },
    ],
  },

  {
    name: "unknown-why-kept",
    tests: ["src/core/record-step.test.ts"],
    says: "a refused hold's saved unknown keeps its old why beside its renamed reason",
    rule: "Operations Q8",
    edits: [
      {
        file: "src/core/record-step.ts",
        find: '    return member(member(ending, "value"), "why") === reason',
        replace: '    return member(member(ending, "value"), "why") === null',
      },
    ],
  },

  {
    name: "glob-match-named-as-glob",
    tests: ["src/catalog.test.ts", "tests/cli/cli.test.ts"],
    says: "a matched file that cannot be read is called an unreadable glob",
    rule: "Diagnostics O2",
    edits: [
      {
        file: "src/messages.ts",
        find: "    other === undefined\n",
        replace: "    other === undefined || other.length >= 0\n",
      },
    ],
  },

  {
    name: "overdue-reported-failed",
    tests: ["src/host/close.test.ts"],
    says: "a forget skipped because work outlived the disposal bound says the store failed",
    rule: "Diagnostics O2",
    edits: [
      {
        file: "src/host/close.ts",
        find: '    const deletion = () => (workClosed ? forget() : Effect.fail(unforgotten("overdue")));',
        replace:
          '    const deletion = () => (workClosed ? forget() : Effect.fail(unforgotten("failed")));',
      },
    ],
  },

  {
    name: "refusal-reported-overdue",
    tests: ["src/host/close.test.ts"],
    says: "a forget the store refused is reported as overdue, losing the store's own reason",
    rule: "Diagnostics O2",
    edits: [
      {
        file: "src/host/close.ts",
        find: "      Effect.mapError((refused) => unforgotten(refused.reason)),",
        replace: '      Effect.mapError(() => unforgotten("overdue")),',
      },
    ],
  },

  {
    name: "forget-unbooted-as-failed",
    tests: ["src/host/restore.test.ts"],
    says: "a forget on a Runtime that never booted says the store failed",
    rule: "Diagnostics O2",
    edits: [
      {
        file: "src/host/close.ts",
        find: 'unforgotten("unbooted")',
        replace: 'unforgotten("failed")',
      },
    ],
  },

  {
    name: "forget-unloaded-as-failed",
    tests: ["src/host/restore.test.ts"],
    says: "a forget on a Runtime whose load failed says the store failed",
    rule: "Diagnostics O2",
    edits: [
      {
        file: "src/host/close.ts",
        find: 'unforgotten("unloaded")',
        replace: 'unforgotten("failed")',
      },
    ],
  },

  {
    name: "forget-unsaved-as-failed",
    tests: ["src/host/restore.test.ts"],
    says: "a forget after unconfirmed disposal writes says the store failed",
    rule: "Diagnostics O2",
    edits: [
      {
        file: "src/host/close.ts",
        find: 'unforgotten("unsaved")',
        replace: 'unforgotten("failed")',
      },
    ],
  },

  {
    name: "forget-late-as-failed",
    tests: ["src/host/restore.test.ts"],
    says: "a forget asked after the close passed it says the store failed",
    rule: "Diagnostics O2",
    edits: [
      {
        file: "src/host/close.ts",
        find: 'unforgotten("late")',
        replace: 'unforgotten("failed")',
      },
    ],
  },
];
