---
page T178-publication-clock
description Publication ordering check (T178): Host R1 holds; the 150-avatar test flaked under wall-clock freeGrace expiry and now runs on tabClock.
---
# Publication ordering under load: what changed (slice T178; 2026-12-01)

**Bottom line:** `publish` and `sliceEnd` already upheld `@spec.Host.R1` (no listener sees stale snapshots). The
150-avatar flake in `tests/host/publication.test.ts` came from wall-clock `freeGrace` (100 ms) expiring unheld
persisted avatars during CPU load; the test now runs on `tabClock` at `t = 0`.

## What changed

- **Root cause:** `ensureActor` holds no `Use` (`@spec.Actors.R7`) and arms a 100 ms `freeGrace` timer
  (`@spec.Actors.R8`). Under full-suite CPU load, unheld avatars expired via `Grace` during setup or fan-out,
  leaving resting memo records and producing `[k+1, k+1]` or `[107, 0]` mismatches on `before`/`after` checks.
- **Test fix:** `packages/flow-state-v3/tests/host/publication.test.ts` now uses `tabClock` pinned at `0` across
  settles. All 6 publication faults in `host-faults.ts` still fail the test (6/6 caught), and `nub run test` passed
  5 consecutive runs (28,780 passed, 0 failed).
- **Spec note:** `[decided: agent builder 2026-12-01]` recorded beside `@spec.Host.R1` in `wiki/specs/v3/Host.spec`
  and logged in `wiki/specs/specs.log`.

## Review the diff

- The whole slice: `hunk diff 47969ea87 78d52421f -- packages/flow-state-v3 wiki`
