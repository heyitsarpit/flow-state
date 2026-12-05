import type { Fault } from "./faults.ts";

const ENDING = "tests/turn/ending-turn-commands.test.ts";

const COMMENTS = "tests/kanban/comment.test.ts";

/**
 * The last will's planted faults: what an instance's end releases of the work on its lanes, the
 * turns that would issue work into an instance they end, and the place its owed endings are heard.
 */
export const endingFaults: ReadonlyArray<Fault> = [
  {
    name: "ending-turn-command-cancelled",
    tests: [ENDING, COMMENTS],
    says: "a listed cancel also releases the work the ending turn itself commanded",
    rule: "Changes R16, End table",
    edits: [
      {
        file: "src/core/apply.ts",
        find: "      const earlier = workFor(incarnation.actor, released);",
        replace: "      const earlier = workFor(incarnation.actor, []);",
      },
      {
        file: "src/core/apply.ts",
        find: "        releaseOwned(incarnation, ended, operation, earlier);",
        replace:
          "        releaseOwned(incarnation, ended, operation, workBefore(incarnation.actor));",
      },
    ],
  },
  {
    name: "retry-scoped-by-admission",
    tests: [ENDING],
    says: "a retry the ending turn issues counts as earlier work, since its row was admitted earlier",
    rule: "Changes R16, End table",
    edits: [
      {
        file: "src/core/lane-releases.ts",
        find: '      !(Phase.$is("Held")(was.phase) && !Phase.$is("Held")(lane.head.phase))',
        replace: '      Phase.$is("Held")(was.phase) === Phase.$is("Held")(was.phase)',
      },
    ],
  },
  {
    name: "stale-kept-beside-new",
    tests: [COMMENTS],
    says: "a listed cancel is skipped on a lane where the ending turn also queued work",
    rule: "Changes R16, End table",
    edits: [
      {
        file: "src/core/lane-releases.ts",
        find: "    if (!headEarlier(id, lane, earlier)) return;",
        replace: "    if (!headEarlier(id, lane, earlier) || lane.queue.length > 0) return;",
      },
    ],
  },
  {
    name: "stale-blocks-new",
    tests: [COMMENTS],
    says: "a released head left awaiting its interrupted call keeps the ending turn's work queued",
    rule: "Changes R16, End table",
    edits: [
      {
        file: "src/core/cells.ts",
        find: "    OnWire: stepAside,",
        replace: "    OnWire: (head) => Move.Interrupt({ call: head.phase.call }),",
      },
    ],
  },
  {
    name: "leaving-raise-builds",
    tests: [ENDING],
    says: "a raise into a slot from an alternative that leaves the slot's state constructs",
    rule: "Machines O1",
    edits: [
      {
        file: "src/compile-slots.ts",
        find: "        return leaves(alternative.target, at)",
        replace: "        return leaves(Option.none(), at)",
      },
    ],
  },
  {
    name: "leaving-callback-builds",
    tests: [ENDING],
    says: "a callback filling that moves its host out of the placement's state constructs",
    rule: "Machines O2",
    edits: [
      {
        file: "src/compile-slots.ts",
        find: "        leaves(alternative.target, s.at)",
        replace: "        leaves(Option.none(), s.at)",
      },
    ],
  },
  {
    name: "unsent-ending-loses-scope",
    tests: ["tests/draft/sections.test.ts"],
    says: "a copy's never-sent ending is owed to the root, so the copy that started the work never hears it",
    rule: "Changes R3, R17",
    edits: [
      {
        file: "src/core/lane-moves.ts",
        find: "      ...oweOf(at, Option.some(head.id), head.input, head.owner, attemptedOf(head)),",
        replace:
          "      ...oweOf(at, Option.some(head.id), head.input, OwnedBy.Root(), attemptedOf(head)),",
      },
    ],
  },
  {
    name: "read-back-ending-loses-scope",
    tests: ["tests/draft/sections.test.ts"],
    says: "a row read back under a copy's subject is heard by the root, so the root hears it at the boot instead of the copy at its place",
    rule: "Changes R3, R17",
    edits: [
      {
        file: "src/core/admit-work.ts",
        find: "    scope: addressKey(address),",
        replace: "    scope: addressKey([]),",
      },
    ],
  },
];
