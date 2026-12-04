---
proposal tab-takeover
status superseded user 2026-12-04 [@proposal.multitab-coherent-handover]
    proposed 2026-11-25
description How a Second tab takes over on close; five questions deferred with the multi-tab scope decision to P5's start.
---
# Tab takeover on close (proposed)

**Bottom line:** when the owner tab closes, a Second tab should take over the scope's saved data without the user
reloading and without losing or inventing an ending. Today @plan.Persistence.O7 keeps it Second until a new Runtime
starts ("there is no tab sharing or handover"). The user kept O7 for Host A (@task.V3.T135) and asked for this proposal
for the correct behaviour (2026-11-25). Nothing here is decided.

**Recommended design** (proposed, five questions below): a Second queues on the scope's Web Lock at boot; when the
browser grants it, the host loads the store (which claims the fence of @plan.Pending D50) and gives the core one new
input, `TakeOver`. The saved scope wins for every identity it holds, exactly as a reload would restore it, in place;
identities the store does not hold keep their live state and start saving; local actors are untouched. The app
writes nothing. The Second's only unsaved work on persisted identities is memory, because every persisted commit it
made already ended `NotSent { NoPersistence }` (code:packages/flow-state-v3/src/core/lanes.ts#decline, the
`NoPersistence` branch): there is no write, ending or Attempt of its own to reconcile.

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
  @plan.FlowState excludes multi-tab sharing and sync engines. A SharedWorker running one Runtime for every tab is
  this step, not a takeover.
- Merging two tabs' divergent memory of one identity. Flow's actor memory is not a CRDT; Yjs and Automerge merge
  because their documents are (prior art below).

## What a Second holds when it takes over

Read from the core, not assumed:

