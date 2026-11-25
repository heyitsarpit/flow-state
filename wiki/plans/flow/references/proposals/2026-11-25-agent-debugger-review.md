---
proposal agent-debugger-review
status merged user 2026-11-25 [@proposal.agent-debugger-r2]
    proposed 2026-11-25
description Four Sonnet reviews of @proposal.agent-debugger merged: real size, the Input codec, agent UX gaps, a fairer evaluation, a smaller v1.
---
# Review of the agent debugger proposal (proposed)

**Bottom line:** the direction holds; the proposal underestimates the build and overbuilds v1. Four Sonnet reviewers
read @proposal.agent-debugger at commit 70be2b8bb (angles: agent productivity, feasibility against the code, scope and
simplicity, prior art). The orchestrator spot-checked the code claims marked verified. The user's decided items in the
proposal stand; where a reviewer contradicted one (Q5), the decision wins and the reconciliation is noted.

## Feasibility against the code

1. **An Input codec is needed** (verified). `core/codec.ts` refuses non-plain values (`notPlain`, `sparse`, `cycle`);
   `core/input.ts` carries `ReadonlyMap` (`Stored.Loaded.records`), `Option` (`Ensure.use`, `Ensure.wiring`), `Marks`
   maps and `unknown` values and errors in `CallResult` (lines 9-16). Timeouts and thrown errors, which produce Unsure
   endings, have no contract Schema: record their `reason` plus a digest and substitute the recorded result shape on
   replay. Size: 300-500 lines, missing from the estimate.
2. **The per-turn digest is not a state check.** It hashes evidence and command tags only; an impure action that writes
   memory without changing evidence is caught late and blamed on the wrong turn. Hash the touched actors' canonical
   records too, use 64 bits, and compute it before the driver appends `SlowWork` (timing-dependent). `step` returns
   `{ world, commands, evidence, touched }`: say commands, not effects.
3. **Replay needs its own loop**, not "the Story runner minus fakes": rebuild `emptyWorld`, the `StepSchedule`
   (`Env.step`) and the `admit` freezer, and call `step` directly; reproduce mail-dependent host decisions (the Serve
   loop in capture, waits). The edge's `step` is re-entrant (capture, answer), so the journal keeps the nesting.
   `Stepped` carries no row id (verified, `edge-table.ts:86`): edge row ids need a table change.
4. **Random access is not free** (verified: a spent world is a defect unless `retain`ed, `tx.ts:160-175`). `at` and
   `diff` replay from the start per call, or retain worlds; say which.
5. **Size:** 3,500-4,500 lines, about three slices, not 2,000 and two. A spike that records raw inputs in memory with
   no encoder is still a few lines.
6. Run rules take a whole `StoryRun` and return text with no step; watchpoints need step-citing breaches. A plain
   runtime has no trace stamper, so the sink needs its own counter.

## Scope and simplicity

7. **One format:** the journal duplicates the trace, which already stamps `seq` and records Owner tasks and edge steps.
   Make the journal the trace's events plus the missing inputs (clock, seed, encoded inputs). Store facts, derive
   views: edge decisions are recomputed on replay, not stored.
8. **A smaller v1** answering the three builder questions (who owns this, why is this value what it is, where did the
   run first go wrong): `record`, `at`, `why`; `diff` and `follow` as flags; `until` and its predicate grammar later.
9. **Drift guard:** one golden journal replayed in the normal suite, so a runtime change that breaks the format fails.
10. Deferrals (`--script`, `fork`, `compare`, `shrink`, cost profile) as one line each, not promises.
11. Plan conflicts confirmed: @plan.CommandLine O1 has "no diff, trace diff or search command"; O3's exit 2.

## Agent productivity

12. **The evaluation favours the tool:** every planted fault carries the run rule the debugger reports, so the debugger
    arm is handed the scoring answer; `tests/faults.ts`, the answer key, is in the repo; the faults sit in small files
    where grep works; one run per arm is noise. Hide rules from both arms, use the hardest faults, keep the answer key
    out of reach, run several times, score false root causes, and read transcripts besides counting tokens.
13. **No first call without a breach:** `record` should list the failed expectation, the last Story step and a few
    ranked suspect turns (first digest, Owner or edge-row change).
14. **Discovery:** `steps` (an index of turns), `at @N --changed`, `find` for fuzzy references, `last` as a run id,
    `changed(ref)` and `or` if predicates stay; fewer reference kinds (step, actor, Attempt, lane, entry), shell-safe.
15. **`why` names the code function** that minted or wrote a value; otherwise the agent still greps after it.
16. A zero-result answer says what was searched and how to widen it; truncation says "N more".
17. The journal path appears on every failing test and in `flow story run` output, and in AGENTS.md.

## Prior art

18. **Temporal's replayer** is the closest model (unverified wording, docs checked by the reviewer): the journal is an
    event history; CI replays a corpus of saved histories and fails on divergence. `check <dir>` over saved journals is
    the regression suite and drift guard in one.
19. **Exit codes:** `git bisect run` reads 1-127 as bad except 125 (skip); a debugger crash exiting 1 marks a good
    commit bad. Use 1 for findings, 125 for cannot replay, 128 or higher for the debugger's own faults.
20. **Redux DevTools' skip-action** (from the reviewer's memory, unverified): replay with one input removed, the
    primitive behind `fork` and `shrink`.
21. **MCP:** reject it on citability and re-runnability, not schema cost, which deferred tool loading removes.
22. DAP's `stepBack` and `reverseContinue` (verified by the reviewer) make a later turn-level editor adapter cheap.
23. `node:sqlite` needs no flag from Node 22.13; its stability depends on the package's Node floor.

## Disagreements and the orchestrator's calls (proposed)

- `check`: cut from v1 (scope) versus Temporal-style corpus replay (prior art). Proposed: `check` in v2 in corpus form;
  the golden journal in v1.
- The spike: Story runs only (scope) conflicts with the user's Q5. Proposed: the spike records raw inputs in memory
  through the runtime hook, no encoder, no files, which is a few lines and keeps Q5.
- Proposed v1: `record` (failed expectation and suspect turns), `at` (`--changed`, `--diff`, `--follow`), `why`
  (naming the code function), `steps`, `find`; later `until`, `check`, skip and fork, `shrink`. Spike: 3-4 hard faults,
  rules hidden, answer key out of reach, transcripts read.
