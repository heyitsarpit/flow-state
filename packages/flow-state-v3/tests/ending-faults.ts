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
        find: "    Cancelling: () => Move.StepAside(),",
        replace: "    Cancelling: stay,",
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
    tests: ["tests/chat/composer.test.ts"],
    says: "a copy's never-sent ending is routed from the active leaf, so once its lane is gone it is saved under the root and no later copy at its place hears it",
    rule: "Changes R3, R17",
    edits: [
      {
        file: "src/core/lane-moves.ts",
        find: '    OwnedBy.$is("Scope")(owner) ? Route.From({ owner }) : Route.Current();',
        replace: "    Route.Current();",
      },
    ],
  },
  {
    name: "read-back-ending-loses-scope",
    tests: ["tests/chat/composer.test.ts"],
    says: "an ending read back under a copy's subject is routed from the active leaf, so the root hears it at the boot instead of the next copy at its place",
    rule: "Changes R3, R17",
    edits: [
      {
        file: "src/core/admit-work.ts",
        find: "    onSome: (at) => Route.From({ owner: OwnedBy.Scope({ at }) }),",
        replace: "    onSome: () => Route.Current(),",
      },
    ],
  },
];
