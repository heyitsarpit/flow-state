---
proposal entity-gaps-review
status superseded 2026-11-28 [@proposal.entity-store-redesign]
    proposed 2026-11-28
description Review of @proposal.entity-gaps: verdicts on Q1-Q7, 3 root conflations, blockers, and 5 missed drifts.
---
# Entity gaps review (proposed)

**Bottom line:** the direction is mostly sound (`C1` stays intact; dependent creates stay in machines; anchored pairs
stay a pattern), but the proposal is **not ready to build as written**. Three structural conflations in the current
core/proposal drive most of the bugs across Gaps 1–5: (1) Drift 5 (`Entry.data` keeping raw `output` JSON) breaks Gaps
2, 4 and 5 together; (2) `Entry.staleAt` overloads in-flight abort (`Behind`) with freshness (`!freshAt`), causing
`.staleOnChange()` to silently discard in-flight search responses; and (3) global `Tombstone` overloads server delete
with permission revocation (`Forbidden`), while whole-row clearing breaks `I5` across reload. Verdicts: Q1 modified B,
Q2 A after fixes, Q3 A after fixes, Q4 A after core race fix, Q5 A after pagination fixes, Q6 split B, Q7 modified A.
Reviewed at `dfc740b10` against the working tree (Neon lead + 4 Hydrogen sidecars). Nothing here is decided.

**Read first:** @proposal.entity-gaps, @spec.EntityStore, @plan.EntityDomains, @spec.Records.

## Three holistic root causes

1. **Drift 5 (`I1` vs `Entry.data` raw output) is the shared root cause behind Gaps 2, 4 and 5.**
   Re-running `read.records.run({ output, input })` on cached outputs
   (`code:packages/flow-state-v3/src/core/entity-store-context.ts`, lines 75–87;
   `code:packages/flow-state-v3/src/core/entity-repairs.ts`, lines 120–128;
   `code:packages/flow-state-v3/src/core/entity-pages.ts`, lines 158–167) lets stale `carried` lines linger on deleted
   `.one` orders, collapses `.list.gone` `answerView` to `undefined`, leaves orphaned pages `2..P` pinning revoked
   items in GC, prevents landing-order `PageOverlap` tracking, and creates an `O(K * E * R)` extraction cliff.
   Materializing normalized entity-key lists + explicit `Empty`/`Gone` answer state + monotonic landing sequence solves
   Gaps 2, 4 and 5 together instead of patching each one separately.
2. **`Entry.staleAt` overloads in-flight abort (`Behind`) with data freshness (`!freshAt`).**
   Gap 1C relies on `markStale` (`code:packages/flow-state-v3/src/core/entry-writes.ts`, lines 243–249) moving
   `staleAt` while `Running`, which routes settlement to `settled.Behind` (`ReadReplaced`,
   `code:packages/flow-state-v3/src/core/entries.ts`, lines 317–326) and silently throws away the in-flight search
   response. Split `invalidatedAt` (triggers `Behind` on invalidate/repair) from `staleAfter` (freshness only).
3. **`Tombstone` overloads server delete with permission revocation, and whole-row clearing breaks `I5` on reload.**
   `.one.gone("Forbidden")` writes a runtime-wide `Tombstone` that hides the record as `EntityDeleted` from every list
   and summary view. Meanwhile `savedEntityText` (`code:packages/flow-state-v3/src/core/entity-record.ts`, line 317)
   drops `undefined` fields so stale v1 reads resurrect revoked optional fields after reload
   (`code:packages/flow-state-v3/src/core/entity-judge.ts`, line 118), and `Entity.pick` / `ContractFace.output` do not
   exist yet to distinguish whole rows from partial summaries (`authors`).

## Verdicts per question

- **Q1 (`serverMatches`): modified B.** Require `fields` on `serverMatches(input, fields)` accepting
  `FieldRef | ReadonlyArray<FieldRef>` (matching `ticket.domain.ts:62` and `[record.title]`), allowing explicit `[]`
  for actor/token-only rules without warning, and rejecting `version` fields (`VersionInFilter`).
