import type { Fault } from "./faults.ts";

const TOASTER = "tests/kanban/toaster.test.ts";

const MENU = "tests/kanban/menu.test.ts";

const MENU_TOAST = "tests/kanban/menu-toast.test.ts";

const ORDERS = "tests/number-input/orders.test.ts";

const RELEASES = [
  "tests/kanban/preferences-release.test.ts",
  "tests/number-input/order-release.test.ts",
];

const TOASTER_MACHINE = "fixtures/kanban/machines/toaster.ts";

/**
 * The UI slice's planted faults: the toaster's keyed, held and restarted timers and its root
 * emits, the card menu's subroutines and their work, the order form's reads, and the records of
 * the slice's persisted machines.
 */
export const uiFaults: ReadonlyArray<Fault> = [
  {
    name: "firing-by-key",
    tests: [TOASTER],
    says: "a firing takes the timer of its key whatever its arming, so an old timer's firing takes a toast shown again under its id",
    rule: "Schedules R12",
    edits: [
      {
        file: "src/core/schedule-firing.ts",
        find: "      (due) => due.run.arming === arming && due.dueAt <= tx.env.now,",
        replace: "      () => true,",
      },
      {
        file: "src/core/schedule-alarms.ts",
        find: "        if (!kept.has(alarmKey(alarm))) tx.clearAlarm(alarm);",
        replace: "        void alarm;",
      },
    ],
  },
  {
    name: "due-order-by-arming",
    tests: [TOASTER],
    says: "timers due at the same instant fire in the order they were armed, not by their keys' text",
    rule: "Schedules R12",
    edits: [
      {
        file: "src/core/schedule-plan.ts",
        find: "    byCodeUnits(keyTextOf(a.tracked), keyTextOf(b.tracked));",
        replace: "    Number(a.run.arming) - Number(b.run.arming);",
      },
    ],
  },
  {
    name: "one-reason-resumes",
    tests: [TOASTER],
    says: "a held timer resumes when one of its pause reasons clears, though another still holds",
    rule: "Schedules R6, I3",
    edits: [
      {
        file: "src/core/schedule-decision.ts",
        find: "      if (reasons.length > 0) return arming;",
        replace: "      if (reasons.length > 1) return arming;",
      },
    ],
  },
  {
    name: "restart-on-any-change",
    tests: [TOASTER],
    says: "a timer restarts on every turn that reads its inputs, not only when its restartOn selection changed",
    rule: "Schedules R7",
    edits: [
      {
        file: "src/core/schedule-decision.ts",
        find: '  if (unchanged && timer.selection._tag === "Read")\n    return { selection: timer.selection, restart: false };',
        replace:
          '  if (unchanged && timer.selection._tag === "Read")\n    return {\n      selection: timer.selection,\n      restart: Occasion.$is("Context")(pass.occasion) || Option.exists(turn, (t) => !t.disarmed),\n    };',
      },
    ],
  },
  {
    name: "held-time-counts",
    tests: [TOASTER],
    says: "a pause reason never holds a due timer, so the time it is held counts toward its deadline",
    rule: "Schedules I12",
    edits: [
      {
        file: "src/core/schedule-decision.ts",
        find: "      if (reasons.length === 0) return arming;",
        replace: "      if (reasons.length >= 0) return arming;",
      },
    ],
  },
  {
    name: "orphan-key-kept",
    tests: [MENU],
    says: "a key that leaves a schedule's keys keeps its timer, so the menu's button gone and back still closes it",
    rule: "Schedules R11",
    edits: [
      {
        file: "src/core/schedule-decision.ts",
        find: "        timers: new Map(decidedTimers.map((t) => [textOf(t.key), t])),",
        replace:
          '        timers: new Map([\n          ...(Option.isSome(before) && before.value._tag === "Keyed" ? before.value.timers : []),\n          ...decidedTimers.map((t) => [textOf(t.key), t] as const),\n        ]),',
      },
    ],
  },
  {
    name: "refused-start-reraised",
    tests: [TOASTER],
    says: "a retried start refused as before raises its issue again on every occasion, as if a turn were refused",
    rule: "Schedules R11, R5",
    edits: [
      {
        file: "src/core/schedule-decision.ts",
        find: "    if (Option.isSome(given) || !refusedAlready(timer, first.failure))",
        replace: "    if (Option.isSome(given) || refusedAlready(timer, first.failure) || true)",
      },
    ],
  },
  {
    name: "emit-dropped-on-removal",
    tests: [TOASTER],
    says: "the root's emits of a turn that also ends a copy are dropped",
    rule: "Changes R19",
    edits: [
      {
        file: "src/core/apply.ts",
        find: '    const emits = Change.$is("Turn")(change) ? change.turn.parts.flatMap((p) => p.emits) : [];',
        replace:
          '    const emits =\n      Change.$is("Turn")(change) && !change.turn.steps.some((s) => s._tag === "End")\n        ? change.turn.parts.flatMap((p) => p.emits)\n        : [];',
      },
    ],
  },
  {
    name: "w0-before-move",
    tests: [MENU, MENU_TOAST],
    says: "a source's raises reach the instances of the state it leaves, not of the one it enters, so a subroutine never hears the event that starts it",
    rule: "Changes R15",
    edits: [
      {
        file: "src/core/walk.ts",
        find: "      settle(w, true, false, true);",
        replace: "      settle(w, false, false, true);",
      },
    ],
  },
  {
    name: "reload-emits",
    tests: [MENU],
    says: "an actor made again from its props at a reload tells its view something, as if a turn had run",
    rule: "Changes R19, I14",
    edits: [
      {
        file: "src/core/apply.ts",
        find: '    const emits = Change.$is("Turn")(change) ? change.turn.parts.flatMap((p) => p.emits) : [];',
        replace:
          '    const emits = Change.$is("Turn")(change)\n      ? change.turn.parts.flatMap((p) => p.emits)\n      : Change.$is("Begin")(change)\n        ? [{ address: ROOT, name: "Chose", payload: { item: "archive" } }]\n        : [];',
      },
    ],
  },
  {
    name: "ended-scope-ending-to-host",
    tests: ["tests/kanban/ended-scope.test.ts", MENU_TOAST],
    says: "a write's ending whose subroutine has ended is delivered to its host",
    rule: "Changes R17",
    edits: [
      {
        file: "src/core/serve.ts",
        find: "      () => Option.map(routeOf(trigger).ending, (row) => row.scope),",
        replace:
          "      () => Option.map(routeOf(trigger).ending, (row) => (incarnation.instances.has(row.scope) ? row.scope : ROOT)),",
      },
      {
        file: "src/core/serve.ts",
        find: "      onNone: () => Option.isNone(ending.life),",
        replace: "      onNone: () => false,",
      },
      {
        file: "src/core/serve.ts",
        find: "    const unheard = ending.scope !== ROOT && Option.isNone(instance);",
        replace: "    const unheard = false;",
      },
    ],
  },
  {
    name: "second-undo-sent",
    tests: [TOASTER],
    says: "an undo while the card's restore is out sends a second restore",
    rule: "the toaster's undo, one per card",
    edits: [
      {
        file: TOASTER_MACHINE,
        find: "        O.restoreCard.idle(({ memory, event }) => ({\n          card: Option.getOrThrow(cardOf(memory, event.id)),\n        })),\n      ],\n      actions: [",
        replace: "      ],\n      actions: [",
      },
    ],
  },
  {
    name: "card-toast-doubled",
    tests: [TOASTER],
    says: "a card archived elsewhere under a new id gets a second toast, so the first stays loading for good",
    rule: "the toaster's card toasts, one per card",
    edits: [
      {
        file: TOASTER_MACHINE,
        find: '          ({ memory, event }) => !hasToast(memory, event.card) || deny("CardShown"),\n        ],\n        updateMemory: ({ memory, event }) =>\n          aboutAfter(\n            memory,\n            event.id,\n            event.card,\n            Archive.cases.Archived.make({ title: event.title }),\n          ),',
        replace:
          "        ],\n        updateMemory: ({ memory, event }) =>\n          aboutAfter(\n            memory,\n            event.id,\n            event.card,\n            Archive.cases.Archived.make({ title: event.title }),\n          ),",
      },
    ],
  },
  {
    name: "archive-takes-other-toast",
    tests: [TOASTER],
    says: "an archive of one card under the id of a toast about another replaces it, so the first card's answer finds no toast",
    rule: "the toaster's card toasts, one owner of their words",
    edits: [
      {
        file: TOASTER_MACHINE,
        find: '        guard: [({ memory, event }) => hasToast(memory, event.card) || deny("AboutACard")],\n        updateMemory: ({ memory, event }) =>\n          movedAfter(memory, event.card, Archive.cases.Archived.make({ title: event.title })),',
        replace:
          "        updateMemory: ({ memory, event }) =>\n          aboutAfter(memory, event.id, event.card, Archive.cases.Archived.make({ title: event.title })),",
      },
    ],
  },
  {
    name: "card-words-written",
    tests: [TOASTER],
    says: "a card toast keeps the words it was listed with, so its archive's answer never shows",
    rule: "the toaster's card toasts, words derived from the archive",
    edits: [
      {
        file: TOASTER_MACHINE,
        find: "          onSome: (stand) => ({ ...t, ...wordsOf(stand) }),",
        replace: "          onSome: () => t,",
      },
    ],
  },
  {
    name: "abandoned-load-kept",
    tests: [MENU],
    says: "an instance's read placement is kept after the instance ends, so its request is never let go",
    rule: "Changes R13",
    edits: [
      {
        file: "src/core/placements.ts",
        find: "      if (heldIn(holder, scopes) && !active.has(holderName(holder))) entries.unplace(holder);",
        replace:
          "      if (Option.isNone(holder.subject) && !active.has(holderName(holder))) entries.unplace(holder);",
      },
    ],
  },
  {
    name: "read-failure-silent",
    tests: [MENU],
    says: "a placed read whose lookup failed delivers nothing, so the submenu waits loading for good",
    rule: "Operations R3",
    edits: [
      {
        file: "src/core/entries.ts",
        find: "        for (const { h, placed } of placedOn(key)) owe(h, placed, next, ending);",
        replace:
          '        for (const { h, placed } of placedOn(key)) if (!ReadEnding.$is("Failed")(ending)) owe(h, placed, next, ending);',
      },
    ],
  },
  {
    name: "unknown-as-success",
    tests: [MENU],
    says: "a write whose answer was lost ends on the success channel",
    rule: "WriteLanes R4",
    edits: [
      {
        file: "src/core/answers.ts",
        find: '      Unknown: ({ reason, error }) => classified("unknown", reason, error),',
        replace: '      Unknown: ({ reason, error }) => classified("success", reason, error),',
      },
    ],
  },
  {
    name: "recheck-skips-lines",
    tests: [ORDERS],
    says: "a placed read's refetch asks nothing again, so a recheck reads no line's stock",
    rule: "Operations R5",
    edits: [
      {
        file: "src/core/entries.ts",
        find: '    const placed = Option.filter(placementOf(h), Placement.$is("Placed"));\n\n    if (Option.isSome(placed))\n      apply(placed.value.entry, Cue.Ask({ asker: Option.none(), refetch: true }));',
        replace: "",
      },
    ],
  },
  {
    name: "dropped-field-kept",
    tests: RELEASES,
    says: "a saved memory field the new build lacks is kept in memory, with no FieldDropped",
    rule: "Records R7",
    edits: [
      {
        file: "src/core/admit-position.ts",
        find: "    if (field === undefined) dropped.push(`memory.${name}`);",
        replace: "    if (field === undefined) read[name] = json;",
      },
    ],
  },
  {
    name: "added-field-unset",
    tests: RELEASES,
    says: "a memory field the new build adds and the record lacks does not start at its initial value",
    rule: "Records R7",
    edits: [
      {
        file: "src/core/admit-position.ts",
        find: "          memory: { ...create(compiled, input), ...memory.value },",
        replace:
          '          memory: {\n            ...Object.fromEntries(\n              compiled[InternalsId].fields\n                .filter((f) => Source.$is("Input")(f.source))\n                .map((f) => [f.name, input[f.name]]),\n            ),\n            ...memory.value,\n          },',
      },
    ],
  },
  {
    name: "undo-refuses-expiry",
    tests: [TOASTER],
    says: "a toast's running undo refuses its expiry instead of holding its time, so a toast whose undo ends late never closes",
    rule: "Schedules R6",
    edits: [
      {
        file: TOASTER_MACHINE,
        find: "            Undoing: ({ key, memory, operations }) =>\n              Option.exists(cardOf(memory, key.id), (card) =>\n                Option.exists(O.restoreCard.get(operations, { card }), (row) => row.pending),\n              ),",
        replace: "            Undoing: () => false,",
      },
      {
        file: TOASTER_MACHINE,
        find: '    Expired: {\n      guard: [({ memory, event }) => isListed(memory, event.id) || deny("Closed")],',
        replace:
          '    Expired: {\n      guard: [\n        ({ memory, event }) => isListed(memory, event.id) || deny("Closed"),\n        O.restoreCard.idle(({ memory, event }) => ({\n          card: Option.getOrElse(cardOf(memory, event.id), () => ""),\n        })),\n      ],',
      },
    ],
  },
  {
    name: "press-kept-on-refused-swipe",
    tests: [TOASTER],
    says: "a swipe refused while its toast's undo is out is denied whole, so the press is left behind",
    rule: "Schedules R6",
    edits: [
      {
        file: TOASTER_MACHINE,
        find: "      {\n        updateMemory: ({ memory, event }) => ({\n          pressed: memory.pressed.filter((id) => id !== event.id),",
        replace:
          '      {\n        guard: [({ event }) => !event.swiped || deny("Busy")],\n        updateMemory: ({ memory, event }) => ({\n          pressed: memory.pressed.filter((id) => id !== event.id),',
      },
    ],
  },
];
