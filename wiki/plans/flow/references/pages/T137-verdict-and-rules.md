---
page T137-verdict-and-rules
description Run verdict and `.rules(build)` (T137 = T114 + T106): invariants, turns, terminals, static reachability/terminal checks, Story verdict & rule coverage, `flow explain`, and 2 lint rules.
---
# Run verdict and `.rules(build)`: what an app author notices (slice T137 = T114 + T106; 2026-11-27)

**Bottom line:** Machines, traits, and subroutines can now declare `.rules(build)` with `invariant`, `turn`, and
`terminal` checks, judged automatically across every Story run with O(changed) ancestor dirtying, rule coverage,
static `TerminalLeft` / `RuleSubjectUnreachable` checks, `flow explain`, and two lint rules (`no-bare-export`,
`rules-argument`), delivering @plan.Testing.O6, @plan.Testing.O8, @plan.CommandLine.O3, and @plan.Rules.O1–O8.

## What you notice

- **Run verdict (@task.V3.T114):** `Story.run()` produces a structured `Verdict` (`passed`, `broken`, `neverBroke`,
  `unfinished`, `inconclusive`, `coverage`) with `Story.expect({ failsWith })` negative assertions and
  `Story.rules({ off, only })` scoping. `flow story run` and `flow trace` surface verdict failures cleanly.
- **`.rules(build)` (@task.V3.T106):** `Machine.rules(build)`, `Trait.rules(build)`, `Subroutine.rules(build)`, and
  standalone `rules(Machine, build)` capture unread via `lift()` (throwing getters -> `Defect` `ReadThrew`), run
  invariants and turn rules in `judge.ts` with ancestor dirtying, and report `ruleCoverage` (`hit`, `off`, `unseen`,
  `unplacedSlot`, `RulesDiffer`, `RulesBypassed`).
- **Static checks & CLI:** `src/core/reachability.ts` and `src/core/rules-check.ts` verify `TerminalLeft` (including
  nested subroutine exits, terminal schedules, `Write.unknown`, `slot.exits`/`slot.callbacks`, and `Abandon.Notify`
  on abandonable slots) and `RuleSubjectUnreachable`. `flow explain <Machine>` prints declared rules.
- **Lint & types:** `no-bare-export` and `rules-argument` pass `lint:rules` (`14/14`); `tests/types/` `372/372`
  pass (`rules.test-d.ts`, `verdict.test-d.ts`, `census.test-d.ts`).

## Velocity (handoff tracking — see `velocity.csv`)

- Full cycle with SHA-targeted close reviews: **101m requirements** (`39m` draft, `32m` 4 reviews, `30m` 3 fixes) +
  **306m build** + **28m across 3 close reviews** (`8m` / `10m` / `10m`) + **53m across 2 fix rounds**
  (`36m` / `17m`) = **488m total**.

## Review the diff

- The whole slice (reqs + build + fixes): `hunk diff a01ebcf5 dcadbfcbb -- packages/flow-state-v3 tools`
- Requirements (red tests + pins): `hunk diff a01ebcf5 92865a0be -- packages/flow-state-v3`
- Initial build: `hunk diff 92865a0be c384ef771 -- packages/flow-state-v3 tools`
- Fix round 1 (B1–B6): `hunk diff c384ef771 c09a9ca96 -- packages/flow-state-v3 tools`
- Fix round 2 (B7–B8): `hunk diff c09a9ca96 dcadbfcbb -- packages/flow-state-v3 tools`
