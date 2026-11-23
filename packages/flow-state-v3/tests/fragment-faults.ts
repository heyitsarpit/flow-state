import type { Fault } from "./faults.ts";

const SECTIONS = "tests/draft/sections.test.ts";

/**
 * The fragments slice's planted faults: instances, their walk and their work.
 */
export const fragmentFaults: ReadonlyArray<Fault> = [
  {
    name: "displaced-subject-dropped",
    tests: [SECTIONS],
    says: "a copy's displaced Attempt is read back without its subject, so its identity is withheld",
    rule: "WriteAhead I21",
    edits: [
      {
        file: "src/core/record-work.ts",
        find: "      text: keyTextOfLane(d.actor, laneOperation(d.operation, subjectOf(d.head.owner)), d.lane),",
        replace: "      text: keyTextOfLane(d.actor, d.operation, d.lane),",
      },
    ],
  },
  {
    name: "freeze-drops-memory",
    tests: ["tests/home/probes.test.ts"],
    says: "a frozen copy loses its memory",
    rule: "Changes Instances, Freeze",
    edits: [
      {
        file: "src/core/instance-steps.ts",
        find: '        if (instance !== undefined) next.set(at, { ...instance, status: "Frozen" });',
        replace:
          '        if (instance !== undefined) next.set(at, { ...instance, status: "Frozen", memory: {} });',
      },
    ],
  },
  {
    name: "fold-refused",
    tests: ["tests/shop/cart-lines.test.ts", "tests/chat/composer.test.ts"],
    says: "a site's second write refuses the turn instead of folding",
    rule: "Changes W5",
    edits: [
      {
        file: "src/core/walk.ts",
        find: "  if (Object.keys(written).some((field) => (owned.get(field) ?? site) !== site)) return false;",
        replace: "  if (Object.keys(written).some((field) => owned.has(field))) return false;",
      },
    ],
  },
  {
    name: "each-reaches-frozen",
    tests: ["tests/home/fan-out.test.ts", "tests/kanban/fan-out.test.ts"],
    says: "a raise into .each copies reaches frozen copies too",
    rule: "Changes R15, W10",
    edits: [
      {
        file: "src/core/walk.ts",
        find: '      i.slot === slot && i.status === "Live" && addressKey(i.address.slice(0, -1)) === view.key,',
        replace: "      i.slot === slot && addressKey(i.address.slice(0, -1)) === view.key,",
      },
    ],
  },
  {
    name: "each-out-of-order",
    tests: ["tests/home/fan-out.test.ts", "tests/kanban/fan-out.test.ts"],
    says: "a raise reaches the copies in reverse list order",
    rule: "Changes R15",
    edits: [
      {
        file: "src/core/walk.ts",
        find: "  const targets = [...w.live.values()].filter(",
        replace: "  const targets = [...w.live.values()].toReversed().filter(",
      },
    ],
  },
  {
    name: "each-none-refused",
    tests: ["tests/home/fan-out.test.ts", "tests/kanban/fan-out.test.ts"],
    says: "a raise into an .each slot with no live copy refuses the turn",
    rule: "Changes W10",
    edits: [
      {
        file: "src/core/walk.ts",
        find: '  if (Option.isNone(slot.each) && targets.length === 0) return refuse(w, "InvalidTurn", raise.slot);',
        replace: '  if (targets.length === 0) return refuse(w, "InvalidTurn", raise.slot);',
      },
    ],
  },
  {
    name: "deny-copy-not-refused",
    tests: ["tests/kanban/fan-out.test.ts"],
    says: "a copy whose alternatives all decline is skipped instead of refusing the turn",
    rule: "Changes R15",
    edits: [
      {
        file: "src/core/walk.ts",
        find: '      Declined: () => refuse(w, "InvalidTurn", raise.slot),',
        replace: "      Declined: () => undefined,",
      },
    ],
  },
  {
    name: "abandoned-on-exit",
    tests: ["tests/shop/checkout-fragments.test.ts", "tests/wizard/quote.test.ts"],
    says: "a subroutine's own exit runs its whenAbandoned",
    rule: "Changes End table, Exit",
    edits: [
      {
        file: "src/core/instances.ts",
        find: '  cause === "Left" || cause === "KeyGone" || cause === "Reset";',
        replace:
          '  cause === "Left" || cause === "KeyGone" || cause === "Reset" || cause === "Exit";',
      },
    ],
  },

  {
    name: "r0-ends-untold",
    tests: ["tests/shop/checkout-fragments.test.ts", "tests/sign-in/reauth.test.ts"],
    says: "an instance left by its host's transition runs no whenAbandoned",
    rule: "Changes I8, End table Left",
    edits: [
      {
        file: "src/core/instances.ts",
        find: '  cause === "Left" || cause === "KeyGone" || cause === "Reset";',
        replace: '  cause === "KeyGone" || cause === "Reset";',
      },
    ],
  },
  {
    name: "child-outlives-host",
    tests: ["tests/kanban/board.test.ts", "tests/chat/composer.test.ts"],
    says: "an ended host's descendants are kept",
    rule: "Changes I2, End table HostEnded",
    edits: [
      {
        file: "src/core/instances.ts",
        find: '      ends.push(InstanceStep.End({ address: child.address, at: child.at, cause: "HostEnded" }));',
        replace: "      void child;",
      },
    ],
  },

  {
    name: "freeze-no-interrupted-row",
    tests: ["tests/home/probes.test.ts"],
    says: "a freeze drops a waiting lookup with no Interrupted row",
    rule: "Changes Holders, Freeze; Operations P5",
    edits: [
      {
        file: "src/core/entry-slots.ts",
        find: "        if (entry !== undefined) owe(holder, slot, entry, ReadEnding.Interrupted());",
        replace:
          "        if (entry !== undefined && !slot.waiting) owe(holder, slot, entry, ReadEnding.Interrupted());",
      },
    ],
  },
  {
    name: "life-row-reaches-successor",
    tests: ["tests/home/probes.test.ts"],
    says: "an ended copy's waiting lookup is heard by the next copy at its address",
    rule: "Changes R17",
    edits: [
      {
        file: "src/core/apply.ts",
        find: "          End: ({ at }) => parts.entries.endScope(incarnation, at),",
        replace: "          End: () => undefined,",
      },
    ],
  },
  {
    name: "lane-shared-by-subjects",
    tests: [SECTIONS],
    says: "two instances' commits with one operation key share one lane, so a cancel policy stops the other's",
    rule: "Changes R17",
    edits: [
      {
        file: "src/core/world.ts",
        find: "  Option.match(subject, { onNone: () => operation, onSome: (at) => `${at}#${operation}` });",
        replace: "  Option.match(subject, { onNone: () => operation, onSome: () => operation });",
      },
    ],
  },
];
