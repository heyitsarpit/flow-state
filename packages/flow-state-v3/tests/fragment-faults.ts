import type { Fault } from "./faults.ts";

const SECTIONS = "tests/pending/draft/sections.test.ts";

/**
 * The fragments slice's planted faults: instances, their walk and their work.
 */
export const fragmentFaults: ReadonlyArray<Fault> = [
  {
    name: "lane-shared-by-subjects",
    tests: [SECTIONS],
    says: "two instances' commits with one operation key share one lane, so a cancel policy stops the other's",
    rule: "Changes R17",
    edits: [
      {
        file: "src/core/world.ts",
        find: "      Option.match(subject, { onNone: () => operation, onSome: (at) => `${at}#${operation}` }),",
        replace:
          "      Option.match(subject, { onNone: () => operation, onSome: () => operation }),",
      },
    ],
  },
];
