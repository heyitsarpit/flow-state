---
page T115-server-data
description Server data (T115): dehydrate on the server, hydrate on the client through one merge table, sensitive data kept off the client, lazy entries staged until their first holding call.
---
# Server data: what an app author gets (slice T115; 2026-11-29)

**Bottom line:** a server render can now capture an app's confirmed data with `dehydrate`, and the client takes it
over through one merge table that never loses fresher client work or leaks a sensitive value.

## What you get

- **Capture:** `await dehydrate(setup, (runtime) => runtime.ready, { within: "2 seconds" })` returns
  `Hydration<typeof app>`, imported from `flow-state/server`. A setup with persistence is a type error. One request's
  layout and page share a token through React's request cache, with no wiring; without React, capture once per
  request.
- **Merge:** one table (`core/hydrate-merge.ts`) decides each row: actors, resources, stream rows and lazy entries.
  Ages travel, not clock times, so a server clock running ahead can't win. A pending write is never replaced, and a
  replayed payload changes nothing.
- **Sensitive data:** `sensitive: true` and `Schema.Redacted` values stay off the payload, and the client refuses
  any that arrive anyway (`HydrationMalformed`).
- **Lazy entries:** transferred pieces stay staged until the first call holding their ref adopts them; a load only
  warms the code.
- **Server writes:** a persisted machine's commit during a server render ends `NotSent { NoPersistence }`, so app
  code decides whether to commit again after hydrate.
- **Stories:** `story.dehydrate` and `story.hydrate(payload | label)`. A hydrated actor is held until the Story's
  first `ensure`, so its server state survives.
- **Codes:** `DehydratePersistentSetup`, `DehydrateUnsettled`, `ConcurrentCapture`, `DehydrateCommitInFlight`,
  `HydrateOutsideProvider`, `HydrationCrossRequest`, `HydrationScopeMismatch`, `HydrationIncompatible`,
  `HydrationMalformed`, `HydrationRejected`.

## Moved elsewhere

- Entity rows: T171. `<Hydrate>`'s own hold and two missing reds: T116.
- A write-lane bug the review found (a reload restores a second tab's write outside a start): T27, with a repro.

## Review the diff

- The whole slice: `hunk diff 474be51fd 624f83561 -- packages/flow-state-v3 wiki`
