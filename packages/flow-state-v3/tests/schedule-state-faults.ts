import type { Fault } from "./faults.ts";

/**
 * Wrong runtimes for the schedule state rules: a schedule's issues read from its timers' check
 * outcomes and stored nowhere, each check writing only its own field, a refused start kept, saved
 * and tried again, and a baseline kept across a reload. Each is caught by the sequence rows or a
 * Story test that cites its rule.
 */
export const scheduleStateFaults: ReadonlyArray<Fault> = [
  {
    name: "schedule-issue-stored",
    rule: "Schedules R5, I14",
    tests: ["tests/turn/schedule-sequences.test.ts"],
    says: "a schedule's failures are also stored on the incarnation, so an issue outlives the check that cleared it",
    edits: [
      {
        file: "src/core/schedules.ts",
        find: "  const reported = (",
        replace:
          "  const storedIssues: Array<ReturnType<typeof issueOf>> = [];\n  const reported = (",
      },
      {
        file: "src/core/schedules.ts",
        find: "      tx.refuse(incarnation.actor, issueOf(schedule.name, failure.key, failure));",
        replace:
          "      { tx.refuse(incarnation.actor, issueOf(schedule.name, failure.key, failure)); storedIssues.push(issueOf(schedule.name, failure.key, failure)); }",
      },
      {
        file: "src/core/schedules.ts",
        find: "        return schedules === incarnation.schedules ? incarnation : { ...incarnation, schedules };",
        replace:
          "        const stored = storedIssues.splice(0);\n        const issued = { ...incarnation, issues: [...incarnation.issues, ...stored] as typeof incarnation.issues };\n\n        return schedules === incarnation.schedules && stored.length === 0 ? incarnation : { ...issued, schedules };",
      },
    ],
  },
  {
    name: "reason-read-touches-arming",
    rule: "Schedules I10, R4",
    tests: ["tests/turn/schedule-keys-table.test.ts", "tests/turn/schedule-sequences.test.ts"],
    says: "a pause reason that throws also idles its timer, so another check's state changes with it",
    edits: [
      {
        file: "src/core/schedule-decision.ts",
        find: "  const reasons = reasoned(pass, timer);",
        replace:
          '  const reasons = reasoned(pass, timer);\n\n  if (reasons._tag === "Failed") return timerOf({ ...timer, reasons, arming: IDLE });',
      },
    ],
  },
  {
    name: "hold-skipped-without-reasons",
    rule: "Schedules R14, I3",
    tests: ["tests/restore/schedule-edits.test.ts", "tests/turn/schedule-sequences.test.ts"],
    says: "table Timing is skipped for a schedule that declares no pause reason, so a restored hold stays held",
    edits: [
      {
        file: "src/core/schedule-decision.ts",
        find: "  const timing = timed(pass, timer.key, arming, valueOf(reasons));",
        replace:
          "  const timing =\n    pass.schedule.paused.length === 0 ? arming : timed(pass, timer.key, arming, valueOf(reasons));",
      },
    ],
  },
  {
    name: "restore-drops-refused-marker",
    rule: "Schedules R1, R14",
    tests: [
      "tests/restore/schedule-records.test.ts",
      "tests/home/hub.test.ts",
      "tests/turn/schedule-sequences.test.ts",
    ],
    says: "a saved refused start decodes idle, so a reload drops its issue and never tries it again",
    edits: [
      {
        file: "src/core/schedule-restore.ts",
        find: "      Refused: ({ code, slot }) => Arming.Refused({ failure: { code, slot } }),",
        replace: "      Refused: () => Arming.Idle(),",
      },
    ],
  },
  {
    name: "refused-start-goes-idle",
    rule: "Schedules R1, I1",
    tests: ["tests/turn/schedule-keys-table.test.ts", "tests/turn/schedule-sequences.test.ts"],
    says: "a start whose first step fails leaves its timer idle with no issue",
    edits: [
      {
        file: "src/core/schedule-decision.ts",
        find: "    return Arming.Refused({ failure: first.failure });",
        replace: "    return IDLE;",
      },
    ],
  },
  {
    name: "restore-keeps-undeclared-reason",
    rule: "Schedules R14, I3",
    tests: ["tests/turn/schedule-sequences.test.ts"],
    says: "the decoder keeps a saved reason the build no longer declares, so a throwing renamed reason keeps the hold",
    edits: [
      {
        file: "src/core/schedule-restore.ts",
        find: "      reasons: Checked.Read({ value: (saved.reasons ?? []).filter((r) => declared.has(r)) }),",
        replace: "      reasons: Checked.Read({ value: saved.reasons ?? [] }),",
      },
    ],
  },
  {
    name: "first-read-restarts",
    rule: "Schedules R2, S-3",
    tests: ["tests/turn/schedule-sequences.test.ts"],
    says: "a timer's first clean selection counts as a change and restarts it",
    edits: [
      {
        file: "src/core/schedule-decision.ts",
        find: '    restart: restarts && Selection.$is("Selected")(p) && !unchanged,',
        replace: "    restart: restarts && !unchanged,",
      },
    ],
  },
  {
    name: "selection-dropped-at-wake",
    rule: "Schedules R3, I6",
    tests: ["tests/turn/schedule-sequences.test.ts", "tests/home/hub.test.ts"],
    says: "the decoder drops a saved baseline, so the next clean read after a reload is taken silently",
    edits: [
      {
        file: "src/core/schedule-restore.ts",
        find: "      selection: savedSelection(schedule, codecs, saved),",
        replace: '      selection: { _tag: "Read", value: Selection.Unselected() },',
      },
    ],
  },
  {
    name: "refused-not-retried",
    rule: "Schedules R1",
    tests: ["tests/turn/schedule-sequences.test.ts"],
    says: "a refused start is not tried again, so a delay that becomes valid never arms",
    edits: [
      {
        file: "src/core/schedule-decision.ts",
        find: '    Arming.$is("Refused")(timer.arming);',
        replace: '    Arming.$is("Refused")(timer.arming) && false;',
      },
    ],
  },
  {
    name: "reentry-finds-old-state",
    rule: "Schedules R11, I17",
    tests: ["tests/turn/schedule-sequences.test.ts"],
    says: "a re-entered state's schedules keep the old activation's timers",
    edits: [
      {
        file: "src/core/schedules.ts",
        find: "      const was = fresh.has(schedule.slot)",
        replace: '      const was = fresh.has("")',
      },
    ],
  },
  {
    name: "no-wave-after-wake",
    rule: "Schedules R3, I13",
    tests: ["tests/turn/schedule-sequences.test.ts"],
    says: "no context change is heard after a wake whose context moved, so the owed restart is lost",
    edits: [
      {
        file: "src/core/apply.ts",
        find: "                moved ? schedules.rechecked(woken, Occasion.Context()) : woken,",
        replace: "                moved ? woken : woken,",
      },
    ],
  },
  {
    name: "wake-rebases",
    rule: "Schedules R3, I13",
    tests: ["tests/turn/schedule-sequences.test.ts"],
    says: "a wake re-reads restartOn for a timer with a baseline and takes the change silently",
    edits: [
      {
        file: "src/core/schedule-decision.ts",
        find: '    (Selection.$is("Unselected")(p) ||',
        replace:
          '    (Selection.$is("Unselected")(p) ||\n      Occasion.$is("Wake")(pass.occasion) ||',
      },
    ],
  },
  {
    name: "broken-resume-restarts",
    rule: "Schedules R4",
    tests: ["tests/restore/schedule-records.test.ts"],
    says: "a series whose delay throws at the wake fires on as a Duration with no issue",
    edits: [
      {
        file: "src/core/schedule-restore.ts",
        find: '      return Cursor.Broken({ failure: { code: "InvalidTurn", slot: planned.failure } });',
        replace: "      return Cursor.Once();",
      },
    ],
  },
  {
    name: "outcome-turn-refused-again",
    rule: "Schedules R11",
    tests: ["tests/sign-in/idle.test.ts", "tests/turn/refusal.test.ts"],
    says: "an operation's outcome whose own schedule start is refused refuses its whole turn again",
    edits: [
      {
        file: "src/core/walk-record.ts",
        find: "  if (Option.isSome(failedArm) && !input.unrepeatable)",
        replace: "  if (Option.isSome(failedArm))",
      },
    ],
  },
  {
    name: "resting-record-hides-issues",
    rule: "Schedules R5",
    tests: ["tests/restore/schedule-records.test.ts"],
    says: "a resting record's snapshot shows none of the issues its saved outcomes imply",
    edits: [
      {
        file: "src/host/snapshot.ts",
        find: "        issues: savedScheduleIssues(machines, record).map((issue) => issueOf(actor, issue)),",
        replace: "        issues: [],",
      },
    ],
  },
  {
    name: "unrepeatable-turn-refused",
    rule: "Schedules R11",
    tests: ["tests/turn/unrepeatable-arm.test.ts"],
    says: "a context reaction or an actor's send whose own schedule start is refused refuses its whole turn",
    edits: [
      {
        file: "src/core/trigger.ts",
        find: "      unrepeatable: !resendable,",
        replace: "      unrepeatable: resendable && !resendable,",
      },
    ],
  },
];
