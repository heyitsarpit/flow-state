import type { Fault } from "./faults.ts";

/**
 * Wrong runtimes only several fixtures in one Runtime can show: a write batch that carries records
 * of two apps, told apart by their machines' namespaces, and is refused. Each fixture's machines
 * share one namespace, so no fixture alone can show it.
 */
export const mixFaults: ReadonlyArray<Fault> = [
  {
    name: "refusal-reaches-first-namespace-only",
    tests: ["tests/generated/mix.test.ts"],
    says: "a refused batch answers refused only its first ticket; the others, another app's capture among them, are answered landed and sent",
    rule: "WriteAhead I15",
    edits: [
      {
        file: "src/host/edge-table.ts",
        find: "  const answered = (head?.tickets ?? []).map((t) => [t, false] as const);",
        replace: "  const answered = (head?.tickets ?? []).map((t, n) => [t, n > 0] as const);",
      },
    ],
  },
];
