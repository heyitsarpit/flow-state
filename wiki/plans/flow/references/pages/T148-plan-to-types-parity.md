---
page T148-plan-to-types-parity
description Plan-to-types parity slice (T149-T152): unknown endings by reason + Flow.ignore + full MapperContext, complete typed WriteRow/ReadRow + O.x.get, named/typed schedule metadata + nested placements, check(s, event) + closed public types + ErasedIn Census.
---
# Plan-to-types parity: what an app author notices (slice T148; 2026-11-27)

**Bottom line:** Every Plan-promised typed surface audited on 2026-11-24 now holds in both runtime and two-sided
`vitest --typecheck` pins (`243/243`, plus a permanent public `ErasedIn` Census). `nub run check` is back to **0
errors and 0 warnings** (`1211` files) and `docs:build` / `api-reference --check` are synced.

## What you notice

```ts
// NEW: unknown record form + Flow.ignore + full MapperContext { input, attempt, progress, key }
// NEW: O.x.get(operations, k) on read rows + check(s, event) + named literal ScheduleMetadata
// existing: definition, machine, check   user-defined: Deposit, E, O
unknown: {
  StillUnknown: E.StillPending.from((u, { attempt }) => ({ id: attempt.id, reason: u._tag })),
  StorageFailure: Flow.ignore,
  otherwise: E.ManualReview.from((u) => ({ reason: u._tag })),
}
```

- **Unknown endings & mappers (@task.V3.T149):** `unknown:` accepts either a single event or a record over
  `Flow.Unknown`'s 8 tags with a required `otherwise` (type error + construction error if missing); `Flow.ignore`
  suppresses turns on `unknown:`, `failure:`, and `notSent:`; mappers receive `(value, { input, attempt, progress,
  key })`; `"Restored"` is in `NotSentWhy`; `Outcome.unknown` preserves its payload and optional FORMAT-7 `origin`
  across reloads without colliding with system tags.
- **Complete rows & lookups (@task.V3.T150):** `WriteRow`/`ReadRow<Data, Error, Key>` carry `attempt`, `progress`,
  and `serialize` `outstanding`; keyed rows are typed keyed lists; `O.x.get(operations, k?)` reads both write and read
  rows; `lane.head` transitions have one owner.
- **Schedules & nested placements (@task.V3.T151):** `ScheduleMetadata.name` is literal and `Schedule` output is
  typed; nested schedule placements are allowed (`rechecked` visits `incarnation.instances`) with `.each` sibling
  schedule lane isolation.
- **`check(s, event)` & closed public types (@task.V3.T152):** `check(s, event)` evaluates guards/handlers against
  immutable snapshot backing (including resting, quarantined, and stopped snapshots) and returns `InvalidEvent` for
  foreign/internal events; dropped refetches leave a record; `Fragment<X>` shares `Definition` face keys via `Parts`;
  `GuardArg`/`WriteHandle` preserve `Cx`; `Evidence`, `StepData`, `RuntimeCut.lanes[].keyedBy`, and `Storied` are
  closed; `tests/types/census.test-d.ts` guards every public export against `object`/`Values` erasure.

## Calls made for you (reversible, logged in `V3.log`)

- **R1 (`T151`):** Literal `ScheduleMetadata.name` & typed `Schedule` output (@spec.Types Q10/Q11 updated in
  `specs.log`).
- **R2 (`T152`):** `Fragment<X>` shares `Definition`'s key list (`Empty` props, matching `@plan.Machines:99`).
- **R3 (`T150`):** `O.x.get` keeps returning `Option<Row>` (for both write and read rows) to preserve all call sites
  (Plan prose @plan.Operations.O6 noted for your read).
- **R4 (`T152`):** Placements keep `(life, operation)` key and `Placement.Unkeyed` `Defect`, allowing empty `set()` per
  @spec.Operations.
- **R5 (`T149`):** `StorageFailure` wins over `@plan.Operations:454` prose `StorageRefused` (Q8/D46).
- **B4 (`T149`):** Added backwards-compatible optional `origin` on `UnknownEnding` while keeping **FORMAT 7**.

## Velocity (handoff tracking — see `velocity.csv`)

- Requirements: 53m draft + 33m reviews (6 rounds) + 53m fixes (5 rounds) = 2h 19m.
- Build: 2h 01m (`536a30003`) + 69m fixes (54m + 15m).
- SHA-verified targeted close reviews: **15m** → **18m** → **6m** PASS (39m total across 3 rounds).

## Review the diff

- The whole slice: `hunk diff eb31079c 274355b27 -- packages/flow-state-v3 apps/docs tools wiki/specs`
- Initial build: `hunk diff eb31079c 536a30003 -- packages/flow-state-v3 apps/docs wiki/specs`
- Fix round 1: `hunk diff 24f18112 b8ad9fd48 -- packages/flow-state-v3 tools wiki/specs`
- Fix round 2: `hunk diff 9994331a 274355b27 -- packages/flow-state-v3 wiki/specs`
