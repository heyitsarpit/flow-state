---
page T173-runtime-guards
description Runtime and boot guards (T173): NonDurableContextProvider blocks captures, HoldWithoutRecord, OldVersionActor, RestoreMissingInput, TurnStorm, AsksForever, EndedWithWork.
---
# Runtime and boot guards: what an app author notices (slice T173; 2026-11-29)

**Bottom line:** Flow now refuses to save state it could not restore, and says so at boot: a saved actor that reads a
`persist: false` provider blocks every capture in the scope until it goes away, other actors' commits decline unsent
and are written once it does, and boot reports holds, old versions and dropped copies instead of losing them quietly.

## What you notice

- **`NonDurableContextProvider`:** no capture writes while a saved actor reads an unsaved provider (removals still
  write); reported once per set of failing paths.
- **Boot:** `HoldWithoutRecord` for a reset identity with a held write; `OldVersionActor` for a saved name that no
  longer decodes; `RestoreMissingInput` drops a copy missing an input field, and the restarted copy hears its lanes.
- **Runtime:** `TurnStorm` evidence past `RuntimeDefaults.turnStorm` (10 until a bench measures it); the `AsksForever`
  check (once per handler); the `EndedWithWork` warning (once per machine and kind of work).
- **Fixtures:** shop's checkout ignores a second payment once paid (it charged twice); session's presence is saved.

## Calls made

- Orchestrator: the whole-capture refusal as the Plan says; `RuntimeDefaults.turnStorm` as a tunable default.
- Requirements lead: `ReservedReason` retired under the user's W1 ruling.
- Builder: removals are written while saving is blocked (Host I40).

## Waiting on the user

- Plan edits: old versions read as "no longer decodes" (Persistence O5, Runtime O3), and `ReservedReason` dropped
  from CommandLine O5 and Diagnostics O2.

## Review the diff

- The whole slice: `hunk diff c2e2448ac b0754f1fd -- packages/flow-state-v3 wiki/specs`
- Requirements: `hunk diff c2e2448ac 666981e60`
- Build and owed fixes: `hunk diff 666981e60 b0754f1fd -- packages/flow-state-v3 wiki/specs`
