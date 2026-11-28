import type { Fault } from "./faults.ts";

const SECTIONS = "tests/draft/sections.test.ts";

const ADDONS = "tests/wizard/addons.test.ts";

/**
 * The fragments slice's planted faults: instances, their walk and their work.
 */
export const fragmentFaults: ReadonlyArray<Fault> = [
  {
    name: "copy-index-stale",
    tests: ["tests/kanban/board.test.ts"],
    says: "a copy's item is read from the index of the first list indexed, not of its host's list now",
    rule: "Fragments copies (an item read from its host's list)",
    edits: [
      {
        file: "src/core/walk-state.ts",
        find: "  const byField = listIndexes.get(list) ?? new Map<string, ReadonlyMap<string, Values[string]>>();",
        replace:
          "  const byField = stale ?? new Map<string, ReadonlyMap<string, Values[string]>>();\n  stale = byField;",
      },
      {
        file: "src/core/walk-state.ts",
        find: "const listIndexes = new WeakMap<",
        replace:
          "let stale: Map<string, ReadonlyMap<string, Values[string]>> | undefined;\nconst listIndexes = new WeakMap<",
      },
    ],
  },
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
    tests: ["tests/home/fan-out.test.ts", "tests/kanban/fan-out.test.ts", ADDONS],
    says: "a raise reaches the copies in the order they started, not their list's order",
    rule: "Changes R15",
    edits: [
      {
        file: "src/core/walk.ts",
        find: "      return instances.toSorted((a, b) => at(a) - at(b));",
        replace: "      return instances.toSorted((a, b) => at(a) * 0 - at(b) * 0);",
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
        find: "            parts.entries.endScope(incarnation, at);\n",
        replace: "",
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
  {
    name: "added-copy-restarts",
    tests: [ADDONS],
    says: "a copy added on a state is restarted in the turn that adds it, its callback run and its memory reset",
    rule: "Changes R12, the instances table",
    edits: [
      {
        file: "src/core/walk-state.ts",
        find: "          startedOf(start, { id: UNMINTED, activations: [], place: start.place }),",
        replace:
          "          startedOf(start, { id: UNMINTED, activations: [], place: Option.none() }),",
      },
    ],
  },
  {
    name: "boot-place-root-only",
    tests: [ADDONS],
    says: "the boot gives a place only to instances one level deep, so a trait inside a subroutine's state restarts at every reload",
    rule: "Changes I14; Restore R1",
    edits: [
      {
        file: "src/core/instance-steps.ts",
        find: "          : Option.map(Option.fromUndefinedOr(restored.get(host)), controlOfInstance);",
        replace: "          : Option.map(Option.none<Instance>(), controlOfInstance);",
      },
    ],
  },
  {
    name: "each-without-key-accepted",
    tests: ["tests/compile/each.test.ts"],
    says: "an .each over a list with no by is accepted, so every entry is keyed alike and all but one dropped",
    rule: "Machines O1, .each by",
    edits: [
      {
        file: "src/placement.ts",
        find: "          if (!read.list) return [];",
        replace: "          if (!read.list || Option.isNone(each.by)) return [];",
      },
    ],
  },
  {
    name: "skipped-copy-unnamed",
    tests: ["tests/turn/fan-out-skip.test.ts"],
    says: "a copy a raise finds no handler in is skipped without being named on the turn",
    rule: "Changes W10",
    edits: [
      {
        file: "src/core/walk.ts",
        find: "          onSome: () => void w.skipped.push(target.at),",
        replace: "          onSome: () => undefined,",
      },
    ],
  },
  {
    name: "host-ended-runs-callback",
    tests: [ADDONS],
    says: "an instance ended with its host runs its whenAbandoned",
    rule: "Changes I8, End table HostEnded",
    edits: [
      {
        file: "src/core/instances.ts",
        find: '  cause === "Left" || cause === "KeyGone" || cause === "Reset";',
        replace:
          '  cause === "Left" || cause === "KeyGone" || cause === "Reset" || cause === "HostEnded";',
      },
    ],
  },
  {
    name: "keygone-untold",
    tests: [ADDONS],
    says: "a copy whose key left its list runs no whenAbandoned",
    rule: "Changes I8, End table KeyGone",
    edits: [
      {
        file: "src/core/instances.ts",
        find: '  cause === "Left" || cause === "KeyGone" || cause === "Reset";',
        replace: '  cause === "Left" || cause === "Reset";',
      },
    ],
  },
  {
    name: "reset-untold",
    tests: [ADDONS, "tests/chat/composer.test.ts"],
    says: "an instance reset by its reset value runs no whenAbandoned",
    rule: "Changes I8, End table Reset",
    edits: [
      {
        file: "src/core/instances.ts",
        find: '  cause === "Left" || cause === "KeyGone" || cause === "Reset";',
        replace: '  cause === "Left" || cause === "KeyGone";',
      },
    ],
  },
  {
    name: "started-host-starts-no-child",
    tests: [ADDONS],
    says: "an instance started in a reconcile does not start its own children in it",
    rule: "Changes I1, the instances table",
    edits: [
      {
        file: "src/core/instances.ts",
        find: "    for (const slot of scope.compiled.slots) {",
        replace: "    for (const slot of scope.starting ? [] : scope.compiled.slots) {",
      },
    ],
  },
  {
    name: "id-kept-on-reset",
    tests: [ADDONS],
    says: "an instance restarted at its address keeps the id of the one it replaced",
    rule: "Changes I3",
    edits: [
      {
        file: "src/core/instance-steps.ts",
        find: "          startedOf(start, {\n            id: mint(),",
        replace:
          "          startedOf(start, {\n            id: stored.get(start.at)?.id ?? mint(),",
      },
    ],
  },
  {
    name: "boot-reset-unreported",
    tests: ["tests/chat/reset-at-boot.test.ts"],
    says: "an instance the boot resets is dropped with no InstanceReset report",
    rule: "Changes R5; Restore R2",
    edits: [
      {
        file: "src/core/instance-steps.ts",
        find: '      if (InstanceStep.$is("End")(step) && step.cause === "Reset")',
        replace: '      if (InstanceStep.$is("End")(step) && step.cause === "Exit")',
      },
    ],
  },
  {
    name: "repair-refuses",
    tests: ["tests/shop/cart-lines.test.ts", "tests/chat/composer.test.ts"],
    says: "a repaired list refuses the turn instead of keeping each key's first position",
    rule: "Changes Instances, repair",
    edits: [
      {
        file: "src/core/walk-state.ts",
        find: "  for (const repair of reconciled.success.repairs) w.repaired.set(repair.address, repair);",
        replace:
          '  for (const repair of reconciled.success.repairs) refuse(w, "InvalidTurn", repair.address);',
      },
    ],
  },
  {
    name: "guard-reads-other-subject",
    tests: ["tests/chat/composer.test.ts"],
    says: "a guard in a copy reads a lane by its operation without the copy's subject, never its own",
    rule: "Operations R15, I21",
    edits: [
      {
        file: "src/core/instance-steps.ts",
        find: "        subject: Option.some(scope),",
        replace: "        subject: Option.none<AddressKey>(),",
      },
    ],
  },
  {
    name: "second-site-overwrites",
    tests: [ADDONS],
    says: "a key written by two sites in one turn takes the later write instead of refusing the turn",
    rule: "Changes W4",
    edits: [
      {
        file: "src/core/walk.ts",
        find: "  if (Object.keys(written).some((field) => (owned.get(field) ?? site) !== site)) return false;",
        replace: "  if (Object.keys(written).some(() => false)) return false;",
      },
    ],
  },
  {
    name: "actor-end-keeps-cancels",
    tests: ["tests/chat/composer.test.ts"],
    says: "an actor's disposal applies none of the cancels its instances' whenAbandoned lists",
    rule: "Changes R16, End table ActorEnded",
    edits: [
      {
        file: "src/core/actor-writes.ts",
        find: "      for (const operation of releasesOf(instance, true))",
        replace: "      for (const operation of releasesOf(instance, true).slice(0, 0))",
      },
    ],
  },
  {
    name: "actor-end-ignores-on-dispose",
    tests: ["tests/draft/sections.test.ts"],
    says: "an actor's disposal applies a listed cancel kept from it with onDispose: false",
    rule: "Changes R16, End table ActorEnded",
    edits: [
      {
        file: "src/core/instance-steps.ts",
        find: '    .flatMap((a) => (Abandon.$is("Cancel")(a) && (!disposal || a.onDispose) ? [a.operation] : []));',
        replace:
          '    .flatMap((a) => (Abandon.$is("Cancel")(a) && (disposal || !disposal) ? [a.operation] : []));',
      },
    ],
  },
  {
    name: "ended-scope-arms",
    tests: [ADDONS, "tests/home/probes.test.ts"],
    says: "an instance's parts arm schedules after it ended: for a scope no longer live, and for a new instance started at its address",
    rule: "Changes I10, R18",
    edits: [
      {
        file: "src/core/walk-record.ts",
        find: "  const own = walked.parts.filter((p, index) => !ofEnded(walked, index, p.scope));",
        replace:
          "  const own = walked.parts.filter((p, index) => p === p || !ofEnded(walked, index, p.scope));",
      },
      {
        file: "src/core/walk-record.ts",
        find: "    .filter((scope) => scope !== ROOT && walked.live.has(scope))",
        replace: "    .filter((scope) => scope !== ROOT)",
      },
    ],
  },
  {
    name: "successor-takes-memory",
    tests: [ADDONS],
    says: "a new instance started at an ended one's address takes the memory the ended one wrote in that turn",
    rule: "Changes I3, the instances table",
    edits: [
      {
        file: "src/core/walk-state.ts",
        find: "      w.after.delete(at);",
        replace: "      void w.after;",
      },
    ],
  },
  {
    name: "runtime-disposal-cancels",
    tests: ["tests/shop/checkout-fragments.test.ts"],
    says: "a Runtime's disposal applies the cancels its instances' whenAbandoned lists, at its start and at each actor's end",
    rule: "Changes End table, Runtime disposal",
    edits: [
      {
        file: "src/core/disposal.ts",
        find: 'import { Cue } from "./cells.ts";',
        replace:
          'import { Cue } from "./cells.ts";\nimport { releasesOf } from "./instance-steps.ts";\nimport { makeReleases } from "./lane-releases.ts";',
      },
      {
        file: "src/core/disposal.ts",
        find: "    lanes.everyLane(Cue.DisposalStarts());",
        replace:
          "    for (const incarnation of tx.world().incarnations.values())\n      for (const instance of incarnation.instances.values())\n        for (const operation of releasesOf(instance, true))\n          makeReleases(tx, lanes, ledger).releaseOwned(incarnation, instance, operation, makeReleases(tx, lanes, ledger).workBefore(incarnation.actor));\n\n    lanes.everyLane(Cue.DisposalStarts());",
      },
      {
        file: "src/core/apply.ts",
        find: 'import { makeActorWrites } from "./actor-writes.ts";',
        replace:
          'import { makeActorWrites } from "./actor-writes.ts";\nimport { releasesOf } from "./instance-steps.ts";',
      },
      {
        file: "src/core/apply.ts",
        find: "        if (Option.isSome(before) && ending.drops) dropped(before.value, ending);",
        replace:
          "        if (Option.isSome(before)) {\n          if (ending.drops) dropped(before.value, ending);\n          else\n            for (const instance of before.value.instances.values())\n              for (const operation of releasesOf(instance, true))\n                releaseOwned(before.value, instance, operation, workBefore(before.value.actor));\n        }",
      },
    ],
  },
  {
    name: "slot-name-clash-accepted",
    tests: ["tests/compile/each.test.ts"],
    says: "a trait slot named like a memory field is accepted, so a snapshot shows one value over the other",
    rule: "Machines, one name namespace",
    edits: [
      {
        file: "src/definition-declare.ts",
        find: "    ...slotNameFindings(slots, new Set(Object.keys(memory))),",
        replace: "    ...slotNameFindings(slots, new Set<string>()),",
      },
    ],
  },
  {
    name: "ending-turn-drops-commands",
    tests: ["tests/turn/ending-turn-commands.test.ts"],
    says: "a commit or retry a copy issues in the turn that ends it is dropped instead of going to its lane",
    rule: "Changes R16, R17",
    edits: [
      {
        file: "src/core/walk-record.ts",
        find: "      actions: ended ? actions.success.filter(outlivesItsScope) : actions.success,",
        replace:
          '      actions: ended ? actions.success.filter(Resolved.$is("Send")) : actions.success,',
      },
    ],
  },
];
