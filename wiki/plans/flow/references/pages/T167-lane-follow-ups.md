---
page T167-lane-follow-ups
description A saved subject is decoded once and an unreadable one is reported, never moved to the root; lane code tidied; load Stories get a deep reload sweep on demand.
---
# Lane follow-ups: what changes for you (slice T167; 2026-11-26)

**Bottom line:** a saved record whose subject can't be read is now reported (`Unread`, or `Retired` when its slot is
gone) instead of being written back under the root, where it could reach the wrong copy. Writing the failing Story
found that real bug; it is fixed.

- Lane flags are tagged unions; one phase table; a dead branch removed; the Spec no longer names a releasing lane.
- Two guard Stories: cancel then dispose a call that cannot be interrupted, and roll back a release batch.
- `nub run test:sweeps` now sweeps the 7 load Stories at 24 positions; `test:fuzz` includes draft's corruption.
- Small leftovers went to @task.V3.T164.

## Review the diff

- `hunk diff 5488a1c92 d132c2ba2 -- packages/flow-state-v3 wiki/specs`
