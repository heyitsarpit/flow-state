---
page T166-lean-suite
description The default test run drops from 148 s to 53 s by moving sweeps, seed batches and fuzzing behind named stress scripts, with fast lifecycle Stories standing in.
---
# A lean default suite: what changes for you (slice T166; 2026-11-26)

**Bottom line:** `nub run test` now takes about 53 s instead of 148 s at 8 workers (265 s of CPU instead of 1,028 s),
with the same rules covered. The heavy families run on demand by name.

## What you notice

```sh
nub run test          # the lean default: Stories, run rules, types, sampled sweeps, lifecycle Stories
nub run test:stress   # everything behind FLOW_STRESS, as before
nub run test:sweeps   # reload sweeps at every position
nub run test:pairs    # pair and sequence sweeps
nub run test:seeds    # generated seed batches, profiles, Stories under other worlds
nub run test:fuzz     # corrupt-save restore fuzzing
```

- The default keeps a sample of each family: 2 reload positions per Story, one Story per fixture under another world,
  seed 1, draft's corruption, transfers' depth-2 row.
- New lifecycle Stories (`tests/rules/lifecycle.test.ts`, about 1.5 s) cross the pairs the deep sweep found bugs in:
  a refused forget (13 fixtures), a dispose in flight (12), a copy around a reload (chat, draft, kanban). Planted as
  local reverts, they caught the forgotten-kept-mark and refused-disposal bugs, and two of T165's three copy bugs.
- Of 26 Spec rules the moved files cite, 24 stay covered by default tests; WriteAhead R15 and WriteLanes I5 are
  stress-only (cells of the pair sweep's unreachable table).

## Still open

@task.V3.T167 also adds the 7 load Stories and draft's corruption to the stress families.

## Review the diff

- The whole slice: `hunk diff 794e691bd^ 9750f0a45 -- packages/flow-state-v3 tools package.json`
