---
proposal host-a1-split
status rejected user 2026-11-25 [@task.V3.T135]
    proposed 2026-11-25
description Sizes Host A1 past the slice bound; proposes moving its fake servers and stored text out; three questions.
---
# Host A1: split the fake servers and stored text out (proposed)

**Bottom line:** Host A1 (@task.V3.T135, child @task.V3.T112) carries three families of state that share no state:
the page, tabs and lock; the Store's epoch; and the fake servers with the stored-text mutations. Counted one check per
table it is about 85 reds; counted one per row, as @task.V3.T118 counted, about 125. That is past the slice bound of
about 100 (@epic.V3, "Building a Task", Slices). The hostile default itself is cheap: it turns 5 existing tests red,
each on the test side (section 1). Recommended: A1 keeps what @task.V3.T156 (A2) and @task.V3.T111 (A3) wait on
(about 56 reds), and a new Task takes the fake servers and stored text (about 30), after A3 and before Host B
(@task.V3.T136). No requirements were committed: the split changes T112's scope, which is the user's call.

**Read first:** @proposal.host-foundations-consult, @spec.Host (Tabs, StateInventory S9 to S14),
@proposal.spec-test-tooling (sections 2 and 3: prior art for the store, call and page lives), @plan.Pending D50.

## 1. Measured: what the hostile default turns red

