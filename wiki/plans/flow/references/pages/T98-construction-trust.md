---
page T98-construction-trust
description Construction trust and internal intake (T98 + T132): O(N) explicit-stack lift, single-read Schema intake, unread-capturing builders, inert-data surface walk, driver run() catch-all, and all Diagnostics R1 it.fails flipped green.
---
# Construction trust and intake: what an app author notices (slice T98 + T132; 2026-11-27)

**Bottom line:** Every public Flow entry point across root and `flow-state/testing` now refuses malformed input,
throwing getters, forged shapes, and unwrapped inert-data callables with a structured `FlowError` (never a raw JS
`TypeError`). All four parked `Diagnostics R1` `it.fails` tests are green and no longer inverted, delivering
@plan.Diagnostics.O1 and @plan.Runtime.O1.

## What you notice

- **Single-read `intake` & O(N) `lift` (`src/core/lift.ts`, `src/core/intake.ts`):** Every user object is lifted once
  with an explicit stack (no recursion overflow, sparse-array safe, handles circular refs and frozen collections);
  a throwing getter becomes a single `Defect` finding at its exact path.
- **Unread-capturing builders:** Every public builder (`definition`, `machine`, `trait`, `subroutine`, `app`,
  `contract`, `Flow.state`, `Story.*`, `Fake.*`, `defineConfig`, `.from(map)`) captures its arguments unread —
  calling any builder with an all-traps-throw `Proxy` returns a value without throwing.
- **Closed trust & surface walk:** Zero `~owner`, bare `~flow`, or `HandleId` probes remain in `src/`; Flow-made
  values are recognized only by `Symbol.for("flow-state/Made")` plus owner compare (delegated ruling retains
  `~flow-state/{Story,Subject,Config}` CLI discovery brands). Surface tests walk root, testing, inert data, `Map`,
  `Set`, `Data.taggedEnum`, and `subscribe.each`; `GuardOutcome.$match(null, {})`, `onEmit(null)`, `check()`,
  `actorRef()`, `ready()`, and `dispose()` all refuse cleanly with `FlowError`.
- **Lint & types:** `no-mark-probe` catches bracket reads (`lint:rules` `12/12`); `tests/types/` `244/244` pass
  (including PT7 pins in `doors.test-d.ts`).

## Velocity (handoff tracking — see `velocity.csv`)

- Checklist-only build + 4-`flash` close review (Q3 A & R48 Q1 A): **74m build** + **30m across 4 SHA-targeted close
  reviews** (`10m` / `9m` / `8m` / `3m`) + **115m across 3 fix rounds** (`55m` / `47m` / `13m`) = **219m total**.

## Review the diff

- The whole slice: `hunk diff 5342d1c4 161fb937 -- packages/flow-state-v3 tools`
- Initial build: `hunk diff 5342d1c4 6c74e7ab -- packages/flow-state-v3`
- Fix round 1: `hunk diff b5ed2ab2 65ea92835 -- packages/flow-state-v3 tools`
- Fix round 2: `hunk diff e7c7642f 0394ef143 -- packages/flow-state-v3`
- Fix round 3: `hunk diff a662f080 161fb937 -- packages/flow-state-v3`
