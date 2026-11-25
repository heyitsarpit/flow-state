---
review host-a-close-review
status open 2026-11-25
description Close review of Host A: ISSUES at d5c6c7761; PASS at b8aeccb9f with four notes for T156.
---
# Close review of Host A (@task.V3.T135) at `d5c6c7761`

**Verdict: ISSUES.** Two findings block the slice. In real browsers, boot hangs when `navigator.locks.request`
rejects. The suite run exits non-zero because of an unhandled error that one Story's own listener throws. The
IndexedDB fence, several batches out under Host I8, the I15 and I17 fixes and both allowances hold. No Cause is lost
or doubled while the Runtime is disposed, but a cleanup failure waits for a `dispose()` that a closed tab never
runs (for the user's decision).

**How it ran.** Coverage run `nub run test:coverage`, alone: 28,158 passed, 60 failed, 1 unhandled error. The 60 are 58
rows of @task.V3.T154 (`tests/cli/*`, `src/catalog.test.ts`, walk, silent-drops, construction-value), profiles (decided
by the user) and the fan-out row (finding 4). Stress: every `*.stress.test.ts` in shards of five, 4 workers, 10-minute
cap (264 passed in 7 shards, none red). Planted faults by name (7 of 7 caught by their targets: store-ignores-fence,
idb-unfenced-write, capture-while-owed, hidden-death-skips-pagehide, marks-not-recarried, pagehide-skips-backoff,
second-loads). No sidecars ran: my sidecar launches were declined in this session, so I did the coverage reading, flip
A, the blind pass and the cohesion pass myself.

## 1. Blocking

1. **A browser that rejects `navigator.locks.request` hangs boot.** `src/host/platform/browser.ts:56` calls
   `void globalThis.navigator.locks.request(...)` inside `Effect.callback`. A rejected request resumes nothing, so
   the scope's claim never answers and the Runtime never boots. The Web Locks API rejects with `SecurityError` in an
   opaque origin (a sandboxed iframe without `allow-same-origin`) and with `InvalidStateError` in a document that is
   not fully active. Origin: Flow's code. Fix: fail or fall back (the fence decides, as with no `navigator.locks`).
   Missed because Node runs `Fake.locks` and the browser tier never runs in an opaque origin; lines 56-66 are
   uncovered. Owner: @task.V3.T112.
2. **The suite fails on an unhandled error.** `tests/host/publication.test.ts:129` ("on a page with no
   reportError") makes a listener throw. The report escapes as an uncaught `FlowError: Defect: a listener of
   subscribe threw` (`publication.ts:140` from `final`). Vitest reports it as an unhandled error and the run exits
   1 even when every row passes. It reproduces with the file alone. Origin: the test (it reads no report; the host
   sink in Node throws, as designed). Fix: the test gives the Runtime a report it records and asserts on.
   Missed because the hand-over counted failed rows, not the run's errors. Owner: @task.V3.T156.

## 2. Fix round (not blocking)

3. **Untested paths in the slice's own code** (coverage, verified by reading):
   - `driver.ts:121-122`: a hide that serves owed mail synchronously before its capture (Host R1) never runs. Reach
     it with session's 150-avatar sign-in and a `hide()` in the same step, so mail is still owed after one drain.
     T156.
   - `publication.ts:252-257`: `subscribe`'s stop is never called, yet the binding calls it on every render.
     Needed: a row where a stopped listener is not told and the last stop clears the actor's entry. T156.
   - `close.ts:309-331`: the overdue close's trace records (a hung store at `dispose`, traced). T156.
   - Defect-only or unreachable: `edge.ts:177` (a store write that dies); `indexeddb.ts:131` (no answer) and
     `:360` (a use before any claim); `disposal.ts:46-51` (lives with nothing awaited).
4. **The fan-out row flakes under load.** `tests/host/publication.test.ts:94` waits five 1 ms ticks before it
   reads `before`. In the coverage run the restore of 150 avatars had not settled, so a later start publication
   told the first listener (131 unchanged). It passes alone with coverage on. Origin: the test's timing. Fix: wait
   until every avatar's snapshot is started. T156.
5. **The IndexedDB fence is right; its concurrent case is not tested.** Add-then-delete of the next claim's marker
   aborts the whole transaction with `ConstraintError` once a later build loaded, and readwrite transactions on one
   store run in creation order, so a stale write is refused wherever it falls. But:
   - The stand-in (`tests/host/indexeddb-epoch.test.ts:67-101`) copies the records at each transaction's creation and
     replaces them all at its completion. Two overlapping transactions lose one's writes, where real IndexedDB runs
     the second after the first.
   - The contract's "a batch the earlier build issued before the later build's load" (`store-contract.ts:262-271`)
     awaits the write before the load, so the overlap is not run on any store.
   Fix: a contract case with the write forked and the load started before it answers, and a stand-in that runs
   overlapping readwrite transactions one after another. T112.
6. **The tab table has two statements.** `tests/rules/sweep.ts:284` (`PAGE_MOVES`) restates `run.ts:421`
   (`TABS`) for hide, show, freeze and resume, so a change to one misses the other. Derive it from `TABS`. T112.
7. **Quarantine leftovers.**
   - The catalog still lists `CleanupFailed` reason `Quarantined` (`core/catalog.ts:144`) and its message
     (`messages.ts:155`, "disposeActor on this ref lifts the quarantine"), and nothing raises them.
   - Titles still name a quarantine, and the second row now tests nothing an ensure could change:
     `cleanups.test.ts:548`, `:569` and `:714` ("reported by every ensure ... while it is held", with
     `ensureReports` returning `[]`), `close.test.ts:463`.
   Route with the user's R23 decision. T156.
8. **Public type change for the user's read.** `NotSentWhy` gains `NoPersistence` (`core/cells.ts:42`). A
   contract's `notSent` mapper (`contract.ts:127`) now types a value the Runtime already sent at commit time
   (`lanes.ts:217`). It is a correction, but a public one, and no type pin covers it. T112.

## 3. Judgement calls

- **The fence by add-then-delete marker:** sound (finding 5 for its tests). `abort()` after `commit()` throws, so
  read-then-abort could not work. Strict durability is asked on every readwrite transaction.
- **Several batches out, with Host I8 in place of the one-out rule:** I8 (in-order answers) together with R16's
  re-carried marks (`edge-table.ts:111-128`: each batch carries the flying batches' marks) gives a committed prefix.
  A refused head's keys land with the later batch, and no later batch lands before an earlier one. In-order answers
  alone would not be enough. The rule's change (`tests/rules/batches.ts`) moved for the right reason. The old
  `WriteAhead I23` text still says "one batch out", but that Spec is superseded, so the code wins.
- **The deleted quarantine and Actors R23:** under the ruling, every failure goes to `dispose`'s `CleanupFailed`
  once, or to the host's report once after `dispose` stops waiting. Shown by `cleanups.test.ts:714` (120 orders,
  each failure exactly once, never by an ensure, never in the report), `:350` (late failure to the report once) and
  `:183` (Runtime disposal). Nothing is doubled. Lost in practice, for the user: a page that closes without
  `dispose()` never reports a disposed actor's cleanup failure, which an ensure used to report. The path was already
  dead since `55c51bc49`, before this slice.
- **The two allowances:** both sound. `shownAfterReload` (`tests/rules/sweep.ts:296`) keeps a later page word only
  where it moves the reloaded (Shown) page's life. The `NotHolder` skip (`tests/rules/sweep.ts:27`) holds because a
  reload takes the lock again, so the fork's script is invalid, not the app. Neither hides a runtime fault: each
  skips only a script fault.
- **I15 and I17 fixes:** right. A head promoted after the store was lost ends `NotSent NoPersistence` with its queue
  (`lane-moves.ts:158-165`), as a commit-time decline does. An instance lane re-owned at start keeps its Scope
  owner, so it saves under its subject. Each has a red-first row and a fault caught.
- **Seams between T112 and T156:** the store's `closed` and `fenced` reach the edge as refusals, then go to
  `Closed` and the core's `StoreLost` (Open and Disposing only, as with every answer). Second boots with the edge
  `Closed`. No state has two writers across the seam.
- **Hygiene:** no outside imports, no temporary names in the slice's diff, and nothing re-creates an Effect feature.
  The `new Promise` in `browser.ts` is the Web Locks API's own hold.
- **Fixtures:** the tab Stories are registered in the shop, transfers and session manifests (`stories/tabs.ts`),
  and the `pending/` folders are gone.

## 4. Rows and faults the user's two decisions need

- **One waiting batch behind a hung one, each later capture replacing it:**
  - edge-table rows for wake and accept in `Out` with a batch already waiting behind (it is replaced, never a
    third);
  - a Story with lanes seed 29's shape (a hung head, many passed `at`s), asserting at most two batches per open
    and the replacement carrying every earlier mark (I28);
  - a `pagehide` row in which the one waiting batch issues and takes the fate;
  - faults `behind-unbounded` and `replacement-drops-marks`;
  - lanes seed 29 re-run under `FLOW_SEEDS`, which ran out of memory before.

  Root cause of both open items: `edge-table.ts:305-307` issues behind flying on every passed `at`, and each issue
  re-carries every flying mark, so bytes grow with the square of the hang.
- **The refusal floor counts answered batches:** `profiles.test.ts:260` reads only batches the store answered, and
  a fault (a generator that draws no refusal) shows the floor still fails.

## 5. Re-review of the fix round (`afa91f7d2`, `3c0dc543e`, `b8aeccb9f`)

**Verdict: PASS.** Both blockers are fixed. The user's two decisions are built, each with a fault caught. Stress is
green: 264 passed in 7 shards, 4 workers, 10-minute cap. The six new faults are each caught by their targets
(`hide-skips-owed-mail`, `stopped-listener-told`, `locks-rejection-hangs`, `stress-draws-no-refusal`,
`behind-unbounded`, `replacement-drops-marks`). Four notes go to @task.V3.T156; none blocks. Two Haiku sidecars ran
this time (blind on the coalescing rule, cohesion), at effort high.

- Blocker 1: a rejected `navigator.locks.request` now claims as with no locks (`browser.ts:66`), and
  `browser.test.ts:53` shows it. `locks-rejection-hangs` is caught.
- Blocker 2: the listener test records its report. The escape did not reproduce in 3 runs of the file alone
  (12 passed each, no unhandled error), and the fan-out row passed in each.
- Coalescing (Host R16): `issueBehind` keeps one batch behind a flying head and replaces it with the marks carried.
  A `pagehide` issues past the bound, which is the orchestrator's call. The refusal floor reads answered batches and
  fails under `stress-draws-no-refusal`.
- Every item of sections 2 and 4 is resolved: coverage paths with rows, the flake, the fence's overlap case and the
  stand-in, `pageMove` reading `TABS`, the quarantine reason, the type pin.
- Forged ids moved to an all-`f` seed, which no Story mint can reach because a Story's seed always holds a `:`.
  The run rule `3c0dc543e` judges an Attempt the run never minted, in a run that put text, as possibly sent
  (Records R20). It is a narrow loosening, kept.

Notes for @task.V3.T156:

1. `NotSentWhy` (`core/cells.ts:42`) still omits `Restored`, but a restored queued commit reaches the `notSent`
   mapper with `why: "Restored"` (`admit-work.ts:176-180`, `serve.ts:86`; `tests/restore/restore.test.ts:74`). The
   pin `contract-endings.test-d.ts:170` says "and no other". A user's exhaustive match then has no case for a real
   value. Derive the union from `Decline`, or exclude `Restored` with a reason.
2. No edge row has two batches flying and one waiting at a `pagehide` (`edge-table.ts:356-364`), so the "one beyond
   the bound" call is untested.
3. A refused head that carried only tickets, with another batch still flying, leaves an empty `Waiting`
   (`edge-table.ts:225`, `waitingIn(out, { again: [] })`). The next wake issues a batch with nothing in it.
4. Wording left over from the quarantine: `close.ts:246`, `tests/shop/cleanups.test.ts:14`, and Operations Q14,
   which cites `driver.ts:81`. Also a comment line over 120 characters in `fixtures/transfers/stories/samples.ts`.

Sidecar log:

- Blind: changed into notes 2 and 3. Rejected:
  - a hidden refusal with others flying (they carry the head's marks);
  - Backoff marks lost at a frozen death (I29: a frozen page runs nothing);
  - close dropping waiting marks (the close row as written);
  - flying tickets false at a death (the dead page is never answered, R5);
  - the Spec's two texts on accepting Now in `Out` (older than the slice).
- Cohesion: accepted 1 and 4. Rejected a third copy of the tab table: `tabs.test.ts` holds the expected rows,
  which a test should. Noted only: the hand-listed page words at `run.ts:499` and `sweep.ts:284`, and three
  stored-put scans in the run rules.
