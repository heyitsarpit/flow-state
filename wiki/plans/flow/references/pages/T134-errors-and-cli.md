---
page T134-errors-and-cli
description Errors are data with derived words, flow check names the source line of each finding, and the package ships a flow bin; a forget always says why it did not delete.
---
# Errors and the CLI: what an app author notices (slice T134; 2026-11-25)

**Bottom line:** every Flow error is now data, a code with a path and typed details, and its words are derived
from that data by one message table. `flow check` points at the export and line of each finding and lets a config
silence a warning per id. The package ships a `flow` bin. A forget that deletes nothing says exactly why.

## What you notice

```ts
// existing: FlowError, Diagnostic, StorageFailure, flow check   user-defined: SearchApp, "Search/ResultList"
// NEW: render, renderAll, Format "text" | "terse" | "json", Construction (Built | Refused | Blocked),
//      silence in flow.config.ts, forget reasons overdue | unbooted | unloaded | unsaved | late | stopped
const error: FlowError = /* any Flow failure */;
error.diagnostics[0];                 // { code: "StorageFailure", path: ["dispose", "forget"], details: { reason: "late" } }
renderAll(error, "text");             // "dispose did not forget the scope's records: forget was asked after the close…"
renderAll(error, "json");             // the same data for an agent; only the renderer escapes

// flow.config.ts: an error is never silenced; a warning is, per reason and per id
export default { apps: [SearchApp], silence: { SharedTransaction: ["Search/ResultList"] } };
```

`flow check --project-root tests/cli/projects/errors` prints one line per finding, such as `Errors/Pump` with
both `KeysMissing` and `RestartOnMissing` at one path, each located at its export, then `6 errors`, and exits 1.

- **Words come from data.** A diagnostic stores its code, path and details; summary and help are computed, so they
  never drift from what happened. Each message says only what its details prove (three review rounds checked this).
- **`flow check`:** prints every finding at its export and line, keeps two findings at one path apart, and exits
  non-zero on errors.
- **Construction as a value:** a machine is `Built`, `Refused` (its body's findings, and what it threw) or
  `Blocked` (its definition's findings, so the body never ran).
- **Saved data, format 7:** older records that said `StorageRefused` restore as `StorageFailure`; your own failure
  tags and inputs are never rewritten.
- **Forget:** "failed" always means the store was called and failed. Otherwise the reason names the cause and the
  help names the fix; with persistence off a forget succeeds with nothing to delete.
- **Package:** `flow` is a bin; `nub run verify` checks a packed consumer.

## Calls made for you (tagged on @task.V3.T100, @task.V3.T22 and @task.V3.T23, reversible)

- One function decides every forget (`close.ts#forgetOutcome`), after a fourth finding there (the convergence rule).
- `unloaded` and `stopped` were added where `unbooted` and `late` would have been false.
- A cleanup callback that throws is judged a failed cleanup, not dropped.
- `verify` runs step by step; the `nub.lock` v3 entry stays open on T23 (re-resolving rewrote 2,000 lines).

## Your decisions this slice

The six Errors and CLI answers; `overdue` for a forget whose store was never called ("whatever makes ais more
productive"); the check-rules and CLI commands audits, built in @task.V3.T154.

## Review the diff

- The whole slice: `hunk diff 467da6b10^ 5aefed599 -- packages/flow-state-v3 wiki/specs`
- Requirements and their fix round: `hunk diff 467da6b10^ 2839b08fc -- packages/flow-state-v3`
- Build: `hunk diff 2839b08fc ec9306b3a -- packages/flow-state-v3`
- Fix rounds: `hunk diff ec9306b3a 5aefed599 -- packages/flow-state-v3 wiki/specs`
