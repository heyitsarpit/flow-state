---
proposal tab-takeover-review
status superseded user 2026-12-04 [@proposal.multitab-coherent-handover]
    proposed 2026-11-25
description Review of @proposal.tab-takeover: verdicts on Q1-Q5, ranked issues, prior art, options to add.
---
# Tab takeover review (proposed)

**Bottom line:** the direction is right (a queued Web Lock, the store wins, no app code for correctness), but three
of the recommended answers break things as written. Q5 A makes one tab deliver two endings for one Attempt; Q2 A
hands the scope to a background Second whenever the owner tab reloads, so the tab the user reloaded comes back
empty; and Q1 A's claim that the Second's lost work was "already told not sent" is false for memory-only edits
(draft text, cart lines). Verdicts: Q1 agree with changes, Q2 agree with changes, Q3 agree, Q4 agree with changes,
Q5 disagree unless adopt deduplicates by Attempt id. Reviewed at b896fd006 against the working tree. Nothing here is
decided.

**Read first:** @proposal.tab-takeover, @plan.Persistence.O6 and O7, @plan.Pending D50.

## Verdicts per question

- **Q1 A, adopt: agree with changes.** It is the only option that neither loses nor invents an ending, and the
  traces of B, C and D hold. Changes needed:
  - Mark in a Second too: let `mark` and `saveEntry` record changes with persistence off (they return first today,
    code:packages/flow-state-v3/src/core/persist.ts#saveEntry), so `TookOver` names only identities whose live
    changes were dropped. Without marks it names every identity the store holds, so an app can't act on it.
  - The adopt table must keep uses (`story`, `host`, `component`, `context`), define owed mail, and re-bind context
    slots bound to local providers. Issue 4 below.
  - Say plainly what the user loses. Issue 3 below.
- **Q2 A, queued lock: agree with changes.** RxDB's leader election uses exactly this mechanism (prior art). But the
  common close is a reload, and a queued Second is granted before the reloaded page asks (issue 2). Add a rule for
  it before accepting: option D below, or accept the regression knowingly.
- **Q3 A, no takeover without `navigator.locks`: agree.** RxDB's fallback polls every 3 s, and TanStack DB's beats
  every 5 s, for platforms this rare.
- **Q4 A, app writes nothing: agree with changes.** No app code is needed for correctness, but there is nothing for
  an app to read. `inspection.persistence.status` is planned, not built (@plan.Inspection, line 52; no persistence
  status in code:packages/flow-state-v3/src/host/inspect.ts). A `Reported` act reaches only the dev trace
  (code:packages/flow-state-v3/src/host/trace.ts, line 165). Add a typed, public role/status that an app can
  render ("this tab now saves; your unsaved changes to X were replaced"), with the precise `TookOver` list from
  marks. Q4 B and C stay rejected.
- **Q5 A, re-queue: disagree as written.** In Story 2, if second closes before its `Resend`, main takes the scope
  back. The store holds lane t1 out (written by second as epoch 2), so main's restored incarnation owes
  `unknown { Restored }` for t1. main already delivered `Done r1` for that Attempt: two endings in one tab, and a
  known success turns into "check your statement". Accept A only if adopt drops a restored owed ending for an Attempt
  this Runtime already ended, and writes the known ending instead. Otherwise choose B.

## Issues, ranked

1. **High, Q5 A: two endings for one Attempt in one tab** (traced above). Origin: the proposal's re-queue together
   with "the store wins". The proposal's Risks section names only the Second's typed work, not the ex-owner's
   known endings.
2. **High, Q2 A: a reload hands the scope to the background tab.** When the owner reloads, its document unloads and
   its lock is released. The queued request at the head of the line (the Second's) is granted before the new
   document runs (Web Locks: requests are granted in order). The reloaded page boots `ifAvailable` as Second, with
   Fresh persisted identities. The user pressed reload and sees an empty cart; its owed endings ("check your
   statement") land in a tab they are not looking at. Under O7 today the reloaded page re-owns, because a Second
   never queues. This is a new regression on the most common path, and no Story in the proposal covers it.
3. **High, Q1 A: the user's loss is understated.** The proposal says the Second's only unsaved work is memory and
   that its commits "already told the user not sent". Only commits decline
   (code:packages/flow-state-v3/src/core/lanes.ts, lines 216-223). Turns run, and so do reads: under O7 "its
   transition runs". Draft text, cart lines and form fields change memory with no commit and no notice. Those are
   replaced while the user watches. The loss itself is not new (O7 loses them at the Second's reload), but its timing
   is, and the settings example ("the toggle reverts, matching what the user was told") holds only when the toggle
   commits.
4. **Medium, gap: the adopt table covers alarms, read holds and entries only.** An incarnation also carries
   `schedules`, `issues`, `bound` and `context` (code:packages/flow-state-v3/src/core/world.ts, lines 175-192). The
   world also holds `slots`, `placements`, `holders`, `mail` and `uses` per identity (lines 525-546). Two of these
   break if they are left to "as at dispose":
   - dispose calls `tx.dropUses` (code:packages/flow-state-v3/src/core/incarnations.ts, line 200), which would
     unmount every component of a replaced identity;
   - a saved record keeps no binding to a local provider (code:packages/flow-state-v3/src/core/record.ts, line 63),
     so a restored consumer wired to a live local actor reads its slot as unbound.

   Adopt must carry uses and live wiring across, and drop owed mail as dispose does (`tx.dropMail`).
5. **Medium, wrong claim: "a quiescent world only (no mail owed), as a capture is".** A Capture is not gated on mail.
   It returns before any mail is served (code:packages/flow-state-v3/src/core/step.ts, lines 62-66), and the core
   names no quiescence (`owesServe`, lines 36-39, is the nearest). Steps are synchronous, so "mid-turn" cannot
   happen. What remains is a rule for mail owed to a replaced identity: drop it, as dispose does. Gating on empty mail
   would starve while a local actor keeps mail flowing.
6. **Medium, Q1 A: "not in the store, kept and marked" re-saves forgotten identities.** If the owner forgot X and
   the Second has X live, adopt saves X again. The store can't tell "never saved" from "deleted". This is the
   per-identity rule the proposal rejects for "the live tab wins", applied by absence. Either accept it and say so,
   or carry forget tombstones.
7. **Medium, gap: a frozen owner keeps the lock.** Chrome freezes some hidden tabs, and its Page Lifecycle guide asks
   pages to release Web Locks on `freeze` (developer.chrome.com/docs/web-platform/page-lifecycle-api). The host
   listens for `visibilitychange` and `pagehide` only (code:packages/flow-state-v3/src/host/platform/browser.ts,
   lines 16-32), so a visible Second behind a frozen owner never takes over. This is not new to the takeover, but
   Q2 A does not fix it, and only Safari's lock loss was measured (D50).
8. **Low, gap: a failed takeover load never re-queues.** The granted request is consumed and the lock released.
   Q5's "one rule for every tab without the scope" should cover it too.
9. **Low, stale or wrong code claims.** Checked line by line. Under "Verified" are the claims that hold.
   - `Store` is "`load` and `write` only" and `loadAll` is `readonly`: true at HEAD. In the working tree, @task.V3.T135
     adds `clear` and a claiming readwrite `loadAll` (code:packages/flow-state-v3/src/host/platform/indexeddb.ts,
     lines 224-238).
   - "No `navigator.locks` call": true at HEAD, but browser.ts now claims with `ifAvailable` (lines 37-58, not yet
     committed). It holds the lock until the services' Scope closes. The `pagehide`-with-persisted release and the
     `pageshow` reload of O7 are not in `src/host`.
   - `inspection.persistence.status` is called existing; it is planned only (Q4 above).
   - `tests/pending/host/locks.test.ts` is `tests/host/locks.test.ts`, line 67 (staged).
   - Unlisted cost: the Story lock fake has one holder and no queue
     (code:packages/flow-state-v3/src/host/testing/run.ts,
     lines 709-720), so every takeover Story needs a queued fake first.
   - Verified: the decline comes before `laneId` (lanes.ts, lines 216-226); `saveEntry` returns first (persist.ts,
     line 346); `mint` and `mintAttempt` use the boot seed (tx.ts, lines 229-238); restored endings are
     `unknown { Restored }` and `NotSent { Restored }` (admit-work.ts, lines 158-225); no double nudge, because a
     firing of an ended incarnation is dropped (firings.ts, line 66).

## End users

- **Silent replacement while visible** (issue 3): a half-typed message, a form or a cart in the Second changes under
  the cursor. An open dialog driven by a persisted identity's state can close or jump.
- **Reload empties the tab** (issue 2), and the reloaded tab keeps saving nothing until the other tab closes.
- **Ping-pong** (issue 1): with Q5 A, a confirmed payment can later read "check your statement".
- **The takeover fails silently:** a failed load leaves the tab Second, with no visible state unless the app can
  read the role (Q4).
- **Safari:** a cached page loses its lock (D50). The grant timing of a queued request under bfcache and freeze is
  unmeasured, as the proposal says.
- **Gain:** a duplicate tab nobody touched becomes seamless, and saves after the owner closes. That is the common
  case, and today it is broken.

## Developers

- "Nothing to write" holds for correctness. To be honest with users, though, an app must show the tab's role and
  what was replaced, and there is no public API for either (Q4).
- An app that wants a draft to survive a takeover must keep it in a local actor. That is a modelling rule the
  developer must know; it belongs in the docs and in `flow explain`.
- Stories: no new Story word is needed (true), but the lock fake must queue and grant in order. The wrong-ending
  Stories (B's replay, Q5's ping-pong, the reload grant) belong to the first Task.
- Debugging: until marks exist in a Second, `TookOver` can't separate "replaced, unchanged" from "replaced,
  changed".

## Prior art

Each entry: what happens when the owner closes; what happens to a follower's in-memory state; the source.

- **Firestore multi-tab.** A primary lease in IndexedDB, refreshed every 4 s, eligible under 5 s old; `pagehide`
  marks the tab zombied. Secondaries write to the shared IndexedDB mutation queue, and a new primary re-syncs its
  views to disk, so nothing the user did is lost. firebase-js-sdk `firestore/src/local/indexeddb_persistence.ts`
  (88, 98, 1011) and `core/sync_engine_impl.ts#syncEngineApplyPrimaryState`.
- **RxDB, broadcast-channel.** Every tab queues on `navigator.locks`; the next in line runs `beLeader`; `die()`
  aborts a queued request. Followers share the storage and only the leader replicates: no replacement.
  pubkey/broadcast-channel `src/leader-election-web-lock.js`.
- **TanStack DB offline transactions.** A Web Lock leader, else a BroadcastChannel election. Non-leader mutations
  take the non-persistent path (no outbox); the new leader loads the outbox and replays it. TanStack/db
  `packages/offline-transactions/src/OfflineExecutor.ts`.
- **Replicache.** No leader; every tab writes the shared perdag. Each tab's memdag is refreshed from it; other
  groups' pending mutations are re-pushed and the server dedups. rocicorp/mono `replicache/src/persist/refresh.ts`,
  `mutation-recovery.ts`.
- **Zero.** No leader; a lock per client with shared requests from the others. Each tab is its own client; a dead
  tab is removed when its lock drops. rocicorp/mono `zero-client/src/client/active-clients-manager.ts`.
- **PowerSync web.** A SharedWorker holds the database, with a tab-close lock per tab. Tabs forward queries; on a
  tab's close the worker moves sync to another port. Never diverges. powersync-ja/powersync-js
  `packages/web/src/worker/sync/SharedSyncImplementation.ts`.
- **PGlite multi-tab (ElectricSQL).** A leader lock; a new leader reopens the data directory. Followers RPC to the
  leader; in-flight calls reject `LeaderChangedError`. electric-sql/pglite `packages/pglite/src/worker/index.ts`.
- **Notion (WASM SQLite).** A SharedWorker picks one active tab; each tab holds a Web Lock whose release means the
  tab closed. Other tabs route queries to the active one and hold no state of their own.
  notion.com/blog/how-we-sped-up-notion-in-the-browser-with-wasm-sqlite.
- **Dexie.** No leader; IndexedDB is the state; `liveQuery` re-runs on cross-tab mutations. dexie.org/docs/liveQuery().
- **TanStack Query persist and broadcast.** No leader. Restored once at boot; every tab writes, last write wins;
  broadcast `setState` per query. TanStack/query `query-broadcast-client-experimental/src/index.ts`,
  `query-persist-client-core`.
- **Apollo cache persist.** No leader. A whole-cache blob, last writer wins; memory is never reloaded.
  apollographql/apollo-cache-persist `Persistor.ts`.
- **Yjs y-indexeddb, Automerge repo.** No leader. Every tab writes its updates and a load merges them (CRDT).
  yjs/y-indexeddb `src/y-indexeddb.js`; automerge/automerge-repo.
- **Linear, Figma.** No public multi-tab write-up found (linear.app/blog/scaling-the-linear-sync-engine).

- **Replace (as in the proposal):** none of them replaces a follower's user-visible edits. Firestore re-syncs views,
  but its secondaries already wrote their edits to disk. TanStack DB is closest: its non-leader work is
  non-persistent, as `NotSent { NoPersistence }` is.
- **Never diverge:**
  - followers write through a shared store: Firestore, Replicache, Dexie, RxDB;
  - one owner serves every tab: PowerSync, PGlite, Notion;
  - merge: CRDT libraries only.
- **Last write wins** (the overwrite D50 stops): TanStack Query persist, Apollo.

## Options the proposal should add

- **Q1 E, restore memory read-only at a Second's boot** (proposed). A Second reads the store without claiming it and
  starts persisted identities from the saved memory, with no lanes and no owed endings, so nothing is delivered
  twice. A Second then shows the user's data instead of Fresh state. At takeover it differs only by what it did
  since its boot, which shrinks issues 2 and 3. Cost: a non-claiming `Store.read`, and a memory-only restore path in
  the core.
- **Q2 D, the newest open steals** (proposed). A page opens with `steal: true` (Web Locks), so the tab the user just
  opened or reloaded always owns. This is the same rule as D50's no-lock fallback ("the last opener owns"). The old
  owner is fenced by D50 and queues as a Second (Q5). Cost: a running tab loses persistence when another opens, and
  its next commits end `NotSent { NoPersistence }`. This fixes issue 2, but moves the Story 2 window into every open.
- **Q5 C, re-queue with Attempt dedupe** (proposed): Q5 A plus "a restored owed ending for an Attempt this Runtime
  already ended is dropped, and its known ending is saved". It fixes issue 1.
- **A shared owner, as PowerSync, Notion and PGlite do,** removes divergence altogether. It is step 2, which
  @plan.FlowState excludes. Listed only so the cost of the exclusion is explicit: Q1's whole replacement problem
  exists because a Second can't write.

## Notes

Four Haiku sidecars (effort high), each finding checked by the reviewer:

- Code claims, 15 findings:
  - accepted after reading the lines: the decline, `saveEntry`, `mint`, `noPersistence`, the restored endings, the
    Story words, the fixture, the quiescence and gap findings;
  - **changed**: `Store`, `loadAll` and `navigator.locks` are correct at HEAD and stale only against the builder's
    uncommitted T135 work;
  - the "`saveWork` ungated" doubt was **rejected**: `saveWork` checks `persisted` (persist.ts, line 357).
- Adversary, 12 findings:
  - accepted: ping-pong (issue 1), quiescence (issue 5), context wiring (issue 4), the failed load (issue 8), the
    no-queue fake (issue 9), no double nudge;
  - **changed**: uses are dropped only if adopt reuses dispose (issue 4); "resurrection" re-saves a live identity,
    not the forgotten data (issue 6); the frozen owner is a Chrome freeze gap, verified in Chrome's lifecycle guide
    (issue 7); the reload finding became issue 2 after tracing the grant order;
  - bfcache restore is O7's unbuilt `pageshow` reload, logged under issue 9.
- Prior art A (Firestore, Replicache and Zero, PowerSync, PGlite): Firestore's lease and view re-sync **accepted**
  after reading the constants and the `syncEngineApplyPrimaryState` comment; Replicache, Zero, PowerSync and PGlite
  **accepted** as summarised; the unverified items (Zero writes, PGlite rollback, ElectricSQL) are not used.
- Prior art B: RxDB's queued lock **accepted** (source read); Notion **accepted** (post read); TanStack DB
  **accepted** (source read: non-leader mutations take the non-persistent path); Dexie, TanStack Query, Apollo, Yjs
  and Automerge **accepted** as summarised; urql was unverified and is **rejected**.
