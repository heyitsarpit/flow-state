---
page T31-cli-outputs
description CLI outputs designed for people (T31): accepted 00-13 mockups across trace, --view story, --at, check, explain, graph/Mermaid, story list/run, all 7 output-review bugs fixed, pele Mermaid render gate, and SIGINT/SIGTERM exit codes.
---
# CLI outputs designed for people: what an app author gets (slice T31; 2026-12-01)

**Bottom line:** Every `flow` CLI command now prints the accepted `00`–`13` human-readable outputs (Q1–Q9 A and §7–§8
feature-matrix refinements), fixes all 7 output-review bugs, verifies every generated Mermaid diagram with `pele`,
and keeps `--format json`, `traceView`, and all post-T170 flags intact.

## What you get

- **Trace & Story views (`07`–`10`):** default `flow trace` drops internal noise (evidence numbers, rule paths, minted
  ids, raw JSON keys; time only when it moves) while keeping `--step`, `--actor`, `--issues`, `--all`, `--full`,
  `--view story` (including ANSI TTY & multi-tab reload prose), and `--at <checkpoint>` (`UnknownCheckpoint`).
  Non-timeout `Ended(unknown)` prints `restored`/`disposed`/`abandoned` instead of `timed out`.
- **Check, Explain, Graph & Story list (`01`–`06`, `11`–`13`):** 1–2 rule source lines when located, `in <STATE>`,
  `×  Actor in STATE · Event denied: Code`, keyed `.each` diffs, keyed/paused schedule rows, `hydrated` merge diffs,
  plain `NotAdopted`/`SecondTabNoPersistence`/`RecordKept` rows, `explain` context fields + plain `AmbiguousMachine`,
  `graph --app` lifecycle/`lazy`/`stream` rows + compound subroutines, and machine-grouped `story list --coverage`.
- **7 output-review bugs fixed & tested:** `#xxxx` terminal digests + `Flow.private` learning with `BOUND_RANK`
  precedence, `NoDigestKey` once in `check` with consistent warning counts, `trace --issues` broken-rule row + source
  snippet, unified `isCountedIssue` parity across `trace`/`story run`/JSON, `NotLoaded` cause, readable `--actor`
  matching + `--actor --issues` filtering, and Mermaid `unless ... denies` guard polarity.
- **Automated Mermaid & signal checks:** `pele` (dev dependency only, never shipped) renders every fixture Mermaid
  diagram in `tests/cli/mermaid-pele.test.ts`; `signals.test.ts` pins exit 130 (SIGINT) and 143 (SIGTERM).

## Review the diff

- The whole slice: `hunk diff c6f97d9c4 f0c90f91c -- packages/flow-state-v3 package.json nub.lock`
