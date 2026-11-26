---
page T135-host-a
description Stories can open, freeze and close tabs as values; fakes fail like the real store, page and servers; the store is fenced, and a stuck write no longer grows memory.
---
# Host A: what an app author notices (slice T135; 2026-11-25)

**Bottom line:** a frozen tab that lost its lock can no longer overwrite a newer tab's saved data, a store write
that never answers no longer grows memory until the tab dies, and a write queued while a tab was hidden is saved
when the tab closes. In tests, Stories drive several tabs through typed `Tab` values, and the fakes fail the way the
real store, page and servers do, by default.

## What you notice

```ts
// NEW: Tab, openTab, inTab, closeTab, freeze, resume, Fake.locks.lose, Fake.locks.absent, Fake.http,
//      server words late, never, duplicate, refuse, close, { times } on hold and drop, idempotencyKey
// changed: hide, show, reload take an optional Tab   existing: Story.app, ensure, send, checkpoint, world
// user-defined: shopSetup, ShopFake, checkout, Pay
const second = Tab("second")

export const zombieWriter = Story.app(shopSetup, { id: "shop/zombie-writer", fixtures: [ShopFake] })
  .ensure(checkout)                                              // the default tab
  .hide()
  .freeze({ heard: false })
  .world(Fake.locks.lose())                                      // the lock is gone and the tab is not told
  .openTab(second, (t) => t.ensure(checkout).checkpoint("taken")) // the new tab owns; its load fences the old one
  .resume()
  .send(checkout, Pay.E.PayRequested({ paymentMethodId: "visa" })) // the frozen tab's write is refused `fenced`
  .inTab(second, (t) => t.checkpoint("second again"))
  .closeTab(second)
```

- **The store is fenced.** Each open claims an epoch; a write from an older claim is refused `fenced`, so a tab
  frozen by Safari that lost its lock cannot write over a newer tab. Where `navigator.locks` is absent, or the
  browser rejects the lock request, the last opener owns.
- **Forget is one atomic clear** of the scope's records; it no longer loads first.
- **A stuck write is bounded.** While a batch hangs, at most one batch waits behind it and each later save replaces
  it; a dying page still hands over its last save.
- **A hidden tab's death saves its waiting writes** (the `pagehide` row): nothing queued while hidden is lost.
- **A closed or fenced store** turns persistence off for that open; a commit queued before the close ends
  `NotSent { NoPersistence }` instead of being sent unacknowledged.
- **A second tab** reports `SecondTabNoPersistence` once at ready and saves nothing until it reloads (O7 as written).
- **Types:** `NotSentWhy` now includes `NoPersistence` and `Unencodable`.
- **Fakes fail like the real thing by default:** the store closes, refuses after close, holds and is fenced; the
  page hides, freezes and dies; servers answer late, never, twice or refuse. A fake-server control named like an
  endpoint raises `ControlNamedLikeEndpoint`.

## Calls made for you (tagged on @task.V3.T112 and @task.V3.T156, reversible)

- The IndexedDB fence adds and then deletes a marker key in each write, because `abort()` after `commit()` throws.
- Several batches may be out at once; "answers in issue order" (Host I8) replaced the one-batch-out run rule.
- The dead actor quarantine path was deleted (Operations wins over Changes.spec on one-off lookups); whether to
  restore your earlier "Q8 A" quarantine is still your call.
- `pagehide` may add the page's last save as one batch beyond the bound; refusals are drawn per batch.
- Two runtime bugs the stress runs found were fixed: a commit sent after the store closed, and an instance lane
  saved without its subject. A listener throwing during dispose no longer wedges it where `reportError` is absent.

## Your decisions this slice

The host foundations consult (Q1-Q10); Host A as one slice, and slices no longer split for size; the tab design
(`Tab` values, optional tab on page words, `openTab`, `inTab`, `closeTab`); three- and four-tab Stories; O7 kept,
with takeover and the multi-tab model deferred to P5's start (@proposal.tab-takeover); fake-server words; coalesced
batches and the refusal floor over answered batches.

## Review the diff

- The whole slice: `hunk diff 5c0680016^ b8aeccb9f -- packages/flow-state-v3 wiki/specs`
- Requirements and their fix rounds: `hunk diff 5c0680016^ 402b90e9a -- packages/flow-state-v3 wiki/specs`
- Build: `hunk diff 402b90e9a d5c6c7761 -- packages/flow-state-v3 wiki/specs`
- Fix round: `hunk diff d5c6c7761 b8aeccb9f -- packages/flow-state-v3 wiki/specs`
- T112 (fakes, store, tabs): `hunk diff 5c0680016^ b8aeccb9f -- packages/flow-state-v3/src/host/testing
  packages/flow-state-v3/src/host/store.ts packages/flow-state-v3/src/host/platform`
- T156 (publication, edge, driver): `hunk diff 5c0680016^ b8aeccb9f -- packages/flow-state-v3/src/host/publication.ts
  packages/flow-state-v3/src/host/edge.ts packages/flow-state-v3/src/host/edge-table.ts
  packages/flow-state-v3/src/host/driver.ts`
