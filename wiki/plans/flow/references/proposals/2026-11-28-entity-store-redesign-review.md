---
proposal entity-store-redesign-review
status superseded 2026-11-28 [@proposal.entity-store-redesign]
    proposed 2026-11-28
description Review of @proposal.entity-store-redesign: NOT READY; six table and ownership blockers, all small fixes.
---
# Entity store redesign review (proposed)

**Verdict: NOT READY** to become requirements. The three root changes are sound and the ledger is complete, but six
cells would lose or invent an ending, or leave a state with two owners or none. Each fix is a row or an owner, not a
redesign. Fix them in a new revision of the proposal and it is ready.

Read first: @proposal.entity-store-redesign; @spec.EntityStore (`RepairChainTable`, `ContestTable`); @plan.EntityDomains
O4 ("Repair re-fetches from page one up to the loaded count").

## Blockers (ranked)

1. **A chain-level `.gone`/`.denied` has no ask guard in `Landed`** (`AnswerTable` rows "`more` page fails with a
   `.gone`/`.denied` tag", "a `.gone` tag", "a `.denied` tag"; `RepairChainTable` "a page answers `.gone`/`.denied`").
   Rows 180-181 guard `Gone`/`Denied` by `at`; the `Landed` rows do not, and "one request per entry" orders only one
   entry, not a chain's several. Case: `more` page 3 asked at 15 while access is briefly revoked; a machine refetch of
   page 1 asked at 20 lands 200 at 21 (`Landed`, fresh); page 3's 403 lands at 22. As written: the whole chain is
   `Denied { at: 15 }`, every key unheld, holders marked stale, and nothing asks again (the anchor is `At`, fresh;
   `Denied` holds nothing). Correct: the older refusal is dropped (records judged only) and the list stays. Fix: a tag
   asked before the chain's newest landed page-1 ask changes nothing; the same guard for a rebuild page's tag.

2. **`Gone`/`Denied { at }` is a position, and positions restart on boot** (`SavedAnswer.at`; "`Gone`/`Denied` restore
   as they were"). `world.counter` starts at 0 (`code:packages/flow-state-v3/src/core/world.ts`, line 643; minted in
   `tx.ts` line 273) and restored records get position 0 (`entity-boot.ts` lines 78, 102). `SavedAnswer.at` is one
   field with no stated unit, while today's `SavedEntry.at` is clock time (`entry-view.ts` line 327). Case: `Denied`
   at position 500 is saved; reload; access is re-granted; page 1 asked at position 3 lands 200. As written: row 181
   ("asked at or before `at`") keeps `Denied` until 500 positions pass. Correct: `Landed`. Fix: restore `Gone`/`Denied`
   with `at` below any new ask, and name `SavedAnswer.at` as the clock time freshness needs (or drop it).

3. **A paged chain's `more` across a rebuild, and its page-1 refetch, have no correct cell.** (a) `RepairChainTable`
   rebuilds pages 1..P, P the loaded count at start (Plan O4). A `more` asked before the repair started lands during
   it: `AnswerTable` "`more` lands page k+1" appends it to live `pages`, then the swap writes `pages = rebuild.pages`.
   As written: the page the user asked for vanishes with no `ReadReplaced` and no re-ask. (b) "refetch of page 1 lands"
   covers unpaged answers only; a paged chain's page-1 refetch outside a repair (invalidate, `O.x.refetch`, a placement
   after staleTime) has no row: dropping pages 2..P loses the user's scroll, keeping them under old cursors can double
   or skip records. Fix: P is the live count at swap (a page landing mid-run extends the run), and a paged page-1
   refetch is a rebuild through `RepairChainTable`.

