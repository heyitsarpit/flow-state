import type { Fault } from "./faults.ts";

/**
 * Planted faults of the forget's one decision as data: what a forget does from the Runtime's facts,
 * and how its refusal reads, each with the tests that must catch it.
 */
export const forgetFaults: ReadonlyArray<Fault> = [
  {
    name: "forget-unbooted-as-failed",
    tests: ["tests/restore/forget-scope.test.ts"],
    says: "a forget on a Runtime that never booted says the store failed",
    rule: "Diagnostics O2",
    edits: [
      {
        file: "src/host/close.ts",
        find: "    Refuse: ({ reason }) => Effect.fail(unforgotten(reason)),",
        replace:
          '    Refuse: ({ reason }) => Effect.fail(unforgotten(reason === "unbooted" ? "failed" : reason)),',
      },
    ],
  },

  {
    name: "forget-unloaded-as-failed",
    tests: ["tests/restore/forget-scope.test.ts"],
    says: "a forget on a Runtime whose load failed says the store failed",
    rule: "Diagnostics O2",
    edits: [
      {
        file: "src/host/close.ts",
        find: "    Refuse: ({ reason }) => Effect.fail(unforgotten(reason)),",
        replace:
          '    Refuse: ({ reason }) => Effect.fail(unforgotten(reason === "unloaded" ? "failed" : reason)),',
      },
    ],
  },

  {
    name: "forget-unsaved-as-failed",
    tests: ["tests/restore/forget-scope.test.ts"],
    says: "a forget after unconfirmed disposal writes says the store failed",
    rule: "Diagnostics O2",
    edits: [
      {
        file: "src/host/close.ts",
        find: "    Refuse: ({ reason }) => Effect.fail(unforgotten(reason)),",
        replace:
          '    Refuse: ({ reason }) => Effect.fail(unforgotten(reason === "unsaved" ? "failed" : reason)),',
      },
    ],
  },

  {
    name: "overdue-reported-failed",
    tests: ["tests/actors/close.test.ts"],
    says: "a forget skipped because work outlived the disposal bound says the store failed",
    rule: "Diagnostics O2",
    edits: [
      {
        file: "src/host/close.ts",
        find: "    Refuse: ({ reason }) => Effect.fail(unforgotten(reason)),",
        replace:
          '    Refuse: ({ reason }) => Effect.fail(unforgotten(reason === "overdue" ? "failed" : reason)),',
      },
    ],
  },

  {
    name: "forget-late-as-failed",
    tests: ["tests/restore/forget-scope.test.ts"],
    says: "a forget asked after the close passed it says the store failed",
    rule: "Diagnostics O2",
    edits: [
      {
        file: "src/host/close.ts",
        find: "      Refuse: ({ reason }) => unforgotten(reason).diagnostics,",
        replace:
          '      Refuse: ({ reason }) => unforgotten(reason === "late" ? "failed" : reason).diagnostics,',
      },
    ],
  },

  {
    name: "refusal-reported-overdue",
    tests: ["tests/actors/close.test.ts"],
    says: "a forget the store refused is reported as overdue, losing the store's own reason",
    rule: "Diagnostics O2",
    edits: [
      {
        file: "src/host/close.ts",
        find: "unforgotten(refused.reason)",
        replace: 'unforgotten("overdue")',
      },
    ],
  },

  {
    name: "forget-persistence-not-first",
    tests: ["tests/actors/close.test.ts", "tests/restore/forget-scope.test.ts"],
    says: "a Runtime that saves nothing is refused a forget instead of having nothing to delete",
    rule: "Restore R10",
    edits: [
      {
        file: "src/host/close.ts",
        find: "  if (!facts.persistence) return ForgetOutcome.Nothing();\n",
        replace: "",
      },
    ],
  },

  {
    name: "forget-stopped-as-late",
    tests: ["src/host/runtime.test.ts"],
    says: "a forget after a defect stopped the Runtime is told to pass forget on the first dispose",
    rule: "Diagnostics O2",
    edits: [
      {
        file: "src/host/close.ts",
        find: '  if (!facts.asked) return refuse(facts.stopped ? "stopped" : "late");',
        replace: '  if (!facts.asked) return refuse("late");',
      },
    ],
  },

  {
    name: "forget-late-decided-apart",
    tests: ["tests/restore/forget-scope.test.ts"],
    says: "a forget asked after the close passed it is refused whatever the one decision says",
    rule: "Restore R10",
    edits: [
      {
        file: "src/host/close.ts",
        find: "      Nothing: () => [],",
        replace: '      Nothing: () => unforgotten("late").diagnostics,',
      },
    ],
  },

  {
    name: "forget-says-store-failed",
    tests: ["src/catalog.test.ts", "tests/restore/forget-scope.test.ts"],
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
];