- **Persisted identities:** live incarnations started `Fresh` (O7 restores nothing), changed only by their own turns.
  They own no lanes: a persisted commit in a Runtime without persistence declines before its lane exists
  (code:packages/flow-state-v3/src/core/lanes.ts, the `NoPersistence` decline), so they hold no Attempt, no queued
  commit and no owed ending except `NotSent { NoPersistence }` endings already delivered or in mail. They may hold
  armed schedules (the bank's 20-second nudge) and read holds.
- **Local actors:** never persisted; they may hold lanes with remote writes in flight, owed endings and timers.
- **Marks:** none. With persistence off nothing is marked (code:packages/flow-state-v3/src/core/persist.ts#saveEntry
  returns first), so a Second cannot tell today which identities it changed.
- **Ids:** minted as `kind-seed-counter` with a fresh `sessionSeed` per boot
  (code:packages/flow-state-v3/src/core/tx.ts#mint), so the Second's ids never collide with the owner's saved ones.

## Where the data comes from: before and after

The browser gives two facts: a lock grant and the store's records. Both exist today as specified, not built (the lock
is @task.V3.T27's, the fence @task.V3.T135's; `src/host` has no `navigator.locks` call yet).

**Before** (O7 as specified):

```ts
// platform/browser.ts — existing (O7): navigator.locks.request, ifAvailable   user-defined: none
const name = `flow-state/${app}/${scope}`
const owns = await new Promise<boolean>((granted) =>
  navigator.locks.request(name, { ifAvailable: true }, (lock) => {
    granted(lock !== null)
    return lock === null ? undefined : released // held until pagehide with persisted, or dispose
  }),
)
// owns === false: SecondTabNoPersistence for the Runtime's whole life; Boot({ stored: none }), no store call
```

**After** (recommended, Q1 A and Q2 A):

```ts
// platform/browser.ts — existing: navigator.locks.request, ifAvailable, signal   NEW: queued, onGranted
const owns = await new Promise<boolean>((granted) =>
  navigator.locks.request(name, { ifAvailable: true }, (lock) => {
    granted(lock !== null)
    return lock === null ? undefined : released
  }),
)
if (!owns)
  // NEW: queue behind the holder; the browser grants it when the holder releases or its document unloads
  // (Web Locks, "Termination of Locks"). Aborted at pagehide with persisted and at dispose.
  navigator.locks.request(name, { signal: leaving }, () => {
    onGranted() // NEW: the host's takeover, below
    return released // held until pagehide with persisted, dispose, or a fenced refusal
  })
```

```ts
// host/runtime.ts — existing: Store.load, offer, Effect.fn   NEW: takeOver, Input.TakeOver
const takeOver = Effect.fn("takeOver")(function* () {
  const stored = yield* store.load // existing word; @spec.Host R16: this load claims the fence
  yield* offer(Input.TakeOver({ stored })) // NEW input; a failed load stays Second and releases the lock
})
```

```ts
// core/step.ts — existing: Boot, tx.noPersistence, incarnations.boot   NEW: TakeOver, tx.persist, incarnations.adopt
Input.$match(input, {
  Boot: ({ stored }) => {
    /* existing, unchanged */
  },
  // NEW: applied to a quiescent world only (no mail owed), as a capture is
  TakeOver: ({ stored }) => {
    tx.persist() // NEW: the inverse of the existing tx.noPersistence
    incarnations.adopt(stored) // NEW: incarnations.boot's install, with the table below for live identities
    tx.act(Act.Reported({ code: "TookOver", record: Option.none(), reason: "lock" })) // NEW code
  },
})
```

`incarnations.adopt` (NEW), per identity:

- live persisted, held by the store: the live incarnation is replaced by `Origin.Restored({ record })` (existing).
  No user code runs for the replaced one (a reload runs none); its alarms and read holds are released as at dispose;
  the restored one's owed endings wake it as at boot. Its id is listed in the `TookOver` report.
- live persisted, not in the store: kept; every key of it marked, so the next capture saves it.
- not live, in the store: a dormant record in `world.records`, adopted at its next ensure, as at boot.
- local actors: untouched, with their lanes, owed endings and timers.
- saved read entries: live entries win; a stored entry fills only a key the Second has none of.

**What the app author writes:** nothing, before or after.

```ts
// user-defined: bankSetup, bank, BankLive   existing: runtimeSetup, layerIndexedDb, persistence, captureMs
export const bankSetup = runtimeSetup({
  app: bank,
  services: Layer.merge(BankLive("https://bank.example"), layerIndexedDb()),
  scope: "bank",
  persistence: { captureMs: 0 },
})
// What changes for them: inspection.persistence.status leaves SecondTabNoPersistence (existing) at the takeover,
// a TookOver report (NEW) names the identities replaced, and replaced actors publish their restored snapshot as an
// ordinary publication.
```

## The two Stories every option is traced against

Both use the bank fixture (`fixtures/transfers`): `Transfers` is persisted; `Send` commits a transfer keyed by its
Attempt id; an unknown ending sets "check your statement"; `Resend` retries once with the same Attempt; a nudge fires
20 s after a send.

```ts
// existing: Story.app, ensure, send, openTab, inTab, closeTab, hide, freeze, resume, world, advance, checkpoint, Tab,
//           Fake.storage.hold, Fake.storage.release, Fake.locks.lose, Bank.transfer.hold
// user-defined: bank, send, second, closeInFlight, frozenOwner   NEW: none (the takeover needs no Story word)
const second = Tab("second")
const send = (transferId: string) => Transfers.E.Send({ transferId, cents: 1 })
const bank = (id: string) => Story.app(bankSetup, { id, fixtures: [BankFake] }).ensure(account)

// Story 1: the owner closes with a write in flight while the Second has its own unsaved work.
export const closeInFlight = bank("takeover/close-in-flight")
  .world(Bank.transfer.hold()) // the bank holds main's call at its request
  .send(account, send("t1")) // main: Attempt a1 acknowledged (batch B1 lands), call held
  .openTab(second, (t) => t.ensure(account).send(account, send("t2"))) // second: Second; t2 its own work
  .closeTab() // main dies with t1 out
  .advance("21 seconds")
  .checkpoint("after")

// Story 2: a frozen ex-owner resumes after the takeover.
export const frozenOwner = bank("takeover/frozen-owner")
  .world(Fake.storage.hold()) // main's next batch is held
  .send(account, send("t1")) // ack batch B1 issued and held: nothing sent yet
  .openTab(second, (t) => t.ensure(account).send(account, send("t2")))
  .hide()
  .freeze() // main frozen with B1 held
  .world(Fake.storage.release()) // B1 lands; main's answer waits for its resume
  .world(Fake.locks.lose()) // Safari drops the cached page's lock (@plan.Pending D50)
  .resume() // main hears B1's answer and calls the bank
  .inTab(second, (t) => t.send(account, Transfers.E.Resend({ transferId: "t1" })))
  .checkpoint("after")
```

The checks of both: bank receipts (one per remote effect), each tab's endings for t1 and t2, the store's batches by
tab and status, and `second`'s `account` memory at "after".

## Q1 options with their traces

### A. Adopt: the saved scope wins, in place (recommended)

Story 1:

1. main boots, holds the lock, loads (epoch 1). `send t1`: B1 lands (lane t1 Held, Attempt a1); the bank holds the
   call.
2. `openTab second`: `ifAvailable` gives null: Second, `SecondTabNoPersistence`; its queued request waits. `ensure`:
   a Fresh account. `send t2` ends `NotSent { NoPersistence }`; notice "not sent NoPersistence"; nudge armed.
3. `closeTab`: main's `pagehide` flushes nothing new; the page dies; the browser terminates its lock and its held
   bank call (the bank may or may not have it).
4. second's request is granted. `Store.load` claims epoch 2 and reads B1. `TakeOver`: account is live and stored, so
   it is replaced by the restored record; lane t1's head was out, so it owes `unknown { Restored }`; the restored
   nudge is armed from main's send. Report `TookOver { acct-1 }`.
5. account hears Unsure: notice "check your statement". The capture B2 (epoch 2) lands.
6. `advance 21 s`: the restored nudge fires once in second: "check your statement, nudged"; B3 lands.

Result: t1 one ending, `unknown { Restored }`, in second; main heard none (it died). t2 one ending,
`NotSent { NoPersistence }`. Receipts: zero or one, never two. second's t2 notice is replaced by main's saved state,
which is what a reload would have shown. Nothing lost from the store, none doubled, none invented.

Story 2:

1. main owns (epoch 1). `send t1`: B1 held, so no call (@plan.Persistence.O6).
2. second opens Second; `send t2` ends `NotSent { NoPersistence }`.
3. main hides and freezes. B1 lands; its answer is a task, so it waits.
4. The lock is lost; second's queued request is granted. `Store.load` claims epoch 2 and reads B1: lane t1
   acknowledged, restored `unknown { Restored }`. second's account is replaced; notice "check your statement".
5. main resumes: hears B1 landed, calls the bank with key a1: receipt r1; main's account: "sent r1". Its capture B3
   is refused `fenced`: main stands down to no persistence (D50) and, under Q5 A, queues on the lock again.
6. second `Resend t1`: a retry of Attempt a1, same key; the bank replays r1; second: "sent r1"; B4 (epoch 2) lands.

Result: one receipt. t1 ends in both tabs, each honestly (main `Done r1`; second `unknown`, then `Done r1` from the
retry). The store holds one owner's prefix: epoch 1 up to B1, then epoch 2.

### B. Replay the Second's work onto the loaded state

Story 1, from step 4: the account is restored, then second's admitted inputs are re-run: `Send t2` now commits for
real (persistence is on): ack, call, receipt r2, "sent r2". But t2 already ended `NotSent { NoPersistence }` and the
user saw "not sent". **t2 has two endings and money moved for a send the user was told did not go: an invented
ending.** It also needs an input log Flow does not keep, and runs user code over inputs admitted against another
state (@plan.Persistence.O4: no work replay).

Story 2: as A, then t2 is replayed and sent (receipt r2): the same invented ending.

### C. Hold back the identities the Second changed

Needs marks in a Second (none today). Story 1, step 4: account was changed by `send t2`, so it stays unpersisted;
the stored account and its lane t1 are not adopted while the page lives. Step 5: no ending for t1 in second. Step
6: second's own nudge fires on its own memory; nothing written. A later `Send t3` ends `NotSent { NoPersistence }`.
**t1's ending is withheld for the page's life and the account never saves: the user still has to reload, which
drops second's work anyway.** Per-identity persistence also splits `world.persistence` into a set.

Story 2: second's load claims epoch 2 but holds the changed account back. main resumes, calls the bank (r1), and its
B3 is refused `fenced`. second never hears t1's ending, and its `Resend t1` finds no lane to retry, so nothing is
sent: **t1's ending is lost to the only tab still saving.**

### D. Refuse the takeover while the Second has unsaved work

Story 1: the Second changed the account, so it never takes over: identical to O7 today. Story 2: no takeover; the
lost lock goes unclaimed; main resumes, calls the bank, and its B3 lands under epoch 1. Correct but leaves the user
where O7 does. Any Second that did anything stays Second, which is nearly every Second.

### Not offered: the live tab wins

Keeping second's memory and writing it over the store overwrites the closed tab's saved state ("closing any tab loses
nothing" fails), and leaves lane t1 attached to a memory that never sent it. Deciding per identity by whether the
store holds work is a case-by-case rule; it is left out.

## Tried against four real apps (option A)

- **Document editor**, a persisted draft per document. Tab 1 edits doc 42 with an autosave in flight; tab 2 opened
  doc 42 (a Fresh draft) and typed; tab 1 closes. Tab 2 shows tab 1's saved draft and "could not confirm the last
  save"; a retry reuses the Attempt. Tab 2's typing in doc 42 is replaced (named in `TookOver`). A doc only tab 2
  opened (doc 7) is kept and saved from now on.
- **Cart and checkout.** Tab 1's cart [a, b] with checkout in flight; tab 2 a Fresh cart [c], its checkout already
  `NotSent { NoPersistence }`. After: cart [a, b], checkout `unknown { Restored }`; a retry is the same Attempt, so no
  second charge. [c] is gone, as a reload would drop it; the user was told it was not sent.
- **Chat with uploads**, a persisted outbox per conversation. Tab 1 sends m1 behind upload u1, u1 in flight; tab 2
  composes in the same conversation. After: u1 `unknown { Restored }`, m1 `NotSent { Restored }` (a queued commit,
  @spec.Records R16); a compose box held in a persisted identity is replaced, one held in a local actor survives. This
  is the case where A costs the user most.
- **Settings page**, one persisted form. Tab 1 saved theme dark (in flight); tab 2 toggled notifications and was told
  "not sent". After: tab 2 shows tab 1's values and the theme save's `unknown`; the toggle reverts, matching what the
  user was told.
- **No conflict** (the common case: a duplicate tab never touched): the takeover is seamless; everything tab 1 saved
  appears and carries on saving.

## Prior art (read in sources, 2026-11-25)

- **Replicache:** no leader. Every tab is a client in a client group sharing one IndexedDB perdag; pending mutations
  belong to the group; a surviving tab's `MutationRecovery.recoverMutations` re-pushes other groups' unacknowledged
  mutations (rocicorp/mono `packages/replicache/src/mutation-recovery.ts`, 91-146). Safe there because the server
  dedups by client and mutation id. Flow never repeats a remote write automatically (O6), so it surfaces `unknown`.
- **Zero:** no leader either. `ActiveClientsManager` takes an exclusive lock per client and shared lock requests on
  the others, so a tab's death grants the waiters and they remove it; a BroadcastChannel announces joins; without
  `navigator.locks` it falls back to an in-memory set (`packages/zero-client/src/client/active-clients-manager.ts`,
  147, 196, 217). The same lesson as Q2 A: a queued lock request is how a tab hears another die.
- **TanStack Query:** `broadcastQueryClient` posts cache events over a BroadcastChannel, no leader
  (`packages/query-broadcast-client-experimental/src/index.ts`); persisters save the whole cache from every tab,
  last write wins. That is the overwrite the fence exists to stop.
- **TanStack DB offline transactions:** the nearest to this proposal. `WebLocksLeader`, else `BroadcastChannelLeader`
  (5 s heartbeat, 10 s election), else always leader; losing leadership pauses, gaining it loads the stored outbox
  and replays it (`packages/offline-transactions/src/OfflineExecutor.ts`, 216-257;
  `coordination/BroadcastChannelLeader.ts`, 17-18). Replay re-sends, which O6 forbids; Flow restores `unknown`.
- **Yjs `y-indexeddb`, Automerge repo:** every tab writes its own updates and loading applies them all
  (`y-indexeddb/src/y-indexeddb.js`, 22, 110); merging is the CRDT's. Not available for actor memory (out of scope).
- **PGlite multi-tab:** one leader tab runs the database; each tab holds a `pglite-tab-close:<id>` lock, and the
  leader rolls back a dead tab's open transaction (`packages/pglite/src/worker/index.ts`, 153, 587-649). A dead tab's
  unfinished work is rolled back, never completed: the same stance as `NotSent { Restored }`.
- **Web Locks:** queued requests are granted in order; a document's locks and requests end in its unloading
  document cleanup steps (w3c.github.io/web-locks, "Termination of Locks"); `ifAvailable` never queues; secure
  contexts only; Safari from 15.4. A cached (bfcache) page is not unloaded, so its lock stays unless the page
  releases it, which is why O7 releases at `pagehide` with persisted.
- **BroadcastChannel:** delivers only to fully active documents (HTML, web messaging): a frozen or cached page hears
  nothing, so no takeover may depend on a message.
- **IndexedDB:** overlapping readwrite transactions run in creation order across connections; there is no cross-tab
  compare-and-set, so the fence check and the write share one transaction (D50).
- **Figma, Linear:** closed source; their leader tabs were not checked and nothing here relies on them.

## Questions for the user

**Q1. What a takeover does with the Second's in-memory work** (the hard question; traces above)

- A. Adopt: the saved scope wins for every identity it holds, in place, as a reload would restore it; identities it
  does not hold keep their live state and start saving; local actors are untouched (recommended). Correct in both
  Stories: no ending lost, doubled or invented. Cost: the Second's changes to an identity the owner saved are
  replaced, named in a `TookOver` report.
- B. Replay the Second's inputs onto the loaded state. Invents an ending: a send already told `NotSent` goes out.
- C. Hold back identities the Second changed. Withholds the owner's endings for the page's life; the user still
  reloads.
- D. Refuse while the Second has unsaved work. Correct, but nearly every Second stays Second: O7 again.

**Q2. How the Second learns the owner is gone**

- A. A queued Web Lock request made at boot when `ifAvailable` gave null (recommended). The browser grants it when
  the holder releases or its document unloads, in order across three or four tabs; no timer, no message. Aborted at
  `pagehide` with persisted (a cached Second must not hold a grant it cannot run) and at dispose.
- B. A BroadcastChannel goodbye at the owner's `pagehide`. Never sent by a crashed or discarded page, not heard by a
  frozen one; still needs an election among several Seconds.
- C. Re-try `ifAvailable` when the Second becomes visible. Misses a hidden Second that is the only tab left, and a
  user who never switches tabs keeps an unsaved tab.

**Q3. Where `navigator.locks` is absent** (insecure contexts, Safari before 15.4). The last opener already owns
(D50), so the "Second" is the older, fenced tab.

- A. No takeover: a fenced tab stays fenced until it reloads (recommended). Rare platforms; nothing to elect with.
- B. TanStack DB's fallback: a BroadcastChannel heartbeat and election (5 s, 10 s). A frozen tab misses beats and
  wakes believing it leads; the fence catches its write, but it adds timers to every app for a rare platform.
- C. The tab shown last claims. Two live tabs claiming in turn replace each other's memory on every switch.

**Q4. What the app sees and writes**

- A. Nothing to write (recommended). `inspection.persistence.status` moves from `SecondTabNoPersistence` to the
  owner's status; a `TookOver` report (proposed name) lists the replaced identities; replaced actors publish as
  usual.
- B. A setup option to opt out, `persistence: { takeover: false }` (NEW): O7's behaviour for an app that wants it.
  One more knob with no correctness case behind it.
- C. A hook, `onTakeOver(replaced)` (NEW), so an app can rescue drafts. Leaks the role into user code, and the hook
  would run user code over memory Flow just dropped.

**Q5. What a fenced ex-owner does next**

- A. It stands down (D50) and queues on the lock again, so it is a Second that can take over later (recommended).
  One rule for every tab without the scope: it waits for it. In Story 2 main can take the scope back when second
  closes, with the store winning, as for any Second.
- B. It stays fenced for the page's life, as @proposal.host-foundations-consult section 4 wrote ("never retries the
  store"). A user whose only remaining tab is the ex-owner saves nothing until a reload.

## What it costs

- Plan: @plan.Persistence.O7 loses "It stays in that mode even after the owner closes ... no tab sharing or
  handover" and gains the queued request and the takeover; V7 gains takeover Stories. @plan.Inspection gains the
  `TookOver` report; @plan.Diagnostics its remedy line.
- Spec rows: @spec.Host R7 and I12 (the Second queues; at most one open's batches land, unchanged); a new Host row
  for the takeover slice (quiescent, one input, a failed load stays Second and releases); a new Records row for the
  adopt table.
- Code (not now): `Input.TakeOver`, `tx.persist`, `incarnations.adopt`, the queued request in the browser platform,
  the Story lock fake granting queued requests in order.
- Tests: `tests/pending/host/locks.test.ts`'s "a Second stays Second after the holder dies" flips; the two Stories
  above, a three-tab Story (the first queued Second wins, the third stays Second) and a wrong-ending Story (B's
  replay) are added.
- Tasks: @task.V3.T27 (P5 multi-tab) carries it; it depends on @task.V3.T135's fence. Host A keeps O7 unchanged.

## What it leaves out

- Shared state across tabs (step 2); merging divergent memory of one identity.
- A pre-dispatch fence check. The window in Story 2 (an acknowledgement landed before the takeover, the call made
  after) stays; a check before each call narrows it but cannot close it (the call is not in the store's
  transaction), and costs a transaction per remote write. The Second's `unknown` is honest there, and a retry reuses
  the Attempt id (O6: "no cross-tab exactly-once guarantee").

## Risks

- **A replaces what a user typed in a Second** for an identity the owner saved (the chat compose case). It is what a
  reload does today, it is named in `TookOver`, and a Second's persisted commits already told the user "not sent";
  but it happens without the user asking. An app can keep such drafts in a local actor.
- **Depends on the fence.** Without D50's fence (not built: `Store` is `load` and `write` only,
  code:packages/flow-state-v3/src/host/store.ts#Store, and `loadAll` is `readonly`,
  code:packages/flow-state-v3/src/host/platform/indexeddb.ts#loadAll), a frozen ex-owner's batch lands over the new
  owner's. The takeover must not ship before @task.V3.T135's fence.
- **Safari's bfcache and freeze** were measured for lock loss (D50) but not for a queued request's grant timing; a
  browser-tier check belongs to @task.V3.T27.

## Notes

Sidecar findings (four Haiku, effort medium), each checked by the design lead:

- Adversary 1, no lock or fence in `src/host`: **accepted** (store.ts `Store` has `load` and `write` only; no
  `navigator` in `src/host`). Became the "depends on the fence" risk.
- Adversary 2, `loadAll` is readonly so it cannot claim: **accepted** for the load (indexeddb.ts `loadAll`); the
  durability claim was not re-checked and is not used.
- Adversary 3, the owner's ending is owed to nobody and the Second re-commits, doubling: **changed**. edge.ts's
  `Interrupted` is unanswered as stated, but with the fence an acknowledgement issued after the takeover's load is
  refused, so O6 forbids the call; the window left is Story 2's, where the Second's `unknown` is honest and a retry
  reuses the Attempt id. A fresh commit after `unknown` doubles exactly as after a reload; not new to takeover.
- Adversary 4, forget is load-then-delete, not one clear: **accepted** as D50's and R16's work, not this proposal's.
- Adversary 5, a lost acknowledged batch: **accepted**, unchanged by takeover (as a reload).
- Adversary 6, a Second marks nothing: **accepted** (persist.ts `saveEntry`); it is why C needs new marks and A does
  not.
- Adversary 7, no id collision: **accepted** (tx.ts `mint`, fresh `sessionSeed` per boot).
- Replicache and Zero (client groups, mutation recovery, `ActiveClientsManager` locks): **accepted** after reading
  `mutation-recovery.ts` and `active-clients-manager.ts`; the Zero mutation-recovery port and the no-freeze-handling
  claims were unverified and **rejected**.
- Browser behaviour: Web Locks termination and ordering, Safari 15.4, BroadcastChannel to fully active documents only,
  IndexedDB creation-order serialisation: **accepted** (termination re-read in the Web Locks spec); a Chromium thread
  on bfcache and held locks: **rejected** as unverified.
- TanStack Query, TanStack DB, Yjs, PGlite: **accepted** after reading the cited lines; RxDB, PowerSync and
  Automerge details are not used.

## Deferred decision: multi-tab scope

**Multi-tab model** [deferred: user 2026-11-25] "record the decision to be made later with all the nuances to be
considered, we will decide when phase 5 starts". The questions above wait on a scope decision that comes first:
whether to overturn @plan.FlowState C2's exclusion of multi-tab sharing, and with it @plan.Persistence.O7 ("no tab
sharing or handover"). The only recorded reason for the exclusion is version-1 scope. Host A (@task.V3.T135) builds
O7 as written; its store fence and tab roles are needed by every option below. Reopen if: phase 5 starts; or an
example app or the browser slice (@task.V3.T111) shows a second tab losing work users notice.

Options, from @proposal.tab-takeover-review and the orchestrator's comparison (2026-11-25):

- **Keep the exclusion, revise this proposal:** takeover with the review's Q1 E (a Second restores saved memory
  read-only at boot), Q2 D (the newest open steals the lock), Q5 C (re-queue, dropping a restored ending for an
  Attempt already ended). Tabs still diverge, less; a takeover still replaces in-memory edits a Second made since boot.
- **Every tab writes the shared store** (Firestore, Replicache, RxDB, Dexie): conflicts with the committed-prefix
  invariant and the single-owner fence accepted in @proposal.host-foundations-consult (Q1, Q6); two tabs may hold one
  identity with different memory, and Flow's memory is not a CRDT, so a merge rule per actor is needed.
- **One owner serves every tab** (PowerSync, Notion, PGlite): a leader tab or a SharedWorker runs the persisted actors;
  other tabs send events and render its publications; local actors stay in their tab. Keeps one writer, the fence,
  the committed prefix and one runtime; tabs never diverge, so the replacement problem goes away. The orchestrator's
  recommendation.

Nuances to weigh at the decision:

- Correctness: the review's issues hold for any takeover design: an Attempt with two endings when ownership returns
  (issue 1), the owner's reload granting the scope to a background tab (issue 2), and silent replacement of drafts,
  carts and form fields that never ended `NotSent` (issue 3).
- End users: today a second tab saves nothing and a user left with it alone loses work until a reload; a takeover
  saves the common untouched duplicate tab but can replace visible edits; a shared owner has neither problem.
- Developers: no public read of the tab's role or of what a takeover replaced exists yet (`inspection.persistence
  .status` is unbuilt, reports reach only the dev trace); a draft that must survive needs a local actor.
- One owner's costs: snapshots and events cross a channel (the persistence codec exists); a round trip per event to a
  persisted actor from a follower tab, which matters for typing-heavy machines; failover loads the store and ends the
  dead owner's in-flight Attempts `Unknown`; SharedWorker needs Safari 16 or later, a leader tab otherwise; React
  binding, SSR hydration and Stories with several tabs change with it.
- Per-machine opt-out (the user's idea, 2026-11-25, not decided): some machines stay per tab and never sync or get
  replaced, such as a text editor's draft, while the rest of the app shares one owner. Today's nearest form is a
  local actor (never persisted, untouched by a takeover); open: whether opt-out is a word on the machine's definition
  (a property beside its persistence), how its state survives a reload in that tab only, and how an opted-out machine
  reads shared state it depends on.
- The orchestrator's recommended answer to the opt-out questions (2026-11-25; an idea, not accepted):
  - Where: a value on the existing persistence property, beside what it describes: `persist: "tab"` on a machine's
    definition, saved for that tab only, never shared, never replaced by a takeover; `persist: true` stays shared.
  - Surviving a reload in that tab only: `sessionStorage`, the browser's per-tab store (survives reload and the
    back-forward cache, isolated from other tabs, cleared on close), with the records' existing codec; no lock, fence
    or owner, since no other tab writes it. Stated limits: duplicating a tab copies its `sessionStorage` (the copy
    starts with the same draft), and about 5 MB fits drafts and UI state, not large data; a per-tab IndexedDB key held
    in `sessionStorage` only when a real app needs it.
  - Reading shared state: through the normal words; a tab-local machine reads shared actors and entries from the
    owner's publications and sends events and commits to them through the owner, as any send to another actor.
  - Why it matters: it answers the one-owner model's main cost, a cross-tab round trip per keystroke in typing-heavy
    machines, by keeping those machines local.
  - Adds: one value on `persist`, a `sessionStorage` store adapter, and a rule that tab-scoped actors never take part
    in a takeover.

  ```ts
  // NEW: persist: "tab"   existing: machine, persist, states, on   user-defined: DraftMachine, DocumentMachine
  export const DraftMachine = machine({
    persist: "tab", // saved for this tab only; never shared, never replaced by a takeover
    states: { Editing: { on: { Type: {}, Save: {} } } }, // Save sends Document.E.Save to the shared document
  })
  export const DocumentMachine = machine({ persist: true, states: {} }) // shared; one owner serves every tab
  ```
- Records it would change: @plan.FlowState C2, @plan.Persistence O7, @plan.Inspection ("no multi-tab coordination
  events exist in v1"), @spec.Host R16 and R17 and its tab table.