- **Q2 (`.staleOnChange()` vs `repairGap`): agree with A after fixes.** Build `.staleOnChange()` once `staleAfter`
  is split from `invalidatedAt` and chain `stale` is computed cleanly; defer `repairGap` until measured on a bench.
- **Q3 (`.carries`): agree with A after fixes.** Keep explicit `.carries` on reads and writes, after resolving partial
  projection `version` loops, `readSettled` self-repair, `serverRanked` keying, `ReadList.unordered()`, and
  `write.entities` / `carriedBy` unioning.
- **Q4 (dependent creates): agree with A after fixes.** Keep dependent creates in machines with no new domain word,
  after fixing the `affectsEntry` `Running` `entry.data = None` core race and `OrderForm` failure/persistence bugs.
- **Q5 (large lists): agree with A after pagination fixes.** Keep anchored pair as a pattern and defer `{ keep: n }`
  windowing to a bench, after fixing `O.x.more` unholding middle pages, non-atomic `RepairChainTable`, and
  `PageOverlap` `R13` / landing-order / empty-page sort bugs.
- **Q6 (permissions leave / `.gone`): split B.** Accept `.gone(tag | NonEmptyArray<tag>)` on `.one` and `.list` (not
  `.derivedFrom`; refuse duplicate `.gone()`), fix `.list.gone` `ForcedRepair` hang + pages `2..P` leak + `pageSettled`
  failures, reject global `Tombstone` for `.one.gone("Forbidden")` on shared entities, and hold whole-row read clearing
  until `Entity.pick`, `ContractFace.output` and `SavedField` absent-field persistence exist.
- **Q7 (`confirms` & `alsoChanges`): modified A.** Fix `confirms` (`entity-store.ts:199-203` silently drops
  non-`Delete`) and settle confirmed fields before `settleClaim`/`quietCarried`; settle `alsoChanges` separately.

## Ranked blockers by gap

### Gap 1: Repair cost for search
1. **`.staleOnChange()` discards `Running` responses** (`entry-writes.ts:243-249`, `entry-view.ts:247-251`,
   `entries.ts:317-326`): moving `staleAt` routes settlement to `settled.Behind` (`ReadReplaced`), skipping
   `readSettled`/`confirmed`/`show` and leaving `entry.data = None` or looping. Split `invalidatedAt` vs `staleAfter`.
2. **`answerView` hardcodes `stale: false` and `markStale` skips snapshot diffing** (`entity-pages.ts:143-182`,
   `publication.ts:54-67`, `entry-placements.ts:210-213`): compute chain `stale` across all landed pages (with `now`
   when `staleTime` applies), bump a staleness revision visible to `publication.ts#reuse`, and clarify whether mounted
   `.staleOnChange()` subscribers stay stale until manual `O.x.refetch` vs auto-refetching at `staleTime`.
3. **`serverMatches` types & delete over-repair** (`domain-where.ts:141-143`, `entity-types.ts:74-76`,
   `entity-repairs.ts:62-68`): `serverMatches` takes `<A>(input: A)` without enforcing `InputRef`, `RecordRefs<F>`
   exposes `version` (`VersionInFilter` unchecked), `FieldRef` is top-level only (no nested paths), and deleting an
   unheld record (`holds === false`, `Maybe -> No`) sets `was !== now` and needlessly repairs `search`.

### Gap 2: Nested responses (`.carries` & `confirms`)
1. **Partial projections collide with whole-row clearing and missing `version`** (`domain-entries.ts:26-31`,
   `entity-version.ts:47`): `ContractFace` has no `output` Schema and `Entity.pick` does not exist; partial projections
   (`authors`) without `version` return `"Lower"` on every read, emitting `stale` + `repairHolding` loops.
2. **`readSettled` + `repairHolding` self-repair loop** (`entity-repairs.ts:217-239`, `entries.ts:294-305`): on refetch
   (`source.repair === false`) with a `ContestedField` or `Lower` version, `entry.data` still holds old output while
   `readSettled` runs, so `repairHolding` invalidates and restarts `source.answer` itself.