4. **`RepairChainTable` has two owners and one fact with no home.** Its idle/Running/trailing state sits in
   `entity-repairs.ts` and `Answer.rebuild` in `entity-answers.ts`; Running holds exactly when `rebuild` is some, so
   one fact is stored twice and the swap, fail and leave rows each write both modules: an implicit state machine
   across two files. The view's "its last rebuild failed" (sections "The answer", `FreshnessTable` notes) has no
   writer: the fail row drops `rebuild`, and the failure sits in page k's entry `last`, not the anchor's. The fail row
   also drops the Spec's "then the trailing refetch if one is due" (@spec.EntityStore `RepairChainTable`). Fix: one
   owner keeps the run (state, trailing, buffer) and slots are a count over it; a failed rebuild sends `MarkStale` to
   the anchor so stale derives from `FreshnessTable` alone, then starts any due trailing run. `Rebuild.page` is
   `pages.length`; drop it.

5. **"A tombstone is held while a lookup asked before it is in flight" has no owner** (`ExistenceTable` last row,
   `HoldTable` owner list). A `Pending` answer holds nothing, the owner list names no in-flight request, and a list
   read can return the record as well as a `.one`. Case: `.one` c9 asked at 10 is held at the server; a versioned frame
   delete at 11 tombstones c9 at version 6; nothing else holds c9, so it is collected after `entityGcTime` (5 minutes,
   `defaults.ts` line 44); the lookup lands version 5. As written: no floor, c9 is Present again (I5, C1). Fix: name
   `entries.ts` as an owner that holds an entity's tombstones while any read of that entity asked before them runs.

6. **`.alsoChanges(Entity.fields(...))` writes marks and forced repairs with no row** (`ResponseKindTable` bullet;
   inventory "marks", "forced repairs", "record fields"). `unconfirmed` is a mark (`entity-types.ts` line 191) that
   clears only on guarded proof past `basedOn`; "one confirming read" names no carrier. Neither `MarkTable` nor
   `ForcedRepairTable` gains a row and neither writer list names `alsoChanges`. As written the builder picks: a mark
   with no `basedOn` never clears (the field shows unconfirmed and the record stays held for the session) or clears on
   any read asked before the write. Fix: on a success, a Quiet mark based on the write's position plus a forced repair
   under the existing carrier rows (no carrier: the mark stays, as today); add both rows.

## Non-blocking advice

- **`FreshnessTable`:** row "`Marked { since }` x data asked at `a <= since`" says installed, but when `Invalidate`
  wrote it, `since = invalidatedAt` and the request table says Behind. Add `a > invalidatedAt` to the row.
- **`AnswerTable` silent cells:** `Gone` x `.gone`, `Denied` x `.denied`, and any tag asked at or before `at` (say
  unchanged). `DisposalTable`: a landing, batch or lookup after `end()` is dropped. `ExistenceTable`: a versioned
  source past the floor but asked before the tombstone (version wins: Present).
- **`.gone` from page k > 1:** an expired cursor's 404 would mark the whole list `Gone`, which says the input names
  nothing. Consider: a tag on a `more` page is a page failure; only page 1 ends the chain.
- **Restore:** `SavedAnswer` has no `landedSeq`; say restore mints it in page order. Say which owner keeps page
  entries alive while the answer holds them, and which keeps the "placing actors" index publication reads.
- **`hr` example:** the viewer row bumps the version 5 -> 6. A real role projection keeps the version, so a downgrade
  is Equal with a differing value: a contest, the old salary shown until one repair settles it. Make the Story use
  one version so it proves the real path, and say the cost in the proposal.
- **Records:** `[decided: user 2026-11-27]` Q2 in @spec.EntityStore fixes `FORMAT = 9` and its merge list keeps
  `SavedEntry { data, at }`; the Plan and Spec edits list must amend both and tell the user the number moves.
  Migration misses `ENTITY_FORMAT` (`entity-record.ts` line 287), the pinned digest (`record-format.test.ts`) and
  `actor-record.test.ts` line 217. `domain-*.ts`, `entity.ts`, `entity-types.ts` live in `src/`, not `src/core/`;
  `trace-filters.ts` is in `src/host/`. A format 9 discard is buildable (`envelopeOf`, Records I15).
