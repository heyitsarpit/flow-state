---
page T111-react-and-browsers
description Minimal flow-state/react binding (FlowProvider, useActorByRef, useActor, useView) and all 16 fixtures running in real Chrome and Safari over IndexedDB, with R23 pagehide reporting and 0 unhandled test errors.
---
# React binding and real browsers: what an app author notices (slice T111; 2026-11-26)

**Bottom line:** `flow-state/react` now ships with `"use client"` and four runtime exports (`FlowProvider`,
`useActorByRef`, `useActor`, `useView`). All 16 fixtures and three interactive React views (`checkout-view`,
`order-view`, `workspace-view`) run in real Chrome 146 and Safari 26.6 over real IndexedDB, `tests/surface` exits with
zero unhandled errors, and `pagehide` cleanup failures report best-effort without stalling disposal or bfcache.

## What you notice

```tsx
// NEW: FlowProvider, useActorByRef, useActor, useView (flow-state/react)
// existing: send   user-defined: orderSetup, basket, StepperMachine, lineCountOf
import { FlowProvider, useActor, useActorByRef, useView } from "flow-state/react"

function OrderBar() {
  const form = useActorByRef(basket, {})
  const stepper = useActor(StepperMachine)
  const count = useView(form, (s) => lineCountOf(s.memory.lines))
  return <button onClick={() => stepper.send({ _tag: "Press", by: 1 })}>{count}</button>
}
// <FlowProvider setup={orderSetup}><OrderBar /></FlowProvider>
```

- **Pure render, stable snapshots:** construct/render starts no work and registers no DOM listeners; `getSnapshot` keeps
  identity until a turn publishes so `useSyncExternalStore` renders once per turn.
- **Core `ProviderGrace` & local adoption:** `ProviderAcquire`/`ProviderRelease` drive `Alarm.ProviderGrace` across all
  seven `Life` states; unbound local `(machine, input)` lanes adopt oldest-first on remount/reveal.
- **Host & browser fixes:** `Internals.onReport` intercepts `host.report` in tests (zero `globalThis.reportError`
  noise); `devPlatform()` enables `workClock` so `SlowWork` fires outside tests; `HeadRefused` tickets-only batches no
  longer send empty wakes; `pagehide` cleanup failures report once via `host.report` and `StoryRun.reports`.
- **Hide-handler timings (200 dirty actors):** Chrome 146 `13.50 us/actor` (`2.70 ms`, strict IDB `6.10 ms`); Safari
  26.6 `15.00 us/actor` (`3.00 ms`, strict IDB `7.00 ms` at `92aca4f70`); Node `encodeCanonical` `3.22 us/actor`.

## Calls made for you (reversible)

- Confirmed `./react` subpath and 4-export minimal surface `{ FlowProvider, useActorByRef, useActor, useView }` per
  @plan.React, @plan.Package and the T111/T30 split (`useOnEmit`, `useActor({ props })`, `useNow`, `Hydrate`, and
  ErrorBoundary O5 stay in @task.V3.T30).
- Added `StoryRun.reports` as a small test-API field (keeping post-dispose `late` cleanups on `scriptFault`).

## Morning check

- Safari 26.6 passed `52/52` at `92aca4f70` and every non-display-bound check at `cf69f9140`; the final `b40f05ad0`
  attended Safari `52/52` run was skipped because the Mac display slept overnight (`shownAtStart` needs an unlocked
  screen). Chrome 146 passed `52/52` with `0` `act` warnings at `b40f05ad0`.

## Velocity (handoff tracking)

- Requirements + 4 reviews: 2h 20m (`12:09Z`–`14:29Z`). Build: 1h 58m (`14:30Z`–`16:28Z`).
- Close review 1 (full suite): 11m → Fix 1: 34m.
- SHA-verified targeted re-reviews: **6m** → Converged fix 2 (53m) → **5m** → Fix 3 (11m) → **3m** PASS.

## Review the diff

- The whole slice: `hunk diff c17ab3ecf b40f05ad0 -- packages/flow-state-v3 tools scripts vite.config.ts wiki/specs`
- Initial build: `hunk diff c17ab3ecf 6f1e703b7 -- packages/flow-state-v3 tools scripts vite.config.ts`
- Fix round 1: `hunk diff 8e004845 92aca4f70 -- packages/flow-state-v3 tools wiki/specs`
- Converged fix round 2: `hunk diff 3c8653b3 cf69f9140 -- packages/flow-state-v3 wiki/specs`
- Fix round 3: `hunk diff c79b9841 b40f05ad0 -- packages/flow-state-v3`