3. **Builder & lint breaks** (`domain-types.ts:147-151`, `vite.config.ts:244, 269-295`): proposal signature omits
   `orderBy` required at line 373; `{ where?, orderBy? }` hits `no-optional-domain-properties` unless allowlisted;
   `ReadList.unordered()` returns `DomainReadEntry` (breaking chaining); `.carries` must be excluded from
   `.derivedFrom`.
4. **`serverRanked` key collision & `.one` carried bugs** (`entity-record.ts:174`, `entity-judge.ts:392`,
   `entity-repairs.ts:82`, `entity-pages.ts:165`): key `serverRanked` by `(contract, part)`, evaluate `.one` carried
   parts by `{ where?, orderBy? }`, and clear carried holds/views when `.one` is deleted or `.gone`.
5. **`write.entities`, `carriedBy`, `confirms`, and `AnswerView` bugs** (`domain.ts:94`, `entity-store.ts:170-248`,
   `domain-types.ts:457-487`, `entity-pages.ts:158-179`): include `carries`/`predicts`/`confirms` in `write.entities`
   (or boot drops restored claims); union `carriedBy` fields across parts instead of overwriting; run `confirms` before
   `settleClaim`/`quietCarried`; deduplicate carried records across `pagedBy` pages without triggering full 20-page
   rebuilds for display-only parts; allow self-referential `Entity` (`Comment.replies`) once field sets union cleanly.

### Gap 3: Dependent creates (`OrderForm`)
1. **Core race: `affectsEntry` skips `Running` entries with `entry.data = None`** (`entity-repairs.ts:119-129`,
   `entries.ts:302-307`): subscribing `lines` and committing `addLines` in the same turn lets the initial `[]` land as
   fresh, so `memory.drafts` never retires. Evaluate `delta.after` against `read.where` for `Running` `data: None`
   entries when `write.started > read.asked` and invalidate on `"Yes" | "Maybe"`.
2. **`OrderForm` fixture bugs** (@proposal.entity-gaps, lines 578–610; `lane-moves.ts:454`, `tx.ts:444-445`):
   `CREATING`/`ADDING` omit `failure:` endings (permanent failure vacates the lane and traps `OrderForm` with an
   orphaned `Order` and colliding static `clientId`); local `createActor` never persists across tab reload (needs
   `ensureActor`).

### Gap 4: Large lists
1. **`O.x.more` unholds prior pages to GC** (`entry-slots.ts:167`, `entity-pages.ts:91-95`): calling `more` unholds
   Page `i-1`, so after `gcTime` Pages `2..19` collect and `pagesOf` silently truncates at Page 1. Keep loaded chain
   pages held while Page 1 is placed.
2. **Non-atomic paged `RepairChainTable`** (`entries.ts:302-307`, `entity-repairs.ts:359-361`): Page 1 publishes before
   Page 2 finishes rebuilding, contradicting @spec.EntityStore line 432.
3. **`PageOverlap` & comparator bugs** (`entity-pages.ts:32-44, 143-182`, `entry-view.ts:96`): passive `answerView`
   cannot emit `PageOverlap` (`R13` — emit at `readLanded`/`pageSettled`); add monotonic `landedSeq`
   (`tx.mintPosition()`) on `Entry.data`; empty deduplicated pages break `views.toSorted` and `compareTerm` omits
   `boolean`. Also note `Date` ms ties return `"Maybe"` (`entity-eval.ts:76`) and client-clock `asOf` causes skew
   repairs.

### Gap 5: Permissions `"leave"` (`.gone` & whole-row clearing)
1. **Whole-row clearing violates `I5` on reload & misses `ABSENT -> undefined` deltas** (`entity-record.ts:317`,
   `entity-boot.ts:131`, `entity-judge.ts:118, 180`): `savedEntityText` omits `undefined` fields, letting stale v1
   frames resurrect cleared fields after reload; `judgeFields` misses `ABSENT -> undefined` deltas; `Entity.pick` and
   `ContractFace.output` do not exist yet.
