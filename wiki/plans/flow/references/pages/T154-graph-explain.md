---
page T154-graph-explain
description CLI graph and explain (T154): flow graph as text, JSON and Mermaid and flow explain, both rendering inspect(app); exit 130/143; the suite's long-standing baseline reds cleared.
---
# CLI graph and explain: what an app author notices (slice T154; 2026-11-29)

**Bottom line:** `flow graph <machine>` prints a machine with its states as sections, `flow graph --app <id>` the wiring
between machines, `--format mermaid` a state diagram and flowchart, and `flow explain` a code's or definition's facts,
all in the approved T170 layout and all read from `inspect(app)`. The full suite's 50-odd baseline failures, which
were this Task's own reds since 2026-11-25, are gone.

## What you notice

- **Graph:** mockups 11 (machine), 12 (`--app`) and 13 (Mermaid); `--format json` prints the Model.
- **Explain:** mockup 05's layout; an operand two apps define differently needs `--app`, as @plan.CommandLine O1 says.
- **Signals:** an interrupted command cleans up, then exits 130 on SIGINT and 143 on SIGTERM.
- **Model:** `inspect(app)` gained guard subjects, raise copies, walk markers, schedule triggers, prop reactions and
  the initial state, so the CLI has one source.

## Calls made

- User: Mermaid kept; the T170 layout and every post-T170 feature kept.
- Orchestrator: T154 renders `inspect(app)` after T49; explain requires `--app` when ambiguous (mockup 05 updated).
- Builder: the catalog, construction-value and silent-drops reds built here (six fixtures stopped dropping sends).

## Left

- Render the Mermaid in an attended check (no parser installed); a test for the send-target rule.

## Review the diff

- The whole slice: `hunk diff d6ca07a98 761ccaea1 -- packages/flow-state-v3 wiki`
