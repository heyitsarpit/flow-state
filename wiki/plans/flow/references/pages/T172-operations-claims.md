---
page T172-operations-claims
description Operations claims (T172): cancel by attempt with CancelMissed, Flow.NotSent and Flow.Unknown as values, seven key and placement checks, resource.get, UserClosure for a throwing select.
---
# Operations claims: what an app author notices (slice T172; 2026-11-28)

**Bottom line:** `cancel(k, { attempt })` now acts only on the Attempt it names; a stale handle records
`CancelMissed` and touches nothing, which fixes a real bug where a stale give-up cancelled the next push in the queue.
The Operations Plan's unbuilt claims are built: outcome values, key and placement checks, a passive `resource.get`.

## What you notice

- **Cancel by attempt:** a miss changes nothing (no Kept row or carried part let go); a displaced call keeps its
  optimistic layer while it runs; a handle saved before a reload releases the restored head.
- **`Flow.NotSent` and `Flow.Unknown`** are values (TaggedEnum and Schema); a `notSent:` mapper receives the tagged
  `Flow.NotSent` (`_tag`), not `{ why }`.
- **Checks:** `DuplicatePlacement`, `VerbMismatch`, `KeyRequired`, `KeyOmitsInput`, `InvalidKey` (a NaN key too),
  `InvalidUpdate` (a value the read's Schema refuses is not written), `SelectedNoKey`, `ReservedField` for `key` and
  `item` in `.each` traits; a declined `S.X` element reads `NotInState` with its state.
- **`resource.get(snapshot, input)`** reads without writing; a select that throws reports `UserClosure`.

## Calls made

- Orchestrator: the tagged `notSent:` (63 mappers moved); `push.Attempt` on the handle; `DuplicatePlacement` holds
  (player's monitor placed once); `UserClosure` for a throwing select; `handler`/`guard` deferred by the user to
  `revisit.md`.
- Builder: a NaN or infinite key declines `Unencodable`; a key-less success write or optimistic batch is `InvalidKey`.

## Left

- A displaced call's success writes, owed to @task.V3.T29's Story frames; the displaced settle path's raw channel to
  the entity store, owed to @task.V3.T171; `InvalidKey` naming its path, in @task.V3.T174.
- No test yet for an in-step stream-session handover between sibling placements; the I31 test checks part of the rule.

## Review the diff

- The whole slice: `hunk diff 10c069e78 391c78b04 -- packages/flow-state-v3 wiki/specs`
- Requirements: `hunk diff 10c069e78 b0acf6b02`
- Build: `hunk diff b0acf6b02 cf4b58eaf -- packages/flow-state-v3 wiki/specs`
