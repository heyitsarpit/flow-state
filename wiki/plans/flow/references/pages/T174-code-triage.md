---
page T174-code-triage
description Check and code triage (T174): SharedFills and UnresolvedHold as errors, UnusedOperation and UnusedEmit warnings, InvalidKey names its path, CATALOG kept equal to the Plan's code list.
---
# Check and code triage: what an app author notices (slice T174; 2026-11-29)

**Bottom line:** `flow check` now refuses two silent bugs and warns on two dead declarations, and every code word the
Plans name has exactly one home, enforced by a test.

## What you notice

- **Errors:** `SharedFills` (two streams filling one field); `UnresolvedHold` (a write whose unknown ending neither
  retries nor cancels, so its lane holds forever). Eleven fixture writes had this bug and now cancel.
- **Warnings:** `UnusedOperation`, `UnusedEmit`.
- **`InvalidKey`** names the read and the key field.
- **`CATALOG`** equals the Plan's code list both ways; each other Plan word is a reason, evidence, a Story error, an
  unbuilt feature or on the user's list.

## Waiting on the user

- Prune or amend: `Interruption` (a class, not a code), `HostTimeWait` and `PropertyDefect` (built as `PromisePending`
  and `RuleThrew`), `FeedUnhandled` (covered by `MissingField`), `DuplicateListen`.
- Defer: `FillsNotPerKey`, `UnboundedBridge`, `PredictionNotRetained`, `InputFieldForm`, `ScheduleLeadsToWrite`,
  `check --watch`, `defineConfig({ tsconfig })`.

## Review the diff

- The whole slice: `hunk diff 74a631848 713f6ff4b -- packages/flow-state-v3 wiki`
