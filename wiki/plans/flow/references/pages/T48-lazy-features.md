---
page T48-lazy-features
description Lazy features (T48): `{ id, load }` entries in app(), adopted whole by an Adopt step, NotAdopted drops, flow check loads every entry, saved overrides kept by name until adoption.
---
# Lazy features: what an app author notices (slice T48; 2026-11-28)

**Bottom line:** a machine can be listed as `{ id, load: () => import("./pay.ts").then((m) => m.PayMachine) }` in
`app({ machines })`; its code loads on demand, its closure is checked in the calling stack and adopted whole or not at
all, and a send before adoption drops with `NotAdopted` instead of being lost silently.

## What you notice

- **Types:** a wrong id, a non-machine, a wrong context provider or a missing `runtimeSetup` service is a type error;
  the entry's type is `LazyEntry`, and `RuntimeCut.lazyEntries` shows each entry `Inactive` or `Adopted`.
- **Adoption** is a driver step beside `Boot`; reads never adopt; two objects of one id from a listener: the real one
  adopts, the copy is refused `EntryMismatch`.
- **Restore:** adopting a feature adds its saved records and never replaces another restored identity's; a restored
  consumer whose saved context names a lazy provider keeps running, reports `MissingContextProvider`, and binds the
  saved provider when it is adopted.
- **`flow check`** loads every lazy entry; `EntryLoadFailed` and `EntryMismatch` are catalog codes.

## Calls made

- Requirements lead: Lazy Q7, a fragment cannot be lazy, so adoption is a step, not a change kind.
- Orchestrator: `LazyEntry`; `RuntimeCut.lazyEntries` (not `entries`, which names read entries); claim moves to
  T115, T30 and T49 (and T30's and T49's hydration parts on to T116).
- Builder, tagged in @spec.Host R20 and Records: eager-held lazy machines bind at build; the call's own word runs
  right after `Adopt`; dormant records stay stored text until adoption; saved lazy providers are kept by name.

## Left

- Claim 31 (dormant entry records for a contract only a lazy machine declares): no fixture has such a read.
- No lazy samples in the generated mix and pair sweeps (advice).
- Entity-domain lazy adoption is @task.V3.T171's; hydration is @task.V3.T115's.

## Review the diff

- The whole slice: `hunk diff 09081bf97 a7ddf8b19 -- packages/flow-state-v3 wiki/specs`
- Requirements: `hunk diff 09081bf97 a048e6bfa`
- Build: `hunk diff a048e6bfa 25e549ea8 -- packages/flow-state-v3 wiki/specs`
- Fix round: `hunk diff e3afd5a3f f34d4ce57 -- packages/flow-state-v3 wiki/specs`