2. **`.list.gone` hangs `ForcedRepair`, leaks pages `2..P`, and ignores `pageSettled` failures**
   (`entity-store.ts:135-145`, `entries.ts:308-315`, `entity-pages.ts:156`, `entity-repairs.ts:363`): if `.list.gone`
   returns `true` without settling `asked.records`, `world.forced` stays `Asking` forever; `entry.data = None` makes
   `answerView` return `undefined` instead of empty `{ pages: [] }`; clearing Page 1 leaks Pages `2..P` in
   `answersHolding`; `pageSettled` skips `readFailed` on mid-chain failure; `.gone` leaks onto `.derivedFrom` and
   silently overwrites on repeat calls.
3. **`.one.gone("Forbidden")` poisons unrelated views** (`entity-judge.ts:430`, `entity-view.ts:335-336`): global
   position `Tombstone` hides the record as `EntityDeleted` across all lists/summaries and rejects in-flight re-grant
   reads (`resurrects`, `entity-judge.ts:143`).

### Sync engine seam
- `stream-deliver.ts:325-327, 362` still emits `DeliverStoreBatch` without calling `listen.frame` and writes bookmarks
  on actor domain listens.
- `listenFrame` (`O(K * E * R)`), `stepEnds` (`O(E * R)`), and `listenGap` (`O(N^2)`) need batching and key indexing
  before 1,000+ row sync adapters plug in.

## Verification of the 6 drifts + 5 missed drifts

All 6 drifts listed in @proposal.entity-gaps are confirmed (minor line correction: `ticket.domain.ts:62`, not `63`;
Drift 5 also conflicts with @spec.Records lines 781–783 and @spec.EntityStore line 925 requiring `{ data, at }` in
`SavedEntry`). Five additional codebase drifts were found:

1. **`disposeEntityStore` does not exist** (`disposal.ts:38-97`, `step.ts:111-119`), contradicting @proposal.entity-gaps
   line 839 and @spec.EntityStore lines 565–573.
2. **`fixtures/chat/machines/thread.ts:309-313` already drops `pending` on `Sent`**, contradicting @proposal.entity-gaps
   lines 433–435 and 616.
3. **CLI `flow explain` & `flow trace --issues` omit entities** (`explain.ts:213-277`, `trace-filters.ts:5-44`):
   `explain` has zero domain output, and `trace-filters.ts` hides all 8 existing `Evidence` entity events.
4. **Type & builder drifts** (`entity.ts:216-288`, `domain-entries.ts:231`, `domain-types.ts:483-487`): `Entity.pick`
   and `Entity.fields` do not exist; `derivedFrom` requires `fields` instead of `fields?`; `EntityRecordOfEntry` types
   `.get` elements as `RecordOf<E>` instead of `EntityView`.
5. **Unchecked `CHECKS` & stale `stream-deliver.ts`** (`domain.ts:201-217`, `domain-entries.ts:118`,
   `well-formed.ts:52-67`, `check.ts:125-142`): `GoneWithoutKey`, `VersionInFilter`, `DeleteVersionMissing`,
   `DuplicateEntityId`, `DuplicateDomainId`, and `DuplicateDomainOperation` are not enforced in inspected builders/app
   checks, and `ListenUnversionedWarn` is absent from `checks.ts` itself.

## Sidecar dispositions

- **Sidecar 1 (Correctness & Invariants):** 17/17 findings accepted after direct file:line verification; Drift 5
  extended with the @spec.Records lines 781–783 `SavedEntry` contradiction.
- **Sidecar 2 (API, Types & Static Graph):** All API/type/CLI findings accepted; narrowed broad "15 CHECKS
  unimplemented" claim to the inspected builder/check modules.
- **Sidecar 3 (Codebase Reality & 6 Drifts):** All 6 drift verifications, line corrections, and 5 missed drifts
  accepted; narrowed broad `CHECKS` count to inspected modules.
- **Sidecar 4 (Blind Adversarial & Big-O):** All cross-feature and complexity findings accepted; refined two nuances on
  `publication.ts#reuse` (`install` bumps `entityStore.rev`, so the bug hits `invalidate`/`markStale`/`staleTime`
  without `install`) and `setEntityStore` `touchedAll` (`O(A)` actors).
