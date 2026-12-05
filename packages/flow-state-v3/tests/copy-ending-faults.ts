import type { Fault } from "./faults.ts";

const SECTIONS = "tests/draft/sections.test.ts";

/**
 * The planted faults of an ending reaching the copy that started its work: one per rule it
 * keeps, each caught alone by its target.
 */
export const copyEndingFaults: ReadonlyArray<Fault> = [
  {
    name: "released-rows-kept",
    tests: [SECTIONS],
    says: "a released Attempt's open rows stay owed, so a copy placed again at its address hears it",
    rule: "WriteLanes I15",
    edits: [
      {
        file: "src/core/lane-moves.ts",
        find: "    vacate(at, lane);\n    ledger.released(at.actor, lane.head.id);\n",
        replace: "    vacate(at, lane);\n",
      },
    ],
  },
  {
    name: "released-ending-heard",
    tests: ["tests/kanban/comment.test.ts"],
    says: "a release on leave owes its on-wire Attempt's later ending, so the next copy of its subject hears it",
    rule: "WriteLanes R16",
    edits: [
      {
        file: "src/core/lane-moves.ts",
        find: "        displace(at, lane, DisplacedEnding.Released());",
        replace: "        displace(at, lane, DisplacedEnding.Owed());",
      },
    ],
  },
  {
    name: "displaced-left-owed",
    tests: [SECTIONS],
    says: "a release on leave skips a head displaced from the copy's lane, so the copy placed again at its address hears it",
    rule: "WriteLanes R16",
    edits: [
      {
        file: "src/core/lane-releases.ts",
        find: "      if (sameActor(d.actor, incarnation.actor) && owned(d)) lanes.leaveDisplaced(key);\n",
        replace: "",
      },
    ],
  },
  {
    name: "decline-heard-at-root",
    tests: [SECTIONS],
    says: "a copy's declined commit is owed to the root, not to the copy's subject",
    rule: "Changes R3",
    edits: [
      {
        file: "src/core/lanes.ts",
        find: "      route: Route.Current(),\n      scope: subjectKeyOf(owner),\n",
        replace: "      route: Route.Current(),\n      scope: subjectKeyOf(OwnedBy.Root()),\n",
      },
    ],
  },
  {
    name: "copy-read-heard-again",
    tests: ["tests/home/probes.test.ts"],
    says: "a copy's End leaves the rows owed to its life, so the next copy at its address hears its reads",
    rule: "Changes R17",
    edits: [
      {
        file: "src/core/apply.ts",
        find: "            ledger.ended(incarnation.actor, at);\n",
        replace: "",
      },
    ],
  },
  {
    name: "restored-row-at-root",
    tests: [SECTIONS],
    says: "an ending the boot derives for a copy's lane is heard by the root, not by the copy's subject",
    rule: "Changes R3",
    edits: [
      {
        file: "src/core/admit-work.ts",
        find: "  const ended = { actor, operation: operation.name, scope: addressKey(where.address), kept: false };",
        replace:
          "  const ended = { actor, operation: operation.name, scope: addressKey([]), kept: false };",
      },
    ],
  },
];
