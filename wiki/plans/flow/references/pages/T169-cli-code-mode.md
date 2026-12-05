---
page T169-cli-code-mode
description CLI prettification and code-mode outputs: unified --format json envelope, shared Flow.private/UNSAFE sanitizer, step-grouped compacted text defaults, and traceView(run) from flow-state/testing.
---
# CLI code-mode outputs and traceView: what an app author notices (slice T169; 2026-11-27)

**Bottom line:** `flow check`, `flow story list`, `flow story run`, and `flow trace` now share one flat `--format json`
envelope (`{ version: 1, command, status, data, diagnostics }`, zero ANSI or mixed logs), default to compact
step-grouped text, and sanitize `Flow.private` fields and `UNSAFE` control characters through one shared boundary.
`traceView(run, options?)` is exported from `flow-state/testing` with the exact same flat JS shape as
`flow trace --format json`.

## What you notice

```ts
// NEW: traceView(run, options?) from flow-state/testing; --format json on flow check/story/trace
// existing: Story   user-defined: PayStory
import { traceView } from "flow-state/testing"

const run = await PayStory.run()
const view = traceView(run) // { summary, steps, checkpoints, events } — flat plain JS, diff by default
```

- **Unified JSON envelope:** `--format text|json` (default `text`) across `check`, `story list`, `story run`, and
  `trace`; exit `2` failures emit the same JSON envelope on stderr with `status: "failed"`.
- **Step-grouped text default:** `flow trace` and `render(trace, "text")` group by step, hide routine
  `Task`/`Report`/`Write flush` noise unless `--all`, truncate large diffs, and support `--step`, `--actor`,
  `--issues`, `--all`, `--limit`, and `--full`. `render(trace, "raw")` and `render(trace, "json")` are also available.
- **Better `story run` & `check`:** `flow story run` prints real errors + last ~10 trace lines + a `next:` hint;
  `flow check` collapses clean apps to one summary line and supports `--app <id>` (also on `story list`).
- **Shared sanitizer:** Strips `Flow.private` memory (`{ includePrivate: true }` for internal tests), escapes `UNSAFE`
  control/bidi characters, and never leaks raw `Cause`, stacks, or internal closure paths.

## Velocity (handoff tracking — see `velocity.csv`)

- No-runtime-state slice (Q2 A): **65m build** + **9m SHA-targeted close review** = **74m total** (1-shot PASS).

## Review the diff

- The whole slice: `hunk diff 0403d675 c4461d337 -- packages/flow-state-v3 apps/docs`