Two plants in a scratch copy of the package at `6169f65bf`, the default suite without stress (baseline: the 58 reds
of @task.V3.T154's requirements, all in `tests/cli/`, `src/catalog.test.ts` and two Story files).

- **Death runs `pagehide` first** (@spec.Host, Tabs: "a reload runs `pagehide` first"): `reopen` calls the open's
  hidden listeners, then the fate. 2 new reds:
  - `tests/session/values.test.ts`, "a refused step saves neither ...": the reload now flushes the waiting marks, so
    two messages restore, not one. **Wrong side: the test**, which relied on a reload with no flush; it becomes
    `closeTab(t, { hide: false })` or expects the flushed world.
  - `tests/stories/fork.test.ts`, `transfers/refused-resend-capture`: a fork from a saved world has no listeners of
    the old open, so it skips the flush a replay from boot runs. **Wrong side: the tooling**: a fork must replay the
    death as a run does.
- **Generated runs draw `hide`, `show` and a store `close`** (every later call of the open refused `closed`) in the
  usual, stress, drive and mix tables. 3 new reds, no run rule broken:
  - `tests/generated/mix.test.ts` (2) and `tests/generated/pairs-3.test.ts` (1) pin which draw lands where; new step
    kinds move the draws. **Wrong side: the tests**: they re-derive their expected draws.
  - Found, not red: a closed store is retried forever and no run rule notices. That is A2's `Closed` row
    (@task.V3.T156) and needs a rule there.

Stress files were not run. The other new words (`freeze`, `wipe`, `lostAcked`, a lost lock) do not exist yet; the two
dishonest ones (`wipe`, `lostAcked`) are left out of the default draw until @task.V3.T146's image rules read them,
since today's rules would flag a lost ending the store itself lost (proposed, section 3).

## 2. The slice's state, by family

"Page" is page, tabs and lock (S9, S11); "Store" the Store's epoch; "Servers" the fake servers and stored text.

| Family  | State (Spec id)                         | Writers today                     | Owner after      |
| ------- | --------------------------------------- | --------------------------------- | ---------------- |
| Page    | tab life `Shown, Hidden, Frozen, Gone`  | `run.ts` `hide`, `show`, `reopen` | one tab table    |
|         | per-open clock and hidden listeners     | `run.ts` `boot`                   | the tab table    |
|         | lock `Free, Held(open)`, absent (S11)   | none                              | the fake `Locks` |
|         | a Runtime's `Owner` or `Second`         | none: no lock is read at boot     | Runtime boot     |
| Store   | records per scope (S10)                 | `makeStore`, `Fake.storage.layer` | one memory store |
|         | epoch per scope                         | none                              | store, adapter   |
|         | connection per open `Open, Closed`      | none: the fakes never close       | one memory store |
|         | batch `Held, Landed, Refused, Aborted`  | `makeStore` `word`, `abortHeld`   | one memory store |
|         | armed `hold`, `refuse(r)`, `refuseLoad` | `makeStore` `word`                | one memory store |
| Servers | truth, log, held calls, wire words      | `makeWorld`                       | `makeWorld`      |
|         | per endpoint call count (S14)           | none: `calls` filters the log     | `makeWorld`      |
|         | idempotency results per key             | none                              | `makeWorld`      |
|         | a stored text's mutation                | `tests/restore/corrupt.ts` only   | `mutate(kind)`   |
| Shared  | the host-event alphabet                 | none                              | one typed module |

Records per scope have several writers (a landed batch, a fate `land`, `put`, `clear`, `wipe`, `lostAcked`, and a
mutation), so they get one transition table; that table is the only state the two proposed slices both touch, and a
mutation writes it only through `put`'s row, before an open.

## 3. The proposed split

**A1, @task.V3.T112 narrowed: the page, tabs, lock and the Store's epoch.** About 56 reds, one check per table: the
Store port's `clear`, the fence and `fenced`, `closed` as absorbing, strict durability, the forget as one `clear`
(consult Q2, Q6, Q7, Q10), `storeContract` on `Fake.storage` and real IndexedDB (15); the Story's store words
`close`, `refuse(reason)`, `wipe`, `lostAcked`, a held batch holding the next open's load (8); the tab table with
`freeze` and `resume`, the death, both fates and `hide: false` (17); the lock, `Second`, a lost lock and no locks
(Q7, Q8), with D50's zombie Story (6); the alphabet module and the generated default (3); `shop/back-twice-close` (2);
the 5 measured reds. One check per row instead: about 80.

**New Task: the fake servers and stored text as hostile as the real thing.** About 30 reds: @task.V3.T29's moved
items (`Fake.http`, `Fake.Refused`, `Fake.Closed`, `duplicate`, `times`, a control call overwriting an earlier one,
idempotency keys), a server answering late, never or after its caller is gone, the per-endpoint counters (S14), and
`Fake.storage.mutate(kind)` over @spec.Records T2's alphabet with its sweep. It moves out of T112: acceptance items 1
and 2 for the server, item 4's @task.V3.T29 list, the Types item's `mutate` and server controls, and the comments of
2026-11-21 (the applier, the fake-server items from @task.V3.T97). A2 and A3 read none of it. Proposed place in P4's
Order: after @task.V3.T111 and before Host B, whose @task.V3.T97 makes the fixtures' fake servers honour idempotency
keys over it.

**Dishonest words** [proposed]: the alphabet marks `wipe` and `lostAcked` dishonest, and generated runs draw them
only once @task.V3.T146's image and restore rules judge them. Why: today's rules would report the endings the store
itself lost. Reverse: draw them now and land the rules' reds as inverted tests of T146.

## 4. The seams, defined now

To A2 (@task.V3.T156), the store's answers. `Store` is `{ load, write(batch), clear }`, each failing
`StorageFailure { reason }` with `reason: "quota" | "closed" | "aborted" | "failed" | "fenced"`:

- `closed`: this build's connection closed (its services released, a version change, a wipe); every later call of
  the build refuses `closed`, forever. Batches already held still take their own answer.
- `fenced`: a later build of the same app and scope loaded, or this build cleared; every later `write` and `clear` of
  this build refuses `fenced`, forever, and lands nothing.
- Unanswered: a held batch, or any batch of a dead open, is never answered.

To A2, the page words, as Story steps carried in the trace: `hide`, `show`, `freeze { tab; heard }`,
`resume { tab }`, `closeTab { tab; inflight: "abort" | "land"; hide }`, `reload { tab; reattach; inflight }`,
`openTab { tab }`; the world words `Fake.locks.lose()` (silent: the holder is not told) and `Fake.locks.absent()`
(before the first open). A heard `freeze` and its `resume` reach the Runtime through the host; a silent one reaches
it only as time that jumped and a store that answers `fenced`.

To A3 (@task.V3.T111), one browser conformance test per word, each against its source in the consult's section 5:
`land`, `refuse`, `hold`, `close` (a version change), `refuseLoad`, death under `abort` and `land`, `hide`, `show`,
`pagehide`, `freeze` and `resume` (Chromium), a lock refused at boot, a lock lost on Safari's cache, and no locks.
`lostAcked` and `wipe` have no conformance test a page can arrange; each is stated as such.

## 5. Questions for the user

**Q1. Split Host A1?** [decided: user 2026-11-25] B, keep A1 whole: "being large is fine ... we can just rotate the
builder when compaction happens multiple times ... the problem with splitting is every phase gets a requirement phase
and then a review phase". Why: each slice adds a requirements round and a review. Reverse: section 3's split. The
options were A: as section 3, two slices; B: keep A1 whole, about 85 reds by table and 125 by row.

**Q2. How does a Story address a tab?** [answered: user 2026-11-25] A, with the names declared up front on
`Story.app({ tabs })`: the user's comment of 2026-11-25T07:14 on @task.V3.T112 holds the decision. The question was A:
the page words take the tab's name first, `"main"` by default, and `openTab(name, build)` runs `build`'s steps on the
new tab, as @spec.Host's Tabs already writes `closeTab(t, ...)` and `openTab(name, build)`. B: every word takes `{ tab
}` in its options. *Recommend A.*

```ts
// existing: ensure, send, hide, world, checkpoint   NEW: freeze, resume, openTab, Fake.locks.lose
// user-defined: flow, Flow
story
  .ensure(flow)
  .send(flow, Flow.E.Next())                          // tab "main", as today
  .hide()                                             // existing; hide("second") for another tab
  .freeze("main", { heard: false })                   // NEW: frozen as Safari freezes, unheard
  .world(Fake.locks.lose())                           // NEW: main's lock is gone and main is not told
  .openTab("second", (t) => t.ensure(flow).checkpoint("taken"))  // NEW: second owns; its load fences main
  .resume("main")                                     // NEW
  .send(flow, Flow.E.Next())                          // main's next batch is refused `fenced`
```

**Q3. The lock's world words?** [decided: agent orchestrator 2026-11-25] A. Why: a small API call the user delegated;
the lock is the world's, like the store. Reverse: B's page word and option. The question was A: `Fake.locks.lose()`
and `Fake.locks.absent()`, beside `Fake.storage` and `Fake.network`. B: page words, `loseLock(tab)` and a `Story.app`
option `{ locks: false }`. *Recommend A:* the lock is the world's, like the store and the network, and `absent` is
known before the first open as a world word is.
