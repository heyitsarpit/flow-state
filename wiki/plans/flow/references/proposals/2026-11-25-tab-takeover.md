---
proposal tab-takeover
status proposed 2026-11-25
description Asks how a Second tab takes over a scope's saved data when the owner tab closes, without a reload; nothing decided.
---
# Tab takeover on close (proposed)

**Bottom line:** when the owner tab closes, a Second tab should take over the scope's saved data without the user
reloading and without losing or inventing an ending. Today @plan.Persistence.O7 keeps it Second until a new Runtime
starts ("there is no tab sharing or handover"). The user kept O7 for Host A (@task.V3.T135) and asked for this proposal
for the correct behaviour (2026-11-25). Nothing here is decided.

**Why now:** under O7, a user left with only the second tab saves nothing until they reload; its persisted commits end
`NotSent { NoPersistence }`. The store fence of @plan.Pending D50 makes a takeover safe to fence, so the remaining
question is how the new owner adopts the stored state.

**Read first:** @plan.Persistence.O7, @plan.Pending D50, @proposal.host-foundations-consult (section 4, multi-tab
consistency), @spec.Host R16 and R17.

## What correct means

- End user: every open tab keeps working; closing any tab loses nothing; the tabs left carry on saving with no reload;
  a stale tab never overwrites a newer write.
- App developer: writes the app as if it ran in one tab; owner election, handover and fencing are Flow's; endings
  stay honest (an operation cut off by a tab's death ends with its real outcome or `Unknown`); the tab's role is
  visible for diagnostics, and no app has to react to it.

## In scope

- Step 1, takeover on close: a Second queues on the lock; when it acquires it, it claims the fence, loads the store
  and adopts the stored records as a reload would, in place. Open: how its in-memory work done as a Second is
  reconciled with what it loads (drop, replay, or refuse), and what its owed endings become.

## Out of scope unless the user widens it

- Step 2, shared state across tabs (a leader tab with followers forwarding writes and receiving publications):
  @plan.FlowState excludes multi-tab sharing and sync engines.

## Questions for the user

To be written by the design lead: options with before and after code, two traces per option of the same Story (the
owner closes with a write in flight while a Second has its own unsaved work), and a recommendation. Prior art to
check: Replicache and Zero client groups, TanStack Query's broadcast, Web Locks with queued requests, SharedWorker.