- **Owners vs Spec:** @spec.EntityStore owns `ContestTable` and `RepairChainTable` in `entity-store.ts`; the
  inventory moves them. Say so in the Spec edits.
- **Checks and bench:** `ListenUnversionedWarn`, `PageOverlap`, `MarkedStale`, `AnswerDenied`, `AnswerGone`,
  `InputDecodeFailed`, `ConfirmsPatch` are not in `CHECKS`/`CATALOG` today; mark them new. No `entities/*` bench
  exists, so the Complexity targets gate nothing until one is added; put it in Migration.
- **API:**
  - `serverMatches(input, fields)` must stay generic so `InputsOf` still feeds "every input appears"
    (`domain-where.ts` line 141).
  - Fields are refs in `serverMatches` but strings in `pick`, `unaffectedBy` and `derivedFrom`; pick one.
  - `Entity.fields` (an `alsoChanges` target) and `E.fields` in the signature are one word with two spellings, and
    `fields` also names the entity's schema; `E.all()`, `E.where` and `ReadList` are missing from "New public words".
  - `.gone`/`.denied` tags are `string`; type them from the contract's failure union so `"Forbiden"` fails.
  - `.carries` names are `string`; a literal type makes `carried.authors` typed.
  - A `.carries` `where` should only read the picked fields.
  - `Row` and `Pick<E>` in the signatures are undefined.
  - The kanban "After" drops `unaffectedBy` yet lists it as existing; say whether `.staleOnChange()` replaces it.
- **Testability:** every cell above is drivable with today's Fake words: `hold({ at })` and `release()` order a
  chain's entries, `late`, `advance`, `reload`, the stream fake's push, and pagehide. No new control is needed. Each
  blocker's fix needs one Story of its wrong ending: older refusal after newer page 1; re-grant after reload; `more`
  mid-rebuild; failed rebuild then trailing; collected tombstone with an old lookup; `alsoChanges` mark clears.

## Sidecar log

Four Haiku sidecars, read-only: blind tables (high), adversary on endings (high), API and types (medium), ledger and
feasibility (medium). Each finding was checked against the proposal, Spec and code.

- **Blind tables (17):** accepted 5. Landed tags unguarded -> B1; `more` mid-rebuild -> B3; failure drops trailing
  -> B4; `alsoChanges` has no row -> B6; Gone/Denied self cells -> advice. Changed 5: row 172 vs 175 is no conflict
  (175 is unpaged) but exposed the paged refetch hole -> B3; the overlaps in rows 224/225, Existence and Disposal ->
  advice. Rejected 7: Running x `MarkStale` is consistent (the request installs, freshness stays `Marked`); the
  heap queue and Forced/Mark/Contest/Listen rows exist in @spec.EntityStore; a restored `Absent` is a
  `ConfirmedField`, so it counts as confirmed; an unversioned delete is not lost on reload (saving none deletes the
  row, `entity-judge.ts` lines 62-65); the invariants live in the Spec.
- **Adversary (9):** accepted 3 -> B2, B1, B5. Advice 2: handler move and publication index; `landedSeq` not saved.
  Rejected 4: an unversioned delete across reload (as above); a restored `Absent` (as above); the Q9 trailing bound
  (the "Running (paged)" row applies to the trailing run too, so churn gets its own run); a park dropped at pageshow
  is the existing pagehide path, not this redesign.
- **API and types (20):** all advice; none loses an ending. Merged the overlaps into the API list. Rejected: `.gone`
  vs HTTP 410 naming (the Plan's word); the view's `state` key (one tagged field beats several booleans).
- **Ledger and feasibility (17):** coverage confirmed: every gaps-review root, blocker, Q verdict and drift, and all
  11 audit rows, map to an L row; 8 spot-checks match. Accepted as advice: user Q2 `FORMAT = 9` and the kept
  `SavedEntry`, `ENTITY_FORMAT`, pinned tests, wrong paths, unbuilt checks, no bench. Rejected: Specs lagging at
  `FORMAT = 8` and the colliding Q numbers (no effect on this design).
