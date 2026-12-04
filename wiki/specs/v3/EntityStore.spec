spec EntityStore
status        proposed
basis         Converged Rev 3 Spec resolving @task.V3.T24, @task.V3.T125 (H12), @task.V3.T126 (H8), @task.V3.T171
              (@proposal.entity-store-rev3), @task.V3.T172 displaced-settle, @spec.Hydration.R13, @spec.Host.R25,
              and Multi-Tab @proposal.multitab-coherent-handover, Q1-Q8 (2026-11-27 user, 2026-11-28 orchestrator)
              and Rev 3 design decisions (2026-12-01 design-lead); revisable when building shows wrong, logged in
              wiki/specs/specs.log.
location      packages/flow-state-v3/src
provides      entity, entity.pick, entity.where, entity.isDeleted, domain, read, write, listen, and, or, not, eq, oneOf,
              contains, between, overlaps, gt, gte, lt, lte, isNull, serverMatches, asc, desc, CacheKey, SavedEntity,
              SavedAnswer, SavedClaim, EntityRefRows, EntityPick, EntityView, AnswerView, DerivedAnswerView,
              EntityDeleted, PlacedReadHandle.clear, ReadHandle.clear, domainPropertyOptions, O.Domain.invalidateAll
derives_from  [
              @plan.EntityDomains.O1,
              @plan.EntityDomains.O2,
              @plan.EntityDomains.O3,
              @plan.EntityDomains.O4,
              @plan.EntityDomains.O5,
              @plan.Operations.O1,
              @plan.Persistence.O2,
              @plan.Persistence.O5,
              @plan.Persistence.O6,
              @plan.ServerRendering.O3,
              @plan.ServerRendering.O5,
              @plan.LazyFeatures.O2,
              @plan.LazyFeatures.O3,
              @plan.Testing.O6,
              @task.V3.T24,
              @task.V3.T125,
              @task.V3.T126,
              @task.V3.T171
              ]

requirements
    R1  Single confirmed base per record and normalized Answer views
        source  @plan.EntityDomains.O1, @plan.Operations.O1, @proposal.entity-store-rev3.
        must    **Normalized base & AnswerView** [decided: agent design-lead 2026-12-01] Why: duplicating row arrays
                inside cached reads caused field drift, circular anchor holds, and broken `Gone`/`Denied` freshness.
                Reverse: keep raw list blobs.
                One Runtime store holds at most one confirmed record state per `(entity, keyText)`, partitioned per
                non-primary-key field (`FieldValue` Value | Absent, `version?`, `foreignAt?`). Entity-backed reads 
                (`.one`
                and `.list`) expose `AnswerView<R, G, D>` (`Pending { stale: false, lastError? } | Landed { items,
                hasMore, stale, lastError? } | Gone { error: G, stale, lastError? } | Denied { error: D, stale,
                lastError? }`, breaking change from pre-Rev3 flat `pages`, with zero leaked stale `items?` on `Gone`),
                while `.derivedFrom` reads expose `DerivedAnswerView<V, G, D>` (`Pending { stale: false, lastError? } |
                Landed { value: V, stale, lastError? } | Gone { error: G, stale, lastError? } | Denied { error: D,
                stale, lastError? }`, carrying `OutputOf<Ct>` rather than empty `items: []`). Semantic `error: G | D`
                is the declared error-tag string literal union (persisted losslessly via `SavedAnswer.tag` ->
                `AnswerRecord.{ _tag, error }` across reload and `TabChannel`), whereas transient `lastError?: unknown`
                holds the in-memory runtime error across non-tag refetch/reload errors. Both hold ordered `EntityKey`
                parts, cursors, `landedAt`, `staleAfter`, transient `lastError?`, and secondary `more` holds (never
                holding anchor `pages[0]`!).
                `answer.stale` is derived purely from `(state, run._tag, staleAfter, now)`: `Pending` -> `false`; clean
                `Gone` / `Denied` -> `staleAfter = At(now + staleTime)` (`stale: false`); non-tag refetch error
                preserves stale `Landed`/`Gone`/`Denied` state with `lastError` set. Views join confirmed base
                (`FieldValue.Absent` omitted from `missing`, `contested` fields surfaced in `EntityView.contested`,
                deletions identified cleanly via `Entity.isDeleted(v)`) with live predictions.

    R2  Optimistic claims live solely in lane heads
        source  @plan.Persistence.O2, @task.V3.T126 (H8).
        must    Predicted field changes and deletes never persist in EntityStore records. Active claims live strictly
                inside their owning Head.claims (keys, kind, touched fields, optional basedOn; never predicted values).
                Deleting, cancelling, superseding, leaving, or forgetting a lane head removes all its claims in the
                same Tx step so no gone head ever strands an unconfirmed field, with one exception: a head released
                (a cancel's end, an ignored or bare unknown) while its forced repair runs
                **keeps claims until repair settles** [decided: agent requirements 2026-11-28]. Why: case: a lost
                `+5` on balance 100 (prediction 105) is released while the forced repair is out; clearing at once shows
                100, a value the server may have passed, then 105 when the repair lands; keeping the claim shows 105
                until the repair says which, as @plan.EntityDomains.O1 ("a release before the forced repair removes
                nothing"). Neither loses an ending; this one shows no value the store knows may be stale. Reverse:
                clear the claims at the release. Displaced attempts carry no claims.

    R3  Total reference table for entity records, answers, and claims
        source  @task.V3.T125 (H12), @plan.Persistence.O5, @proposal.entity-store-rev3.
        must    Every field and map of `CacheKey` (`Entity` Held/Tombstone at `FORMAT = 10` with `SavedEntityField`,
                `Answer` `SavedAnswer`, `Entry`) and `SavedClaim` (`kind`, `fields`, `basedOn` encoded via
                `meta.version` JSON codec preserving `Date`/`bigint`) maps to exactly one row in `EntityRefRows`
                across {doesNotRead, lacksName, recordLacks, notLoaded}, verified statically by type over `RefMapsOf`
                and dynamically by mutation over the format alphabet. Cache decode failures resolve strictly to
                `Discard` or `DroppedField` (`Dormant` in `world.dormantCache` when lazy unloaded, never deleted at
                `Boot`!). Empty `Held.fields` with all-optional `Absent` fields preserves presence cleanly (fixing false
                `EmptyHeld`). **Reported failures** [decided: agent orchestrator 2026-11-28] Why: one way to report
                `FieldDropped` / `EntityDiscarded`. Reverse: dedicated evidence tags.

    R4  Versioned tombstone guard, `.carries` `oldestRunning`, & single RuntimeDefaults GC
        source  @plan.EntityDomains.O1, @proposal.entity-store-rev3.
        must    Confirmed deletes on versioned entities persist `Tombstone { version }` until
                `RuntimeDefaults.entityGcTime` (default `5 minutes`, `300_000 ms`) while blocking stale reads or frames 
                at
                equal or lower version. Confirmed
                unversioned deletes leave volatile `Tombstone { version: None, pos }` (`pos = landedPos`) that blocks
                reads with `asked <= pos` (`entity-judge.ts:141-143`, stopping pre-land in-flight resurrection), stays
                held ONLY while `oldestRunning <= pos` across ALL active lookups (`entries`, `RepairChain` `k >= 2`, and
                `ForcedRepair` indexing both `read.entity.id` and `.carries` entities), live claims, marks, queues, or
                forced repairs (NEVER pinned forever past `entityGcTime` by ordinary `Landed` answers!). Held records
                and Tombstones persist no `at` clock (`Q1`); on boot/restore unheld records set `unheldSince := now`.

    R5  Cross-identity record queues and deterministic reload order
        source  @plan.EntityDomains.O1, @task.V3.T126 (H8).
        must    Predicting writes across actors serialize per target (entity, keyText) once heading their lane 
                (WaitRecord
                when behind slot 0; never while in lane.queue), acquiring multi-record queues atomically in canonical
                (entityId, keyText) order. Waiting heads in WaitRecord persist queued drafts without Head.claims
                (restoring NotSent { Restored }); only slot-0 Out (SavedHead.hold) or Held heads persist claims. On
                reload, restored Held claims sort deterministically by canonical identity key and coalesce one forced
                repair per target without losing per-Attempt uncertainty marks.

    R6  Pure frozen prediction overlay and basedOn rebase
        source  @plan.EntityDomains.O1.
        must    Prediction callbacks receive frozen base records and inputs, must be deterministic (verified twice when
                checkReplays is on), and replay in ascending mintSeq order over each new confirmed base. A never-sent
                WaitRecord head rebases each target's basedOn only when an earlier-minted same-base write succeeds
                monotonically without intervening base conflicts. Per-field throws or schema rejections become
                Uncomputed with PredictionFault fallback; top-level callback throws emit PredictionFault / Defect
                without overlay while preserving server write execution.

    R7  Three-valued filter evaluation and total key-ended order
        source  @plan.EntityDomains.O1.
        must    Filter evaluation answers Yes, No, or Maybe over declared AST combinators without scanning unrelated
                records. Ordering requires full primaryKey tie-breakers (allowing byCodeUnits on primaryKey tails only),
                forbids version fields, checks finite numbers, valid Dates, booleans, and key fields (forbidding
                non-PK strings), skips null/non-finite/Date ties silently, and downgrades confirmed ordering conflicts
                to server-ranked with HiddenOrder evidence. A list is ordered by `.orderBy`, unordered by
                `.unordered()`, and server-ranked otherwise (Q8).

    R8  Conservative, bounded, non-cascading repair, `.carries`, `.alsoChanges`, `.staleOnChange()`, `.denied`
        source  @plan.EntityDomains.O1, @plan.EntityDomains.O5, @proposal.entity-store-rev3.
        must    Base deltas match candidate active answers and trigger repair strictly per answer kind
                (one/unorderedList/orderedList/serverRankedList/derived/`.alsoChanges`), honoring `.staleOnChange()`
                (marks stale without background repair) and `.carries` normalized records. `RepairChainTable`
                `trailing` uses severity lattice (`Refetch > Repair > None`): explicit `Invalidate`/`O.x.refetch` bumps
                `minAsked`, promotes `Waiting("Repair")` immediately bypassing `repairSlots` (`4`), and aborts/clears
                active pre-invalidation `run.buf` buffers (`@spec.Operations.I7`, `@spec.Operations.I9`,
                `@spec.Operations.R4`). Rebuild pages `k >= 2` use private `StoreCall` (zero cascade I10; never
                sharing active `O.x.more`, keeping existing `Landed` `pages` untouched during rebuild) tagged with
                `chainGen` (dropping cross-chain stale `MoreLand` as `ReadReplaced`); landing `more` isolates
                `NonTagFailure` and `k >= 2` tag errors from `RepairChain.buf` and enforces `asked >= minAsked && asked
                >= pages[0].asked`; **`Gone`/`Denied` swaps out `Landed` to `Gone`/`Denied` strictly at `k === 1`**
                (clearing `heldMoreEntries` and stale `pages`, setting `lastError = None`), while at `k >= 2` (either
                `RepairChain` rebuild or user `O.x.more`) existing `Landed` pages remain intact with `staleAfter =
                Marked("error")` and `lastError = Some(err)` (`RepairChain` also aborts `buf` and resets `run = Idle`).
                `O.<Domain>.<entry>.clear` (`PlacedReadHandle.clear` & `ReadHandle.clear`, while `O.x.setData` & client
                `Domain.read.{add, remove}` are omitted) clears an answer locally; `ReservedDomainOperationName`
                reserves `invalidateAll` & `outcomes`; `Leave` with `holders === 0` ends `Running` cleanly, freeing its
                `repairSlots` slot. `NonTagFailure` preserves previous `Landed`/`Gone`/`Denied` state stale
                (`Marked("error")`) with transient `lastError` set. Cross-tab `BatchLanded` / `AnswerInvalidated` marks
                affected `Second` answers `Marked("peer")` across **all `Second` tabs (both visible and hidden)**, and
                ALL `Second` tabs suppress background `RepairHeap` while `Owner` exists.

    R9  Forced repair, `Confirming`, T172 `StillUnknown`, & Bug 5C carrier/queue fixes
        source  @plan.EntityDomains.O1, @proposal.entity-store-rev3.
        must    Unknown endings (`Unknown`, `StillUnknown`, `Cancelled` — including displaced settles, `BoundPassed`,
                and `forgottenAnswered` via `cells.ts` `delivered` `Move.Answer`, `@spec.Operations` T172 fix) retain
                `Held` marks, keep `world.displaced.values()` visible to `claimsOn` (reading `EntityMark.predicting` in
                `keptClaims`), `heldRecords`, and `echoed`, and call `marks.requestForced(ek)` BEFORE `queues.keep(head,
                isUnknown)` while passing `settled = !letGo && !settling` to `listen.unsent`. `world.confirming` runs
                orthogonally beside `world.forcedRepairs` (`RepairAsk`: `{ reason, status, heldStatus, heldAsks,
                heldSincePos, heldTriedCount, heldReask, askedAt }`, evaluating `asks < forcedRepairMaxAsks` (`3`)
                BEFORE incrementing so `1 -> 2 -> 3 -> Overdue` runs all 3 asks per `entity-marks.ts:262`, while
                upgrading `"Held"` <-> `"Confirming"` <-> `"Both"` cleanly without losing an overdue branch!) with
                separate `ConfirmingTracker` `{ status, sincePos, fields, asks, triedCount, inFlightAskPos, reask }`,
                sharing deduplicated asks: sequential `Entity.fields` writes reset `confirming.asks = 1` &
                `triedCount = 0`, require `inFlight.asked > sincePos`, advance `triedCount < carriers.length` across
                BOTH partial `Pick` and omitting carriers (moving to `Overdue` on exhaustion, never wiping fields or
                looping), keep `unconfirmed` across 500s (`asks < forcedRepairMaxAsks`, `3`), retry `Overdue` on
                `Input.ConnectionRestored` (`step.ts:289` routing to `store` too), and clear cleanly on `Tombstone`.
                `Delete` marks populate `fields = meta.valueFields`, `Patch` `quietCarried` clears only when
                `m.removal === false` (`entity-marks.ts:291`, keeping `base: number` on `EntityMark.Quiet` and
                clearing on `Tombstone` or read `>= base`), `carrierOf(ek)` extracts PK values from `EntityKey` when
                uncached (`noCarrier` keeps confirmed fields intact, sets unconfirmed, clears `predicting`, and calls
                `queues.releaseHeld(ek, attempt)`), and `settleForced` pops matching `Held` entries via
                `queues.releaseHeld(ek, attempt)` at ANY queue index (preventing BOTH `Bug 5C` `noCarrier` and
                eager+lazy `Adopt` `restoredHeld` deadlocks!).

    R10  Stream listen batches, unechoed doubt, consolidation, & pruning
        source  @plan.EntityDomains.O1, @proposal.entity-store-rev3.
        must    `listen(stream)` requires `delivers: "every"` (`StreamTarget.StoreListen`, zero bookmark). Enforces
                runtime version on `Entity.delta` (`VersionRequiredOnDelta`), drops failing batches cleanly
                (`InvalidUpdate + Defect`), consolidates same-batch frames (`Entity.delete(v)` supersedes prior
                deltas at `<= v`), scans `world.lanes` AND `world.displaced` for `unechoed` echo detection, tracks
                gaps (`Unproven | Lost | Reset | End | Release`), and prunes `ListenTable.delivered` on `CollectDue`.

    R11  Internal version comparator, SSR hydrate merge (@spec.Hydration.R13), and atomic lazy adoption
        source  @plan.EntityDomains.O3, @plan.ServerRendering.O3, @plan.ServerRendering.O5, @plan.LazyFeatures.O2,
                @plan.LazyFeatures.O3, @task.V3.T24, @proposal.entity-store-rev3.
        must    `compareEntityVersion(incoming, stored)` powers `@spec.Hydration.R13` `MergeTable` (greater wins, equal
                differing opens `ContestedField`, unversioned/client `Tombstone(version: None)` keeps client, live
                predictions replay cleanly over hydrated base, `sensitive` excluded cleanly). `Boot` retains unloaded
                lazy `entity/*` and `answer/*` bytes in `world.dormantCache` (discarding FORMAT 9 domain array `entry/*`
                blobs cleanly both at `Boot` and at lazy `Adopt`); `dormantClaims` mark loaded entities
                `uncertain: true` and prevent GC without entering `RecordQueue` or launching `ForcedRepair`; `Adopt`
                checks id/entity/`byKey` collisions atomically (`I15`) before installing `dormantCache`, running
                `incarnations.adopt` (`restoredHeld`), and merging `world.staged`.

    R12  Public types, zero-annotation inference, `.pick`/`.fields`/`.where`/`.denied`, and census compliance
        source  @task.V3.T24, @plan.EntityDomains.O1, @proposal.entity-store-rev3.
        must    `entity`, `entity.pick` (enforcing PK + version -> `EntityPick`), `entity.where` (`RecordRefs<F>`),
                `domain`, `Domain.outcomes` (omitted read/listen `value`/`success` default `Flow.ignore`), chainable
                `ReadList.unordered()`, `read.one(Entity | Pick, extractor?)`, `.carries`, `write.fields`, `.confirms`
                (`Entity.delete | Entity.delta | Entity.row`, never versioned `Entity.patch`), `.alsoChanges` (`E |
                EntityPick | E.where(...) | readEntry.where(partial)`), `.staleOnChange()`, `.denied`, plural `.gone`,
                2-arg `serverMatches(input, fields)` (`ServerMatchesReadsNothing` warn on 1-arg),
                `O.Domain.invalidateAll`, `AnswerView<R, G, D>` / `DerivedAnswerView<V, G, D>` (`Pending | Landed | 
                Gone |
                Denied`), `Entity.isDeleted(v)`, `DeleteInstruction<Id, HasVersion>` (predicts allows omitted version;
                `.confirms` and `listen.as` enforce `DeleteVersionMissing`), `CommitContextOf.basedOn` supporting 
                `number |
                Date | bigint`, and `EntityView` (`contested`, confirmed `Absent` omitted from `missing`) infer clean
                (`census.test-d.ts`).

    R13  Passive snapshots, `SnapshotDeps` O(affected + expired), `TabChannel` coherence, checkpoints, property audit
        source  @plan.EntityDomains.O2, @plan.EntityDomains.O4, @plan.Testing.O6, @spec.Host.R25.
        must    `Entity.get`, `Domain.entry.get`, `resource.get`, and `cp.entity` read passively (`entityReaderAt` with
                deterministic cut `now`, delegating `outside.entityReader` through `publication.ts`'s published `{
                world, at, cutSeq }` cell so un-republished / newly mounted readers see fresh state!) recording
                `(entities, answers, entries, earliestStaleAt)` into `SnapshotDeps` (`S27` state item of @spec.Host.R25,
                staging initial render with `renderCutVersion: publishedCut.cutSeq` until `useSyncExternalStore`
                subscribe mounts and rechecking on `cutSeq` / deadline drift, and synchronously committing on every
                active client `getSelected()` evaluation including `slicesEqual` bailouts, immediately scheduling
                `staleTimer` for `Input.StaleTick`; per active subscription token `subId` for imperative readers) so
                `tx.setEntityStore` updates `world.entityStore` (`EntityStoreState`) without setting `touchedAll = true`
                and `publication.ts` updates in `O(affected + expired)` at cut `now`. Across multi-tab scopes
                (@spec.Host.R7), claim-scoped `TabChannel` messages sync confirmed facts (`BatchLanded`,
                `AnswerInvalidated`, `WorkAdvisory` across visible & hidden `Second`), `SyncResponse`, and 
                `ReadObserved`
                (`Second` snapshots `{ ownerClaim, afterBatchSeq, afterInvalidationEpoch }` from its `TabChannel`
                cursor at `Ask` start and posts clean network reads `Second -> Owner`, validated by
                `msg.ownerClaim === currentClaim`, entity version, `ownerEntityTouchSeq[eid] <= afterBatchSeq`
                unconditionally across ALL `.list`/`.derivedFrom` and `.carries`/`.one.where` dependencies — whether
                `parts`/`.carries` is empty OR non-empty! — plus `ownerLastTouchSeq[ek] <= afterBatchSeq` across
                parts/`.carries`/exact `.byKey` PK and `world.entityStore.answerInvalidationEpoch` — NEVER comparing
                foreign tab's local `askedAtSeq` against `Owner`'s `world.counter`, and resetting
                `ownerLastTouchSeq` / `ownerEntityTouchSeq` / `answerInvalidationEpoch` on `Promote`/`StepDownSecond`
                claim bumps so pre-promote peer reads never race! — ignored for un-adopted entities, carrying
                `isPeerObserved: true` so peer reads never satisfy `Owner`
                `Confirming`/`ForcedRepair`/`UnechoedWrite`). `Input.StepDownSecond()` sets `bootClaim = Some(claim)`,
                releases `persisted(actor)` RAM `Held`/`WaitRecord` claims, queues, and marks cleanly into
                `remoteHeldKeys`, cancels active `RepairChain` rebuilds, clears persisted-actor `Held` `ForcedRepair`
                entries (keeping `Confirming` and `persist: false` entries paused until `Promote`), and gates
                `ForcedRepair`/`Confirming` to `"Owner" | "SingleTab"`; `Boot` / `SecondReadOnly` / `ScopeCleared` /
                `StepDownSecond` store `bootClaim` inside `world.entityStore` (`Source.Promote` reads `bootClaim`
                explicitly so Core compares `priorClaim > bootClaim || interveningClaimed` to drop `ramOnly*`), and
                `Promote` enqueues placed answers currently `Marked("peer") || Marked("resume")` (skipping
                `.staleOnChange()`) into `RepairHeap`.

    R14  Proportional runtime cost and single-pass memoization
        source  @plan.EntityDomains.O5.
        must    Record lookups, prediction projections, delta matching via nested equality-bucket Maps, heap-ordered
                repair scheduling, `O(affected)` `SnapshotDeps` notifications, single-Tx bulk install, and
                Actor/Snapshot memoization run without quadratic scans so unchanged cards keep referential identity.

    R15  Closed failure isolation on store defects
        source  @plan.EntityDomains.O1.
        must    Internal EntityStore invariants are defended structurally; any fatal store module failure marks the
                entity store disabled, declines subsequent domain writes entering queues as NotSent { ModuleDisabled }
                until reload, and preserves actor lane safety.

    R16  Step-12 fixture proof and unified catalog diagnostics
        source  @task.V3.T24.
        must    Every static check and runtime/evidence code derives strictly from CHECKS and CATALOG; step-12 domain
                features prove end-to-end across transfers, kanban (1,024 single-column cards, 8 boards), and chat.

open
    Q1  **No per-entity `gcTime` option or persisted `at` on entity records** [decided: user 2026-11-27]: keep 
        `Records.spec:420-421` `Held` and `Tombstone` free of persisted `at`, omit `gcTime` on `entity(...)`, and
        govern both unheld confirmed records and versioned tombstones via one `RuntimeDefaults.entityGcTime` (defaulting
        boot-restored unheld clocks `unheldSince := now`).
        Why: avoids competing expiration clocks against `resource.gcTime` and preserves existing `Records.spec` shapes.
        Reverse: add `gcTime?` on `entity(...)` and store `at: Schema.Finite` inside `SavedEntity`.
        outcome  B: single `RuntimeDefaults.entityGcTime`; no `entity.gcTime` option and no persisted `at`.

    Q2  **`FORMAT = 9` after `Streams` `8` and no `DisplacedAttempt.claims`** [decided: user 2026-11-27; FORMAT = 9 
        superseded by Rev 3 FORMAT = 10 (@proposal.entity-store-rev3) [decided: agent design-lead
        2026-12-01]]: original Q2 widened `envelopeOf` to `[6..9]`; Rev 3 extends to `FORMAT = 10` (`envelopeOf`
        `[6..10]`, cache `[9, 10]`) keeping `DisplacedAttempt.claims` omitted and live `SavedClaim.kind` intact.
        Why: domain writes forbid `concurrency: "cancel"` (`DomainWriteCancelConcurrency`), `core/cells.ts:287`
        `releaseFor` keeps `Held` out of `displaced` and `Cancel` (`:301-312`) does not displace, and Rev 3 needs
        `SavedAnswer` + `Absent`.
        Reverse: persist optional `claims` inside `DisplacedAttempt` or drop `SavedAnswer` back to `FORMAT = 9`.
        outcome  B (`FORMAT = 10` extending `Q2` `FORMAT = 9`): `Head.claims` + `EntityRecord` + `SavedAnswer`.

    Q3  **Confirmed base + `uncertain: true` on restored `Held` heads** [decided: user 2026-11-27]: restored `Held` 
        claims carry no saved prediction values (`Records.spec:399-403, 971-974`) and invoke no callbacks on boot or
        `O.x.retry` (`Records.spec I14`), surfacing confirmed base plus `uncertain: true` and `unconfirmed` flags until
        forced repair or retry settles.
        Why: strictly preserves install silence and `retry` determinism without regenerating unconfirmed estimates.
        Reverse: re-invoke pure `predicts` lazily after boot over restored base from `head.input`.
        outcome  A: confirmed base + `uncertain: true` + `unconfirmed` per touched field; zero boot/retry predictions.

    Q4  **First-class `Entity.order` helper and `Entity.Order.Type`** [decided: user 2026-11-27]: provide 
        `Entity.order((r, { asc, desc }) => [...])` on the entity face enforcing total `primaryKey` tail ordering at
        helper creation plus `typeof Entity.Order.Type` for shared module boundaries.
        Why: closes shared-module helper ergonomics (@convention.fixture-catalog `kanban`/`transfers`) without manual
        parameter annotations.
        Reverse: expose type-only `EntityOrder<E>` requiring per-helper annotation.
        outcome  A: `Entity.order(...)` builder + `typeof Entity.Order.Type`.

    Q5  **Accept both `Bound` ops and `Domain` objects inside `operations: ({ E }) => ...`** 
        [decided: user 2026-11-27]: keep `definition.ts:136, 154` `operations: ({ E }) => ({ ... })` callback shape and
        allow its returned record to contain both standalone `Bound` operations and `Domain` / `Domain.outcomes(...)`
        bindings cleanly, statically rejecting duplicate domain names or flattened collisions.
        Why: keeps one unified `operations` capability site while binding domain endings cleanly to machine `E.*`.
        Reverse: introduce a separate `domains` field alongside `operations`.
        outcome  A: `operations: ({ E }) => ...` accepts `Bound` ops and `Domain` / `Domain.outcomes({ ... })`.

    Q6  **Provisional `repairSlots = 4` and `forcedRepairMaxAsks = 3`** [decided: user 2026-11-27]: set default 
        `RuntimeDefaults.repairSlots = 4` and `RuntimeDefaults.forcedRepairMaxAsks = 3` (bench-calibrated against 
        step-12
        `kanban` and `dispatch-desk`).
        Why: prevents single-slot starvation across multi-panel boards while bounding wire repair traffic cleanly.
        Reverse: serialize all repairs with `repairSlots = 1`.
        outcome  A: `RuntimeDefaults.repairSlots = 4`, `RuntimeDefaults.forcedRepairMaxAsks = 3`.

    Q7  **An unbound sent hold yields to a waiting write** [decided: agent orchestrator 2026-11-28]: an unbound sent 
        hold (a `Held` lane of an identity no live actor binds) yields once a ready write waits behind it on a record:
        it is released, its ending `unknown { Abandoned }` (a new `Unknown` reason) is parked for whoever adopts the
        identity, and its uncertain mark stays, as @plan.EntityDomains.O1 says: the record reads uncertain until a
        read asked after the yield lands (`MarkTable`). `RecordQueueTable` has the row.
        Why: the server may have applied that write, so the record keeps saying uncertain until a fresh read, and a
        live write never stalls behind a forgotten identity.
        Reverse: no yield; the waiter waits for the forced repair or news.
        outcome  A: yield, `unknown { Abandoned }` parked, the mark stays.

    Q8  **A list with no `.orderBy` is server-ranked; `.unordered()` says unordered** 
        [decided: agent orchestrator 2026-11-28]: `.orderBy` makes an ordered list; a new `.unordered()` makes an
        unordered one, repairing only on enter or leave (`ThreeValuedWhereAndRepair` 2); a list with neither is
        server-ranked, repairing on any field change (4), narrowed by `.unaffectedBy`. `.unordered()` with
        `.orderBy` or `.unaffectedBy`, or on a `.one` read, is refused.
        Why: an author who forgets `.orderBy` gets the safe behaviour.
        Reverse: no `.orderBy` means unordered, and server-ranked needs `.unaffectedBy`.
        outcome  A: no `.orderBy` is server-ranked; `.unordered()` is new.

model
    StateInventory = Each mutable EntityStore field lives inside `world.entityStore: EntityStoreState` 
        (`core/world.ts:605`,
        mutated exclusively via `tx.setEntityStore`, which collects touched deltas without setting `touchedAll = true`;
        shorthand `world.<field>` in rules/tables below refers to `world.entityStore.<field>`, while monotonic
        `world.counter` lives on `World` via `tx.mintPosition()`):
        S1  `entities` (`Map<EntityKey, EntityState>`): owner `core/entity-store.ts`. Writers boot admit, EntityJudge,
            `collectDue`, `disposal.ts#end()`. Persisted as `SavedEntity`.
        S2  `claimsByRecord`, `claimsRev` (derived index from `Head.claims` + `world.displaced` + `dormantClaims`):
            owner `core/entity-store.ts`. Rebuilt when heads join/settle/release/retarget/forget/stepDown.
        S3  `recordQueues` (`Map<EntityKey, RecordQueueEntry[]>`): owner `core/entity-queues.ts` (RAM only).
        S4  `marksByRecord`, `forcedRepairs`, `confirming`: owner **`core/entity-marks.ts`**. Orthogonal
            `ConfirmingTracker` + shared `Asking`/`Overdue` executor (`Held` rebuilt from `Head`).
        S5  `entityAnswers` (`Map<AnswerId, AnswerRecord>`) + `answersByRecord` / `answersByEntity` /
            `derivedByEntity` + `repairQueue` / `repairInFlight`: owner `core/entity-answers.ts` (`SavedAnswer`).
        S6  `unechoed` (`Map<EntityKey, Map<FieldName, UnechoedWrite>>`): owner `core/entity-listen.ts`.
        S7  `dormantCache`, `dormantClaims`: owner `core/entity-store.ts` (boot/adopt/forget via `incarnations.ts`;
            `core/fate.ts` holds pure admission rules, marking loaded entities uncertain via `dormantClaims` without
            holding queues).
        S8  `remoteHeldKeys`, `ramOnlyEntities`, `ramOnlyAnswers`, `ownerLastTouchSeq`, `ownerEntityTouchSeq`,
            `answerInvalidationEpoch`: owner `core/entity-store.ts` (multi-tab `TabChannel` & `Promote` state).
        S9  `entityHydrateDirty`, `storeDisabled` (owner `core/entity-store.ts`), monotonic `tx.mintPosition()`
            (`world.counter`, owner `core/tx.ts`).
        S10 `SnapshotDeps` (`publication.ts`): owner `host/publication.ts` (`Host.spec` state item `S27`,
            `@spec.Host.R25`; read-only tracker).

    WorldAdditions = `EntityStoreState` nested on `world.entityStore` (`World` adds no extra top-level fields) + 
        Mark.Entity
        ```ts
        // lint-bomb clean: no *Shape symbols, no delimiter template BucketKey, Schema.optionalKey / Option only
        type EntityStoreState = {
            readonly entities: Map<EntityKey, EntityState>;
            readonly domains: Map<DomainId, CompiledDomain>;
            readonly entityAnswers: Map<AnswerId, AnswerRecord>;
            readonly claimsByRecord: Map<EntityKey, ReadonlyArray<ActiveClaim>>;
            readonly claimsRev: Map<EntityKey, number>;
            readonly answersByRecord: Map<EntityKey, ReadonlySet<AnswerId>>;
            readonly answersByEntity: Map<EntityId, EntityAnswerIndex>;
            readonly derivedByEntity: Map<EntityId, Map<FieldKeyOrWild, ReadonlySet<AnswerId>>>;
            readonly recordQueues: Map<EntityKey, ReadonlyArray<RecordQueueEntry>>;
            readonly marksByRecord: Map<EntityKey, ReadonlyArray<EntityMark>>;
            readonly remoteHeldKeys: ReadonlySet<EntityKey>; // full-replacement WorkAdvisory / stepped-down Held keys
            readonly forcedRepairs: Map<EntityKey, RepairAsk>; // shared Asking / Overdue repair executor
            readonly confirming: Map<EntityKey, ConfirmingTracker>; // orthogonal Confirming PATCH field tracker
            readonly ownerLastTouchSeq: Map<EntityKey, number>; // monotonic batchSeq guarding unversioned ReadObserved
            readonly ownerEntityTouchSeq: Map<EntityId, number>; // guards empty .list/.derivedFrom/.gone ReadObserved
            readonly answerInvalidationEpoch: Map<AnswerId, number>; // guards stale peer ReadObserved answers
            readonly ramOnlyEntities: ReadonlySet<EntityKey>; // Second fresher reads preserved on Promote if no clash
            readonly ramOnlyAnswers: ReadonlySet<AnswerId>;
            readonly repairQueue: RepairHeap;
            readonly repairInFlight: Map<AnswerId, InFlightRepair>;
            readonly unechoed: Map<EntityKey, Map<FieldName, UnechoedWrite>>;
            readonly dormantCache: Map<string, DormantCacheEntry>; // unloaded lazy entity/answer records kept whole
            readonly dormantClaims: Map<EntityKey, ReadonlyArray<DormantClaim>>;
            readonly bootClaim: Option<number>; // set by Boot / SecondReadOnly / ScopeCleared / StepDownSecond; read 
                by Source.Promote
            // write/ask positions allocate strictly via existing `world.counter` (`tx.mintPosition()`)
            readonly entityHydrateDirty: boolean;
            readonly storeDisabled: Option<DefectInfo>;
        };
        type EntityAnswerIndex = {
            // nested Maps obey flow-state/no-id-text (zero delimited key strings)
            readonly eqBuckets: Map<FieldName, Map<CanonicalKey, ReadonlySet<AnswerId>>>;
            readonly broadAnswers: ReadonlySet<AnswerId>;
            readonly allAnswers: ReadonlySet<AnswerId>;
        };
        ```

    PersistentStructures = CacheKey separation (preserving RecordKey.owner), FORMAT = 10 (@spec.Records)
        ```ts
        type CacheKey = Data.TaggedEnum<{
            Entry: { contract: string; text: string };
            Entity: { entity: string; keyText: string };
            Answer: { domain: string; entry: string; keyText: string };
        }>;
        // FORMAT = 10; envelopeOf accepts [6, 7, 8, 9, 10]; cache steps accept [9, 10]
        type SavedEntityField =
            | { readonly value: Json; readonly version?: Json }
            | { readonly absent: true; readonly version?: Json };
        type SavedEntity = Data.TaggedEnum<{
            Held: { fields: Readonly<Record<string, SavedEntityField>> };
            Tombstone: { version: Json }; // versioned tombstones only; versionless stay RAM-only
        }>;
        type SavedAnswer = {
            readonly state: "Landed" | "Gone" | "Denied";
            readonly tag?: string;
            readonly value?: Json;                           // confirmed output for `.derivedFrom` when Landed
            readonly pages: ReadonlyArray<{
                readonly cursor: Json | null;
                readonly next: Json | null;
                readonly hasMore?: boolean;
                readonly parts: Readonly<Record<string, ReadonlyArray<string>>>;
            }>;
            readonly at: number;
        };
        // Persisted inside Head.claims; kind preserved from FORMAT 9; basedOn uses meta.version JSON codec
        type SavedClaim = {
            readonly kind: "Patch" | "Delete";
            readonly entity: string;
            readonly keyText: string;
            readonly fields: ReadonlyArray<string>; // `kind === "Patch" => fields.length > 0`
            readonly basedOn?: Json;
        };
        ```

    RuntimeState = confirmed entities, normalized answers, confirms, marks, and evaluation types
        ```ts
        type FieldValue = Data.TaggedEnum<{ Value: { value: unknown }; Absent: {} }>;
        type ConfirmedField = {
            readonly value: FieldValue;
            readonly version: Option<unknown>;
            readonly position: Option<number>;
            readonly confirmedAt: number;
            readonly contested: Option<number>;
        };
        type EntityState = Data.TaggedEnum<{
            Present: {
                entity: EntityId; keyText: string; keyValues: Values;
                fields: Map<FieldName, ConfirmedField>;
                unconfirmed: Map<FieldName, number>;
                foreignAt: number; unheldSince: Option<number>; entityRev: number;
            };
            Tombstone: {
                entity: EntityId; keyText: string; keyValues: Values;
                version: Option<unknown>; pos: number; settledAt: number;
                unheldSince: Option<number>; entityRev: number;
            };
        }>;
        type Trailing = "None" | "Repair" | "Refetch";
        type StaleMarkReason = "delta" | "invalidate" | "hydrate" | "resume" | "error" | "peer";
        type StaleAfter = Data.TaggedEnum<{
            Unknown: {};
            Marked: { reason: StaleMarkReason };
            At: { time: number };
        }>;
        type AnswerRun = Data.TaggedEnum<{
            Idle: {};
            Waiting: { kind: "Repair" | "Refetch"; trailing: Trailing };
            Running: {
                kind: "Repair" | "Refetch"; chainGen: number; p1Asked: number; p1LandedAt: Option<number>;
                dirtySinceStart: Option<StaleMarkReason>; buf: ReadonlyArray<AnswerPage>; trailing: Trailing;
            };
        }>;
        type AnswerPage = {
            readonly asked: number; readonly landedPos: number;
            readonly cursor: Option<Json>; readonly next: Option<Json>; readonly hasMore: boolean;
            readonly parts: Map<EntityId, ReadonlyArray<string>>;
        };
        type AnswerRecord = {
            readonly id: AnswerId; readonly domain: DomainId; readonly entry: string; readonly keyText: string;
            readonly state: { readonly _tag: "Pending" }
                | { readonly _tag: "Landed"; readonly pages: ReadonlyArray<AnswerPage>; readonly value?: Json }
                | { readonly _tag: "Gone"; readonly error: string; readonly asked: number }
                | { readonly _tag: "Denied"; readonly error: string; readonly asked: number };
            readonly minAsked: number; readonly chainGen: number; readonly lastDeltaPos: number;
            readonly pendingDirty: Option<StaleMarkReason>; readonly landedAt: Option<number>;
            readonly staleAfter: StaleAfter;
            // transient read error; cleared on Page1Land / Gone / Denied / Invalidate / Clear
            readonly lastError: Option<unknown>;
            readonly heldMoreEntries: ReadonlySet<EntryKey>; // NEVER holds pages[0] anchor entry
            readonly run: AnswerRun; readonly rev: number;
        };
        type RepairAsk = {
            readonly reason: "Held" | "Confirming" | "Both";
            readonly status: "Asking" | "Overdue";
            readonly heldStatus: Option<"Asking" | "Overdue">;
            readonly heldAsks: number;
            readonly heldSincePos: Option<number>; readonly heldTriedCount: number; readonly heldReask: boolean;
            readonly askedAt: Option<number>; readonly askedCarrierIdx: Option<number>;
        };
        type ConfirmingTracker = {
            readonly status: "Asking" | "Overdue";
            readonly sincePos: number; readonly fields: ReadonlyArray<string>;
            readonly asks: number; readonly triedCount: number;
            readonly inFlightAskPos: Option<number>; readonly reask: boolean;
        };
        ```

    EntityRefRows = exhaustive decode table over SavedEntity, SavedAnswer, and SavedClaim
        1. cache.Entry.{contract,key,data,at}          -> Discard | Discard | Never | Dormant
        2. cache.Entity.{entity,keyText}               -> Discard | Discard | Never | Dormant
        3. cache.Entity.Held.fields[f].{value|absent}  -> Dropped | Dropped | Dropped | Never
        4. cache.Entity.Held.fields[f].version         -> Dropped | Dropped | Starts | Never
        5. cache.Entity.Tombstone.version              -> Discard | Discard | Discard | Dormant
        6. cache.Answer.{domain,entry,keyText,value?,tag?,pages} -> Discard | Discard | Never | Dormant
        7. work.claims[i].{entity,keyText}             -> Dropped | Dropped | Never | Dormant
        8. work.claims[i].{kind,fields[f]}             -> Dropped | Dropped | Never | Never
        9. work.claims[i].basedOn                      -> Dropped | Dropped | Starts | Never
        Post-actions per row:
        - Row 1 & 6 (Entry / Answer): old FORMAT = 9 domain array blobs in `entry/*` Discard on Boot & Adopt;
            `gcTime` expired -> Discard; `tag?` populates declared `Gone`/`Denied` error tag; preserves `landedAt =
            savedAnswer.at` AND initializes `staleAfter = Marked("resume")` so restored reads start stale per
            `@spec.Operations.R12`!
        - Row 2 & 3: confirmed `{ absent: true }` installs `FieldValue.Absent`; declared fields absent from
            `Held.fields` (`recordLacks`, e.g. omitted by a partial `Pick` or PATCH) stay Dropped (`unfetched` /
            `missing` / `Maybe`, NEVER fabricated `FieldValue.Absent`!); empty `Held.fields: {}` stays valid across
            all-optional records (no false `EmptyHeld` discard).
        - Row 7-9: `notLoaded` holds raw dormant claim bytes in `world.dormantClaims` (marking loaded records
            uncertain) until `Adopt`, at which point rows 8 & 9 validate: Patch strips `lacksName` fields (drops empty
            non-removal claim); `basedOn` decodes/encodes via `meta.version` JSON codec (`Date`/`bigint` intact;
            corrupt/unreadable or `lacksName` drops only `basedOn` -> `Starts(None)` while keeping the claim alive).

invariants
    I1  Confirmed truth & derived views: EntityStore records hold confirmed fields (`Value` | `Absent` + optional 
        `version`); normalized `Answer`s hold ordered `EntityKey` parts, cursors, `landedAt`, `staleAfter`, and `error?`
        (never holding anchor `pages[0]`, never duplicating field blobs). `answer.stale` is derived purely from
        `(state, run._tag, staleAfter, now)`. [@R1, @R14]

    I2  Claims live exclusively inside Head.claims (`basedOn` encoded via `meta.version` JSON codec) and 
        world.claimsByRecord is derived from active live `world.lanes` + `world.displaced` + `dormantClaims` + released
        heads kept during forced repair (`R2`, `R9`, `I12`); settled/superseded/cancelled/left/forgotten/stepped-down
        persisted heads clear cleanly in the same step. [@R2, @R5]

    I3  No persisted `CacheKey` (`Entity`, `Answer`, `Entry`) or `SavedClaim` escapes `EntityRefRows`; `FORMAT = 10` 
        keeps `SavedClaim.kind` + required `Tombstone.version` (versionless tombstones stay RAM-only) while adding
        `SavedAnswer` & `{ absent: true }`. [@R3]

    I4  Held.fields never contains primaryKey fields (`Records.spec I8`); `Held.fields: {}` decodes cleanly across 
        all-optional `Absent` records without false `EmptyHeld` discard; confirmed `Absent` fields never populate
        `view.missing`. [@R1, @R3]

    I5  Per-field version monotonicity & versionless tombstone hold: confirmed fields transition only on `Greater` 
        version; versioned `Tombstone(version: Some(v))` blocks `<= v`; unversioned `Tombstone(version: None, pos)`
        blocks `asked <= pos` (`pos = landedPos`) and is NEVER pinned forever past `entityGcTime` by `Landed` answers
        (`oldestRunning` indexes `RepairChain` `k >= 2`, `ForcedRepair`, and `.carries`). [@R1, @R4]

    I6  Cross-identity queue exclusivity: at most one dispatched Attempt owns slot 0 of any RecordQueue; queued Heads 
        in slot >= 1 carry Phase.WaitRecord with started = None and persist inside Lane.queue without Head.claims until
        slot-0 promotion across all target queues. [@R2, @R5]

    I7  Canonical deterministic overlay order: live predictions apply in strictly ascending numeric mintSeq (never 
        string AttemptId comparison); restored/dormant claims carry no prediction values (Q3) and merge marks 
        deterministically
        by byCodeUnits(actorKey, subject, op, laneKeyText, attemptId). [@R5, @R6]

    I8  Install silence (Records I14): boot, lazy adoption, and hydrate execute Schema decode and version compare only; 
        zero user callbacks (predicts, mappers, selectors) fire during admit/install or O.x.retry. [@R3, @R11]

    I9  Pure prediction isolation: frozen store records and inputs throw on mutation inside predicts under Story/dev; 
        checkReplays produces identical patch/delete outputs across two invocations. [@R6, @R15]

    I10  Zero repair cascade & rebuild isolation: `RepairChainTable` private `StoreCall`s (`k >= 2`, never sharing 
         active `O.x.more`) update confirmed entities and mark affected downstream answers stale cleanly; explicit
        `Invalidate`/`Refetch` bumps `minAsked`, bypasses `repairSlots` (`4`), and aborts active pre-invalidation
        `run.buf` buffers; landing `more` enforces `asked >= minAsked && asked >= pages[0].asked`; **`Gone`/`Denied`
        tags replace `Landed` ONLY at `k === 1`** (`k >= 2` preserves existing `Landed` pages with `staleAfter =
        Marked("error")` and `lastError`). [@R8]

    I11  Repair slot cap: background `Repair` runs prioritized via `RepairHeap` bounded by `repairSlots` (`4`); 
         `Refetch` skips wait queue (`trailing` lattice: `Refetch > Repair > None`). [@R8]

    I12  Bounded forced repair, `Confirming`, T172 `StillUnknown`, & Bug 5C: unknown endings (`lanes.ts`, 
         `BoundPassed`, displaced & `forgottenAnswered` via `cells.ts` `delivered` `Move.Answer`) call 
         `requestForced(ek)` BEFORE
        `queues.keep`, leave `world.displaced` visible in `claimsOn` (`EntityMark.predicting` respected) /
        `heldRecords` / `echoed`, check `asks < forcedRepairMaxAsks` (`3`), separate `world.confirming` from
        `world.forcedRepairs`, use key-only `carrierOf(ek)`, pop any matching settled `Held` queue entry via
        `queues.releaseHeld(ek, attempt)` (even behind eager `OnWire` writes on `Adopt`), keep `unconfirmed`
        across 500s, preserve `Delete` removal marks, and wake `Overdue` on `ConnectionRestored`. [@R9]

    I13  Version enforcement on StreamListen: `Entity.delta` without valid runtime version drops only that delta frame 
         emitting `VersionRequiredOnDelta` + `Act.InvalidUpdate`; same-batch `Delete(v)` supersedes prior `delta`/`row`
        at `<= v`; `delivered` prunes on `CollectDue`; mapper throw, unlisted entity, or patch drops batch. [@R10]

    I14  SSR `@spec.Hydration.R13`: excludes claims, predictions, tombstones, uncertain marks, and `sensitive` fields / 
         entities / carried PKs; merges confirmed truth & normalized answers with `world.entityHydrateDirty` +
        clock-skew `landedAt` (installing over `Pending`); keeps live predictions over merged base. [@R11]

    I15  Lazy adoption atomicity & dormant preservation: `Boot` keeps lazy `entity/*` and `answer/*` in 
         `world.dormantCache`; `dormantClaims` mark loaded records `uncertain: true` without queueing or asking
        repairs; `Adopt` validates zero duplicate ids/`byKey` collisions before installing `dormantCache`, running
        `incarnations.adopt`, and merging staged hydration pieces. [@R11]

    I16  Erased-type quarantine & API completeness: every callable exported on `Entity`, `Pick`, `Domain`, `Snapshot`, 
         and tests satisfies `ErasedIn = never`; `Entity.pick`, `Entity.where`, `write.fields`, `.carries`,
        `.alsoChanges`, `.staleOnChange`, `.denied`, `O.Domain.invalidateAll` infer cleanly; `GoneDeniedOverlap`
        forbids overlapping `.gone`/`.denied` tags. [@R12]

    I17  Closed defect safety: once storeDisabled is set, queued writes entering RecordQueue decline NotSent { 
         ModuleDisabled } cleanly without corrupting actor lanes or persistence. [@R15]

    I18  SnapshotDeps `O(affected + expired)` reactivity (`@spec.Host.R25`): `tx.setEntityStore` collects `{ entities, 
         answers, entries }` without `touchedAll = true`; `entityReaderAt` uses deterministic cut `now`; 
         `publication.ts`
        updates tracked viewers in `O(affected + expired)` at cut `now` (swapping deps only post-compute and gating
        `earliestStaleAt` expiry) while `Entity.get` memoizes by `(entityRev, claimsRev, pickKey)`. [@R13, @R14]

    I19  Conservative evaluator soundness: evalWhere returns Yes or No only when read fields are populated (confirmed 
         `FieldValue.Absent` resolves `isNull` = Yes / comparisons = No deterministically; unpopulated missing fields
        resolve Maybe) and operators are definite; orderBy covers full primaryKey, skips non-finite/null/Date ties,
        and downgrades confirmed conflicts to server-ranked with HiddenOrder evidence. [@R7]

    I20  Catalog completeness and step-12 coherence: every entity static check derives from CHECKS and runtime/evidence 
         diagnostic from CATALOG, exposing full `{ entities, answers, listen }` in `RuntimeCut.domains`. [@R16]

    I21  Cross-tab `TabChannel` monotonicity (`@spec.Host.R7`): `BatchLanded`, `AnswerInvalidated`, `WorkAdvisory` 
         (`Owner -> Second`), and `ReadObserved` (`Second -> Owner`, with `ramOnly*` merge on `Promote`) synchronize
        confirmed truth and remote uncertainty without overriding local `ActiveClaim`s or flooding N-tab repairs.
        [@R13]

operations
    entity(config)
        requires  unique id in app; fields is non-empty Schema.Struct; primaryKey (PK | nonEmptyArray) subsets fields;
                  optional version names single non-PK field (not string).
        ensures   returns frozen branded Entity face carrying Record, Key, Order, order, where, pick, patch, delete,
                  delta, row, and get builders; `Pick` enforces `[PK] + [V]` and normalizes omitted optional `Pick`
                  keys & explicit `undefined` to `FieldValue.Absent`; zero work started.
        fails     InvalidConfiguration on duplicate id, empty primaryKey, unknown field, version in PK, or string 
                  version.

    domain(id, entries)
        requires  unique domain id; each read has output Schema (.one(E|Pick, extractor?), .list, .derivedFrom) and
                  no overlapping `.gone`/`.denied` error tags; write uses output Schema for .one/.list/.fields and
                  .confirms when deleting versioned records without full row; listen requires `delivers: "every"`; <= 1
                  .byKey loader per entity across App; `ReadList.unordered()` stays chainable.
        ensures   returns frozen Domain face providing `Domain.outcomes(...)` (defaulting omitted read/listen
                  `value`/`success` to `Flow.ignore`) into `operations: ({ E }) => ...`, `Domain.entry.get` readers,
                  `PlacedReadHandle.clear` & `ReadHandle.clear` (`O.<Domain>.<entry>.clear`), and
                  `O.<Domain>.invalidateAll` (`ReservedDomainOperationName` reserves `invalidateAll` and `outcomes`;
                  `O.x.setData` and client `Domain.read.{add, remove}` are omitted).
        fails     InvalidConfiguration / `GoneDeniedOverlap` / `UncoveredReadInput` / `ListenRequiresEvery` /
                  `ServerMatchesReadsNothing` warning on 1-arg `serverMatches`.

    bootAndAdmitEntities(source, stored, now)
        requires  source in { Source.Boot, Source.SecondReadOnly({ bootClaim }), Source.Promote({ records, claim,
                  priorClaim, interveningClaimed, bootClaim }), Source.Adopt({ entries }), Source.Hydrate({ token }) };
                  compiled catalogs.
        ensures   decodes `CacheKey` (`Entity | Answer | Entry`) and `Head.claims` strictly via `EntityRefRows` at
                  `FORMAT = 10` (keeping `SavedClaim.kind` + required `Tombstone.version` — versionless stay RAM-only —
                  discarding old `FORMAT = 9` domain `entry/*` blobs at `Boot` AND lazy `Adopt`); sets
                  `unheldSince := now` on Boot; stashes lazy-only bytes in `dormantCache` / `dormantClaims`; under 
                  `SecondReadOnly` stores `bootClaim`, loads read-only and marks remote `heldKeys` without emitting
                  `Ended(Restored)`; on `Promote` reconciles read-only `persist: true` actors from disk, compares
                  `priorClaim > bootClaim || interveningClaimed` directly via explicit `bootClaim` (also persisted on
                  `world.entityStore.bootClaim`), dropping `ramOnly*` when true and keeping `ramOnlyEntities` /
                  `ramOnlyAnswers` when false, and keeps `persist: false` active `RecordQueue` slots intact
                  (`@spec.Host.I44`).
        fails     field/entity corruption resolves to `FieldDropped` / `EntityDiscarded`; lazy collision aborts `Adopt`
                  atomically (`I15`).

    joinRecordQueue(attempt, owner, targets)
        requires  attempt promoted from lane.queue; storeDisabled is none; canonical sorted targets.
        ensures   enqueues attempt in each target RecordQueue; when behind slot 0 stays WaitRecord (started = None)
                  persisted only inside Lane.queue; computes initial predicts overlay isolating per-field throws
                  (PredictionFault + Uncomputed fallback) and top-level throws (no overlay, still dispatches); on
                  front of ALL targets rebases valid targets, sets started, persists Ack with Head.claims (`basedOn` via
                  `meta.version`), enters Phase.Acknowledging, then Phase.OnWire when the Ack lands, and creates
                  `UnechoedWrite` trackers for unversioned targets.
        fails     NotSent { ModuleDisabled } if storeDisabled; emits PredictionFault/Defect without blocking write.

    settleWrite(attempt, channel, ending, landedAt)
        requires  attempt settled via `cells.ts` `delivered` outcome (`Move.Answer`, never raw `"failure"`, fixing
                  @task.V3.T172 on displaced settles, `BoundPassed`, and `forgottenAnswered`).
        ensures   1. Success: decodes `.one`/`.list`/`.confirms` rows; confirms per-field judge; bumps
                  `ownerLastTouchSeq[ek] = tx.mintPosition()` on EVERY `Owner` write/delete (covering RAM-only
                  unversioned `Tombstone`); marks unconfirmed `Entity.fields` targets into `EntityRecord.unconfirmed`
                  + `world.confirming` ONLY for target fields NOT already confirmed by `.confirms`/`.one`/`.list` on
                  that landing; triggers repair checks & `.alsoChanges` targets; retires older claims; clears `Held`
                  ONLY for this Attempt; `Patch` `quietCarried` NEVER clears a `Delete` removal mark (`m.removal ===
                  false`).
                  2. Definite Failure / NotSent / Superseded / Cancel / Leave: drops claims & predictions, pops
                  `RecordQueue`s (`queues.releaseHeld` on ANY index), preserves confirmed base; passes `settled =
                  !letGo && !settling` to `listen.unsent` so displaced `Cancelling` keeps echo watch until exit.
                  3. Unknown / `StillUnknown` / `Cancelled`: if non-displaced or settled displaced/forgotten unknown,
                  retains `Held` mark + live predictions (`EntityMark.predicting`), calls `marks.requestForced(ek)`
                  BEFORE `queues.keep(head, true)` (`I12`), and asks coalesced `ForcedRepair` via key-based
                  `carrierOf(ek)` (`Bug 5C` + `Adopt` `restoredHeld`; `noCarrier` keeps confirmed fields intact, sets
                  unconfirmed, clears `predicting`, and calls `queues.releaseHeld(ek, attempt)`).
                  4. Every ending executes `EntityStepOrder` first, then broadcasts `TabChannel.BatchLanded` /
                  `WorkAdvisory` when `Owner` (with `O.x.more` invalidated on `Owner` mutations).
        fails     InvalidUpdate / Defect on schema mismatch; sets storeDisabled if store invariant fails.

    applyReadResponse(answerKey, input, result, isRepair, isPagedStep, isPeerObserved, chainGen, askedAtSeq, landedAt)
        requires  active answer entry; result from lookup (`StoreCall` for private `k >= 2` rebuild pages; `Second`
                  may run `O.x.more` as local non-repair read without launching `RepairHeap` or broadcasting page-2
                  mutations).
        ensures   Success: extracts main entities + `.carries` nested parts; bumps `ownerEntityTouchSeq[eid] =
                  tx.mintPosition()` on EVERY `Owner` read (covering `.one`, `.byKey`, `.list`, `.derivedFrom`, empty
                  `[]`, `.carries`, AND `.gone`/`.denied`) and `ownerLastTouchSeq[ek] = tx.mintPosition()` on confirmed
                  facts; checks `asked >= minAsked && (state._tag === "Pending" || asked >= answerAsked(state))` on
                  `more` and matching `chainGen` (stale drops `ReadReplaced`, judging entities only); updates `Answer`
                  `pages`, `landedAt`, `staleAfter`, and bumps `chainGen`; iff `!isPeerObserved`, confirms
                  `world.confirming` fields when `askedAtSeq > sincePos` and clears `UnechoedWrite` when `askedAtSeq >
                  writeSeq`; checks `ResponseKindTable`.
                  TagFailure(`.gone` | `.denied`): transitions `Gone` / `Denied` with `staleAfter = At(now + staleTime)`
                  (`stale: false`) cleanly on initial/k=1 load; `.gone` on `.byKey` writes `Tombstone(landedPos)`.
                  NonTagFailure(other): preserves existing `Landed`/`Gone`/`Denied` state with transient `lastError`
                  set (`stale: true`), isolating `O.x.more` failures from `RepairChain.buf`; `Confirming` never wipes
                  valid fields on transient 500s (`asks < forcedRepairMaxAsks`).

    invalidateAll(domain)
        requires  called via `O.<Domain>.invalidateAll` inside active machine turn (`@proposal.entity-store-rev3`).
        ensures   marks every cached `Answer` in `domain` `staleAfter = Marked("invalidate")`, bumps `minAsked`,
                  `chainGen`, and `answerInvalidationEpoch`, aborts active `Running` `run.buf` buffers (`Refetch`),
                  triggers slot-exempt refetch for placed answers, and posts `TabChannel.AnswerInvalidated` when
                  `Owner`.

    peerSync(message)
        requires  claim-scoped `TabMessage` (`BatchLanded` | `AnswerInvalidated` | `WorkAdvisory` | `SyncResponse` in
                  `Second`; `ReadObserved` matching `msg.ownerClaim === currentClaim` in `Owner`) decoded strictly
                  through `EntityMeta` / `SavedAnswer` codecs.
        ensures   applies confirmed `SavedEntityField`s / `Tombstone`s monotonically via `EntityVersionJudge` over
                  local `ActiveClaim`s (`Second` tracks `ramOnlyEntities`/`ramOnlyAnswers` for `Promote` safety and
                  suppresses background `RepairHeap` while an active `Owner` exists; `Input.StepDownSecond()` sets
                  `bootClaim = Some(claim)`, releases `persisted(actor)` RAM `Held`/`WaitRecord` claims, queues, &
                  marks into `remoteHeldKeys` while preserving `persist: false` slots, clears persisted-actor `Held`
                  `ForcedRepair`s, & gates remaining entries to `"Owner" | "SingleTab"`!), updates `remoteHeldKeys`
                  (`uncertain: true`), marks affected `Answer`s `Marked("peer")` across **all `Second` tabs (visible and
                  hidden!)**, and on `ReadObserved` (`Second` snapshots `{ ownerClaim, afterBatchSeq,
                  afterInvalidationEpoch }` at `Ask` start!) validates `msg.ownerClaim === currentClaim`, entity
                  versions, `ownerEntityTouchSeq[eid] <= afterBatchSeq` unconditionally across ALL 
                  `.list`/`.derivedFrom`
                  and `.carries`/`.one.where` target dependencies (whether `parts`/`.carries` is empty OR non-empty!),
                  `ownerLastTouchSeq[ek] <= afterBatchSeq` across ALL parts + `.carries` + exact `.byKey` PK, and
                  `afterInvalidationEpoch === (world.entityStore.answerInvalidationEpoch.get(aid) ?? 0)` (resetting
                  `ownerLastTouchSeq`, `ownerEntityTouchSeq`, & `answerInvalidationEpoch` across `Promote` /
                  `StepDownSecond` claim transitions and never comparing peer local positions directly against `Owner`
                  `world.counter`! Note `ownerLastTouchSeq[ek]` & `ownerEntityTouchSeq[eid]` bump on EVERY `Owner`
                  write, tombstone, read, and `StoreListen` frame!), routing via `ResponseKindTable` `peerRead` with
                  `isPeerObserved: true` so peer reads never satisfy `Owner` `Confirming`/`ForcedRepair`/`Unechoed`.

    applyListenBatch(listenerId, scopeKey, frames, now)
        requires  active StreamTarget.StoreListen registration (`Streams.spec#openStoreListen` wires chunks via
                  `core/stream-deliver.ts` inside the step, with no separate `Command.DeliverStoreBatch` queue hop).
        ensures   runs pure mapping inside Result.try over one item; a throw, an entity the listen does not list or
                  a patch drops that item's whole batch before any frame applies (`InvalidUpdate` + `Defect`); missing
                  Entity.delta version drops only offending delta frame whole (VersionRequiredOnDelta +
                  Act.InvalidUpdate); Entity.row sets omitted non-PK optional fields confirmed absent; enforces
                  Tombstone version guard and schemaEquivalence unversioned unechoed-write doubt; matches affected
                  answers via eqBuckets or fallback scan of allAnswers(entityId) when partial Entity.delta omits an
                  indexed field whose before/after value is unknown.

    applyListenGap(listenerId, scopeKey, kind, now)
        requires  kind in { Unproven, Lost, Reset, End, Release }, called inside the step the gap lands; a session
                  failure (`Closed`, `Silent`, `Flapping`, `Defect`, `Interrupted`, a declared failure) arrives as
                  End and a listener's close as Release (`ListenTable`).
        ensures   resolves covered answers via .covers({ record, input }) over confirmed + live predictions + Maybe or
                  delivered keys; on Unproven/Lost/Reset marks covered non-PK fields unconfirmed until post-gap read
                  lands and suspends Quiet mark hiding during open gap; enqueues subscribed answers in repairQueue and
                  marks unsubscribed answers stale.

    collectDue(entityKey, now)
        requires  Alarm.CollectEntity fires (or entityGcTime <= 0 step-end pass).
        ensures   deletes EntityState + clears indexes, unechoed, and claimsRev + emits Mark.Entity deletion if still
                  unheld and now - unheldSince >= RuntimeDefaults.entityGcTime.

    disposeEntityStore(phase)
        requires  disposal.ts#started() (Life.Disposing) or disposal.ts#end() (Life.Disposed).
        ensures   1. started(): stops new ForcedRepair Lookups, clears RepairHeap (repairQueue), and clears
                  Alarm.CollectEntity — preserving world.entities / claimsByRecord / marksByRecord and the
                  recordQueues entries of sent heads so OnWire writes can still settle during Life.Disposing (every
                  unsent head ended NotSent { Disposed } as disposal started, so none is promoted later).
                  2. end(): clears world.entities, claimsByRecord, claimsRev, recordQueues, marksByRecord,
                  forcedRepairs, repairInFlight, unechoed, derived answer indexes, and dormant stashes.

    forgetActor(actor)
        requires  Forget(actor) executes via incarnations.dispose(actor, true).
        ensures   drops actor domain lanes + removes claimsByRecord, recordQueues and dormantClaims owned by actor,
                  popping woken slot-0 waiters safely; **keeps actor marks given up on forget** [decided: agent
                  requirements 2026-11-28]: each `Held` mark of the actor is given up, never deleted (`MarkTable`). Why:
                  deleting it showed a record whose write may have applied as certain. Reverse: delete the actor's
                  marks with its lanes.

    retargetHeldLane(oldOwner, newOwner)
        requires  lane adoption transfers a Held lane between actors.
        ensures   rewrites ClaimOwner on claimsByRecord, marksByRecord, and recordQueues from oldOwner to newOwner
                  atomically alongside ledger and lane maps.

algorithm
    EntityVersionJudge = compareEntityVersion(incomingVer, storedVer) -> VersionOrder
        - Both None -> Incomparable; Some vs None -> Greater; None vs Some -> Lower; finite number / valid Date
            (getTime()) / bigint -> exact numeric order (NaN / non-finite / invalid Date -> Incomparable).
        - judgeField(entityMeta, storedField, incomingVal, incomingVer, incomingPos, isRepair):
            1. If Tombstone: versioned incomingVer <= tombstone.version -> Stale; incomingVer > tombstone.version ->
                Resurrect Present; unversioned incomingPos <= tombstone.pos (`landedPos = tx.mintPosition()`) -> Stale
                (`source.position > t.position` in `entity-judge.ts:143`).
            2. Compare (incomingVer, storedField.version):
                a. Greater -> apply incoming; clear unechoed doubt; check guarded quiet proofs; delta if value changed.
                b. Lower -> drop Stale; the answers holding the record per `ResponseKindTable`.
                c. Equal -> `ContestTable` (a differing value opens a contest; an open contest absorbs more).
                d. Incomparable -> if incomingPos < stored.position (`stored.position` for settled unversioned
                    `Present` OR `Tombstone` writes uses `landedPos = tx.mintPosition()`, replacing `head.started` at
                    `entity-store.ts:223` so concurrent pre-settle reads never overwrite!) drop Stale; else apply
                    incoming & clear matching echo.

    **ContestTable** [decided: agent requirements 2026-11-28] one versioned field's contest (owner: 
        `core/entity-store.ts`,
        beside `ConfirmedField`; a contest is in memory only). Why: case: stored 100 at version 1,
        a frame says 999 at version 1. By position the frame wins (999 shown), the refetch answers 100 at version 1,
        differs again and counts twice; and an answer that settled a contest whatever its version could put a
        version 1 refetch over a version 2 frame that landed meanwhile (I5). This table counts once, never lowers a
        version, and shows what the server answers after the contest. Reverse: the later position wins and each
        differing answer is its own contest.
        Every input still goes through `EntityVersionJudge` first; the table decides only Equal and what ends a
        contest. A "settling answer" is a read or repair response asked at or after the contest opened.
        State        Input (against the stored version)                        Next / effect
        none         Greater / Lower / Incomparable                            none; the judge's rows (apply, Stale,
            position).
        none         Equal, equivalent value                                   none; refresh position, confirmedAt.
        none         Equal, differing value                                    Contested { since: this position };
            one `ContestedField`; the stored value stays shown; its holders are repaired or marked stale per
            `ResponseKindTable`.
        Contested    Greater (any source)                                      none; the newer value applies by the
            judge; no `ContestedField`.
        Contested    Lower (any source)                                        Contested; dropped Stale; holders
            per `ResponseKindTable` stale.
        Contested    Equal, from a frame, or a response asked before `since`   Contested; absorbed: no count, no
            refetch, the stored value stays.
        Contested    Equal, from a settling answer (equivalent or differing)   none; its value applies; no count.
        Contested    Incomparable (an unversioned field)                       cannot occur: a contest opens only on
            an Equal version.
        Contested    Equal, from a **post-contest write success** [decided: agent builder 2026-11-28] (positioned via
            `Option.getOrElse(head.started, () => tx.mintPosition())` at or after `since`; before is absorbed)
            none; its value applies, as a settling answer (aligning `entity-store.ts:223` + `Hydration.R13`:
            `Greater` closes contest, differing `Equal` opens/absorbs `ContestedField`). Why: Spec advice; a success
            at the same version had no row. Reverse: absorb every write success.
        Contested    a versioned tombstone past the version                    none; the tombstone's rows.
        Contested    collectDue, disposal end, reload                          gone with the record or the World; a
            restored field starts stale and its carrier refetches.

    **ResponseKindTable** [decided: agent builder 2026-11-28] what a confirmed input does to the answers beside it,
        by its kind (owner: `core/entity-judge.ts` judges, `core/entity-answers.ts` repairs or marks).
        Why: the repair flag was fixed one effect at a time over two rounds; a plain read's first sighting and a
        repair's marks had no row. Reverse: a read's first sighting is news, not a change, and a repair's response
        marks nothing.
        Kinds: a plain read (an answer's own request, not a repair's), a frame (a listen batch), a repair (a
        repair's page, its first page included), a forced ask (a forced repair's or confirming read's Lookup), and a
        peer read (`TabChannel.ReadObserved` carrying `isPeerObserved: true`).
        Effects: stale (a Lower version, judge 2b), contest (judge 2c), enter (a record joins an answer, a first
        sighting included), leave (a record moves out of an answer or is deleted), cascade (whether the answers
        an effect reaches are asked again).
        Kind          stale                 contest opened        enter / leave (`ThreeValuedWhereAndRepair`)   cascade
        plain read    holders repaired      holders repaired      affected answers repaired                     yes
        frame         none (Stale only)     holders repaired      affected answers repaired                     yes
        repair holders marked stale  holders marked stale  affected answers marked stale                 none (I10)
        forced ask holders marked stale  holders marked stale  affected answers marked stale                 none (I10)
        peer read holders repaired      holders repaired      affected answers repaired                     yes 
            (Confirming/Forced/Unechoed never cleared!)
        "Repaired" pushes `RepairHeap` (the answer is asked as a repair); "marked stale" sets the answer stale and
        asks nothing (an answer with a request running keeps it); "holders" are the answers whose data carries the
        record. "Contest opened" is `ContestTable`'s none -> Contested row only; its other rows ask nothing. A
        write's success acts as a frame here. A read's Lower answer repairs its holders, its own answer included,
        whose membership is older than the store; a frame's asks nothing: the store holds the newer value and a
        frame belongs to no answer. A `.gone` tombstone is a leave of the read's kind; a gap's effects are
        `ListenTable`'s; a failure other than `.gone` reaches no other answer.
        **First sighting** [decided: agent builder 2026-11-28] a record the store did not hold counts as an enter from
        absent, for every kind, as @plan.EntityDomains says (a first sighting is no for a list). Own
        answer: a read's enters and leaves never reach the answer the response belongs to, nor its paged chain,
        which take the response as their own data; its stale and contest rows do (that answer was the older one).
        Why: by trace: (1) Watch north min 60 shows b; the server makes c with balance 100; a lookup of c sees it
        first: the watch now misses c, so it is repaired. (2) A thread's history page 1 holds m50 to m31; loading
        page 2 sees m30 to m11 first: without the own-answer rule each page load rebuilds its own chain from page
        one. A lookup of an old m3 still repairs that chain: a wasted refetch, never a hidden record. Reverse: a
        read's first sighting is news only.

    OverlayReplay = pure overlay folding ascending mintSeq claims C[0..m-1] over confirmed R:
        - Tombstone / Absent: Patch over Absent preserves claim without displaying fields until base lands; Delete claim
            hides Present record (Entity.get returns typed EntityDeleted).
        - Present R: fold live C[i] in mintSeq order (restored/dormant claims emit confirmed base + uncertain: true +
            unconfirmed without calling predicts per Q3):
                - Constant/patch: schema.is check -> fail yields Uncomputed fallback.
                - Function (beneath, input) => v: frozen beneath + input (replayed twice under checkReplays); per-field
                    mismatch, throw, or mutation -> PredictionFault + Uncomputed showing beneath; top-level throw ->
                    PredictionFault without overlay (write still dispatches).
                - Confirmed settlement on field F retires strictly older claims touching F per record.

    ThreeValuedWhereAndRepair = evalWhere(expr, recView, input) -> Yes | No | Maybe:
        - Unpopulated missing field -> Maybe; confirmed `FieldValue.Absent` -> deterministic (`isNull` = Yes,
            comparators = No). Absent optional input without default -> identity under root/And, dropped bound in
            Between/Overlaps, Maybe under Or/Not. Null input / empty oneOf / invalid comparator / Date ms tie /
            serverMatches -> Maybe.
        - Candidate matching via eqBuckets + broadAnswers: when a partial Entity.delta omits an indexed field whose
            before/after value is unknown, falls back to scanning allAnswers(entityId) not ruled out by known fields
            (O(A_entity * E_ast) worst case) so Maybe answers in eqBuckets are never missed.
        - Base delta (beforeView, afterView) against active answer A triggers repair iff ANY holds and !isRepair:
            1. Answer kind is "one": deleted (Yes -> Absent).
            2. Answer kind is "unorderedList": membership(before) !== membership(after) OR (Maybe involved AND
                (record existence changed OR any condition-referenced path changed)).
            3. Answer kind is "orderedList": membership/Maybe changed OR (stays Yes AND any orderBy field changed).
            4. Answer kind is "serverRankedList": membership/Maybe changed OR (stays Yes AND non-unaffected field
                changed).
            5. Answer kind is "derived": membership/Maybe changed OR watched field changed (or first list sighting).
            6. Answer targeted by `.alsoChanges` (`E | EntityPick | E.where(...) | readEntry.where(partial)`): triggers
                repair (`Marked("delta")` if `.staleOnChange()`, else `RepairHeap`) AND bumps
                `world.entityStore.answerInvalidationEpoch[aid] += 1` whenever the target specifier matches
                (`entity/where` over delta `beforeView`/`afterView`, OR `readEntry.where(partialInput)` prefix match
                against active answer `input`), **unconditionally** of which fields changed or appear in `.where`/
                `.orderBy` (preventing stale peer `ReadObserved` answers even when entity `E` did not change!).
            7. Write declared with `write.fields(E, fieldNames)`: marks `fieldNames` unconfirmed (`Confirming` reads);
                confirmed field changes landing from `Confirming` evaluate bullets 1–5 normally.

    MultiRecordQueueRebase = canonical queue release + H8 deterministic reload ordering:
        - Any Write settling without Unknown (Success / DefiniteFailure / NotSent / CommitLatest / Cancel / Leave) pops
            all joined RecordQueues and wakes next waiters.
        - When waiter N enters front of ALL its targets [K_0..K_j] with hold !== "Held" and started === None: inspect
            each target T against intervening committed writes / StoreListen deltas; rebase N.basedOn[T] ONLY if all
            intervening monotonic transitions started from N's original base and arrived from earlier mintSeq writers;
            re-run N.predicts over latest base, persist Ack + Head.claims, transition Phase.OnWire.
        - On reload (H8): saved.hold === "Out" heads restore Phase.Held + unknown Restored; already-heard Held heads
            (hold === "Held" && unknown === None) restore ActiveClaim + Held mark without re-owing Restored; dormant
            claims enter world.dormantClaims; sort restored claims by byCodeUnits(actorKey, subject, op, laneKeyText,
            attemptId); coalesce one prioritized forced repair per target EntityKey holding RecordQueue until forced
            repair settles.

    **EntityStepOrder** [decided: agent requirements 2026-11-28] one order for every store input in one core step
        (owner: `core/entity-store.ts`). Why: nothing owned the order, so a success whose handler commits
        on the same record could predict over the old base and jump a waiter. Reverse: route the ending first.
        Inputs: a write's ending, a read's response or failure, a listen batch or gap, a forced repair's answer,
        a boot or adoption install; each input is its own step, so two writes settle in two steps. Within the step,
        in this order:
        1. Judge and install confirmed fields and tombstones (`EntityVersionJudge`), consolidating deltas per record.
        2. Retire what the input ends: confirmed fields retire older claims per record; a settled Attempt's claims
            go; a predicted field the success does not carry stays unconfirmed and schedules its confirming read.
        3. Pop the record queues the input frees, then promote waiters in ascending `mintSeq`; each promoted waiter
            rebases (`MultiRecordQueueRebase`) and runs `predicts` over the base step 1 left, and its Ack with
            `Head.claims` is written by this step's capture.
        4. Marks: clear, give up, demote and prove (`MarkTable`) against the base step 1 left; a frame may prove a
            quiet mark but demotes nothing.
        5. Repairs: match deltas for the pre-prediction and at-settlement bases, push `RepairHeap` in canonical order,
            request or settle forced repairs (`ForcedRepairTable`).
        6. Route the write's ending to its machine. Moves its handler makes (commit, retry, cancel, leave, forget)
            run after steps 1-5, see the new base, and join record queues behind every waiter step 3 promoted.
            Then the yield check (`RecordQueueTable`) runs, and again after each yield.
        7. One capture and one publication carry steps 1-6; no persisted or published cut shows a part of them.
        Case: A (card c1 at revision 4) succeeds with revision 5; W, another actor's write, waits behind A; A's
        success handler commits B on c1. Ending first: B predicts over revision 4 and may be sent before W with
        `ifMatch: 4`, ending in a conflict. Store first: W rebases to 5 and goes, B joins behind W. Store first.

    **RecordQueueTable** [decided: agent requirements 2026-11-28] a domain write's head across its record queues
        (owner: `core/entity-store.ts`; the lane owns `Phase`). Why: the rows were spread over prose and some inputs
        had none. Reverse: none wanted; a row that proves wrong is fixed here.
        State                     Input                                 Next / store effect
        Draft (in `lane.queue`)   heads its lane                        WaitRecord, or Acknowledging when first in
            every target; joins each target queue in canonical order; `predicts` over the base (not persisted).
        Draft                     heads its lane, `storeDisabled`       ends NotSent { ModuleDisabled }; joins nothing.
        Draft                     cancel / supersede / leave / forget   the lane's ending; it holds no store state.
        Draft                     reload / disposal start               NotSent { Restored } / { Disposed } by the lane.
        Draft / WaitRecord        `storeDisabled` set                   ends NotSent { ModuleDisabled } in that step;
            entries popped. A sent head ends by its lane; the store records nothing more for it.
        WaitRecord                first in every target                 Acknowledging; rebase, re-run `predicts`, Ack
            with `Head.claims`.
        WaitRecord                supersede / cancel / leave            removed (Superseded / NotSent { Cancelled } /
            the lane's leave); entries popped, claims gone, no repair, waiters promoted.
        WaitRecord                forget / disposal start               removed as the lane's forget or NotSent
            { Disposed } says; entries popped, claims gone.
        WaitRecord                reload                                its saved queued `rest` ends NotSent
            { Restored } (`Records` Lanes and rows); nothing of it is in the store.
        Acknowledging             Ack lands                             OnWire; `UnechoedWrite` per unversioned target.
        Acknowledging             Ack refused                           NotSent { StorageFailure }; claims gone,
            entries popped, waiters promoted, no repair.
        Acknowledging             pagehide                              unchanged; the edge's capture rules land or
            refuse the Ack (Host), then the row above applies.
        Acknowledging             reload                                what the store holds decides: the Ack not
            landed restores the earlier capture (a queued `rest`: NotSent { Restored }); landed: as OnWire.
        OnWire                    pagehide                              unchanged; the queue stays held until the
            parked ending settles when the page resumes (pageshow or a public call) or leaves.
        OnWire                    reload                                `hold: "Out"` restores Held with unknown
            { Restored } (`Records` Lanes and rows); then the Held reload row.
        OnWire                    success                               removed; `EntityStepOrder`.
        OnWire                    definite failure / NotSent            removed; predictions and claims gone, no repair.
        any phase                 the lane ends or keeps the Attempt    the row of the ending the lane gives (cancel,
            on cancel, leave, forget, disposal                          leave, forget, disposal): a never-sent end
            (NotSent { Cancelled }, Superseded) pops at once; Cancelling holds the queue until its call answers, and
            an answer of unknown { Cancelled } takes the unknown row; a sent head a forget or disposal leaves
            settling keeps its entries until its ending. Store effects follow the Attempt's ending, never the channel.
        OnWire                    unknown (any reason)                  Held, slot-0 hold: live predictions kept, a
            `Held` mark per Attempt, forced repair requested (none while `Life.Disposing`); resets `head.retrying =
            false` cleanly if re-entering `Held` after a retry!
        Held (hold)               forced repair settles                 Held; ONLY when `Phase.$is("Held")(head.phase)
            && !head.retrying` (`Resending`/`OnWire` or retried canonical heads skip releasing individual slots behind
            new holders!), removes matching `Held` entry from each target's queue via `queues.releaseHeld(ek, attempt)`
            (even behind an eager `OnWire` write at index 0!), waking the front (I12); predictions end, the claim stays
            for the mark and the saved head.
        Held (hold)               forced repair fails                   unchanged; `ForcedRepairTable`.
        Held                      retry, first or re-joining targets   if `!inAllQueues(head)` (partial `releaseHeld`
            popped one or more target slots), atomically call `queues.leave(head.id)` FIRST (popping remaining held
            slots WITHOUT waking), `queues.join(lane, head)` across ALL targets in canonical sorted `(entityId, 
                keyText)`
            order (`I6`, marking `head.retrying = true` so no mixed-order AB-BA queue deadlock occurs!), and ONLY AFTER
            both complete call `queues.wakeFront(freed)` once; if first in every target queue: Recapturing (its Ack),
            Resending, then OnWire (clearing `head.retrying = false`); no prediction, no rebase.
        Held                      retry, behind another holder          waits in the queue; sent when first, no
            prediction, no rebase (a sent write is never rebased).
        Held                      release / ignore / a cancel's end     head removed; entries freed at once; the mark
            is given up; its claims stay in memory and predictions end with the forced repair if it still runs
            (I2); its `UnechoedWrite` count drops and the entry clears when the given-up mark's read lands.
        Held                      forget                                lane dropped (`HoldForgotten`); claims gone,
            entries freed, the mark given up, never deleted; `UnechoedWrite` as release.
        Held                      reload                                restored (`MultiRecordQueueRebase`): restored
            claim, `Held` mark, one coalesced forced repair holding the queue until it settles.
        Held (dormant identity)   boot, not adopted                     a dormant claim: uncertain on its record (I7)
            but holds no queue and asks no repair; at adoption it is restored as the reload row says.
        any                       disposal end                          cleared with the World.
        Held, unbound (no live    a ready write waits behind it on a    released (Q7): entries freed at once, its
            actor binds the identity) record ending `unknown { Abandoned }` parked for whoever
            adopts the identity, its claims kept until its forced repair settles (R2), its mark stays (`MarkTable`).
        **Yield check** [decided: agent builder 2026-11-28] the yield row holds whenever, while `Life.Open`, a queue's
            front is a `Held` head no live actor binds and a ready head stands behind it (any head not `Held`: a
            `WaitRecord` write or a retry waiting its turn; a held head behind, not retried, is not ready). Events
            that can make it hold: a waiter joins; the identity is disposed, forgotten or ends by grace; the write
            bringing a held head to the front; a head goes `Held`; a boot restores held heads; a reload. One owner,
            `core/entity-queues.ts`, checks the condition over every queue once the step's inputs and turns have
            run, again after each yield it causes, so no event needs its own call. A grace end whose lane a sibling
            adopts leaves the head bound: no yield. Why: a per-event re-check missed grace end and a held head
            reaching the front in two review rounds; one check of the condition covers every event, new ones too.
            Its moves are part of the step (`EntityStepOrder` 6) and its one capture. Reverse: re-check from each
            event in the list.

    **AnswerTable** [decided: agent design-lead 2026-12-01] `world.entityAnswers` per answer id (owner:
        `core/entity-answers.ts`). Why: replaces duplicated row caches and prevents circular anchor holds while
        keeping `stale` strictly derived. Reverse: store raw response arrays on `entries.ts`.
        State             Event                                   Next / effect
        Missing           Place                                   Pending (`minAsked: pos`, `chainGen: 1`,
            `lastDeltaPos: 0`, `pendingDirty: None`, `staleAfter: Unknown`, `run: Idle`); ask page 1 (if saved cache
            `age < gcTime`, install `SavedAnswer` stamping `pages[0].asked = 0`, refresh if stale & placed).
        Landed | Gone | Denied   Place                            keep existing state; attach holder & repair/refresh
            iff `answer.stale` (`Refresh` uses `Repair` / `Refetch`).
        Missing | Pending HydrateInstall(ssrAnswer, now)          install confirmed entities via `MergeTable`,
            set `Landed` (stamping `pages[0].asked = 0 <= client L1.asked`) / `Gone(tag, asked: 0)` /
            `Denied(tag, asked: 0)`, `landedAt`, `chainGen += 1`, `staleAfter = Marked("hydrate")` when
            `world.entityHydrateDirty` or covering any claimed/unconfirmed record or `lastDeltaPos > 0` else
            `At(landedAt + staleTime)` (`@spec.Hydration.R13`).
        Landed | Gone | Denied   HydrateInstall(ssrAnswer, now)   install confirmed entities via `MergeTable`; keep
            client state/pages and set `staleAfter = Marked("hydrate")` iff incoming state/`parts`/cursors/`hasMore`
            differ (`@spec.Hydration.R13`).
        Pending           Page1Land(parts, value?, next, hasMore, asked, now)   if `asked < minAsked`: drop
            `ReadReplaced` (still judge entities!); else Landed(pages: [p1], value?, next, hasMore), `landedAt = now`,
            `lastError = None`, `chainGen += 1`, `staleAfter = pendingDirty is Some(r) ? Marked(r) : lastDeltaPos >
            asked ? Marked("delta") : At(now + staleTime)` (NEVER holds `pages[0]`; if `staleAfter` is `Marked` and
            answer is placed & non-`.staleOnChange()`, schedule `RepairHeap` via `ResponseKindTable`!).
        Landed | Gone | Denied   Page1Land(external, parts, value?, next, hasMore, asked, now)   for external/idle/
            waiting page 1 only (`RepairChain` own `Page1Land` runs in `RepairChainTable` so active rebuild `buf` never
            clobbers `pages[1..P]`!): if `asked < minAsked || (state._tag !== "Pending" && asked < answerAsked(state))`:
            drop `ReadReplaced` (still judge entities!); else replace -> Landed(pages: [p1], value?, next, hasMore),
            clear `heldMoreEntries`, `landedAt = now`, `lastError = None`, `chainGen += 1`; if `lastDeltaPos > asked` ->
            `staleAfter = Marked("delta")` (keeping/rescheduling `Waiting("Repair")` for the dirty delta!), else ->
            abort any active `RepairChain` (`Idle` freeing slot) and `staleAfter = At(now + staleTime)`.
        Pending           TagFailure(GoneTag | DeniedTag, asked, now)   if `asked < minAsked`: drop `ReadReplaced`;
            else `Gone(tag, asked)` / `Denied(tag, asked)`, `landedAt = now`, `lastError = None`, `chainGen += 1`,
            `staleAfter = pendingDirty is Some(r) ? Marked(r) : lastDeltaPos > asked ? Marked("delta") : At(now +
            staleTime)` (`stale: false` when clean; if `Marked` and placed & non-`.staleOnChange()`, schedule
            `RepairHeap`!).
        Pending           NonTagFailure(err, asked)               if `asked >= minAsked`: Pending, `lastError =
            Some(err)`.
        Pending           Delta(deltaPos)                         `lastDeltaPos = max(lastDeltaPos, deltaPos)`,
            `pendingDirty = Some("delta")`.
        Landed | Gone | Denied   Delta(deltaPos)                  `lastDeltaPos = max(lastDeltaPos, deltaPos)`; if
            affected (including `.staleOnChange()`, peer sync across visible & hidden `Second`, or external `Page1`
            race): `staleAfter = Marked("delta")` (or `Marked("peer")` in `Second`; repair scheduled on `Owner` per
            `ResponseKindTable`).
        Pending | Landed | Gone | Denied   Invalidate(pos) / Refetch   `minAsked = ++pos`, `lastDeltaPos = max(
            lastDeltaPos, pos)`, `chainGen += 1`, `lastError = None`, `staleAfter = Marked("invalidate")`, bump
            `answerInvalidationEpoch`, start/promote `Refetch`.
        Pending | Landed | Gone | Denied   Clear (`O.x.clear`)    cancel `Waiting | Running -> Idle`, release
            `heldMoreEntries`, bump `world.entityStore.answerInvalidationEpoch[aid] += 1` (blocking stale peer
            `ReadObserved`), drop `Answer` (re-asks immediately via `entries.ts:273` `startIfPlaced` if placed by an
            active machine activity; otherwise re-places on next subscribe/read).
        Pending | Gone | Denied   More                            no-op.
        Landed(hasMore)   More                                    ask `cursor = last.next` with `chainGen` via `more`
            slot (`Second` executes local read cleanly, never launching `RepairHeap`); hold secondary `more` entry
            ONLY (`heldMoreEntries`).
        Landed(!hasMore)  More                                    no-op.
        Landed(paged)     MoreLand(page, asked, gen)              guard `gen === chainGen && asked >= minAsked &&
            asked >= pages[0].asked && page.cursor === last.next`; stale drops `ReadReplaced` (judging entities
            only); valid appends to `pages`.
        Landed            MoreFail(err, asked, gen)               any user `O.x.more` error (`k >= 2`, non-tag OR tag
            `Gone`/`Denied`): if `gen === chainGen && asked >= minAsked`: keep `Landed` `pages` intact, set
            `lastError = Some(err)` & `staleAfter = Marked("error")`, NEVER touch `RepairChain.buf`.
        Landed | Gone | Denied   TagFailure(GoneTag | DeniedTag, k === 1, asked, now)   when `asked >= minAsked &&
            asked >= answerAsked(state)`: swap cleanly -> `Gone(tag, asked)` | `Denied(tag, asked)` (dropping stale
            `pages` & clearing `heldMoreEntries`), `landedAt = now`, `lastError = None`, `chainGen += 1`, `staleAfter =
            lastDeltaPos > asked ? Marked("delta") : At(now + staleTime)` (scheduling `RepairHeap` if `Marked` and
            placed & non-`.staleOnChange()`), reset `run = Idle`.
        Landed | Gone | Denied   NonTagFailure(err, asked)        (`k === 1` non-tag fail): if `asked >= minAsked &&
            asked >= answerAsked(state)`: keep existing `Landed`/`Gone`/`Denied` state & semantic error tag intact,
            record transient `lastError = Some(err)`, `staleAfter = Marked("error")`, clear `buf` & reset `run = Idle`.
        any               Leave (holders(aid) === 0)              reset `run` (`Waiting | Running`) -> `Idle` (freeing
            `repairSlots` immediately); stop scheduling new `k >= 2` private pages.
        any               CollectDue (anchor unheld)              drop `Answer` and release all `heldMoreEntries`.

    FreshnessTable = derived `answer.stale` (never stored separately):
        `answer.stale = (state._tag !== "Pending") && (run._tag !== "Idle" || staleAfter._tag === "Marked" ||
            (staleAfter._tag === "At" && now >= staleAfter.time))`
        Rebuild swap sets `landedAt = run.p1LandedAt`, `lastError = None`, committing `staleAfter = Marked(r)` when
        `run.dirtySinceStart` is `Some(r)` else `At(run.p1LandedAt + staleTime)`.

    **ForcedRepairTable** [decided: agent design-lead 2026-12-01] `world.forcedRepairs` (`RepairAsk`: `{ reason, status,
        heldStatus, heldAsks, heldSincePos, heldTriedCount, heldReask, askedAt, askedCarrierIdx }`) + orthogonal
        `world.confirming` (`ConfirmingTracker`, owner: `core/entity-marks.ts`). Why: separate `ConfirmingTracker`
        (`status`, `asks`, `triedCount`, `sincePos`, `reask`), per-branch `Held` tracking (`heldStatus`, `heldAsks`,
        `heldSincePos`, `heldTriedCount`, `heldReask`), `askedCarrierIdx`/`askedAt` call identity guards, and decoupled
        per-carrier error retries vs carrier walk prevent sequential `Entity.fields` writes, carrier 500s, `ok &&
        !present` misses, `"Overdue"` joins, pre-stepdown stale callbacks, and `"Both"` asymmetric `triedCount` from
        clobbering, wedging, or skipping `carriers[0]`!
        Reverse: merge `Confirming` and `Held` counters or leave `.list` `ok && !present` wedged.
        State                 Input                                            Next / effect
        Confirming (init/up)  `Entity.fields` write `(fields, pos2)`           `unconfirmed[f] = pos2` ONLY for fields
            not already confirmed by `.confirms` or `.one`/`.list` on that landing; if all target fields already
            confirmed, skip `Confirming`; set/update `world.confirming[ek] = { status: "Asking", sincePos: pos2, fields
            U= remaining, asks: 1, triedCount: 0, inFlightAskPos, reask }`; create `world.forcedRepairs[ek]` (`reason:
            "Confirming"`, `heldStatus: None`, `heldAsks: 0`) if absent, or update existing `forcedRepairs[ek]` setting
            `reason = existing.heldStatus.isSome() ? "Both" : "Confirming"` and `status = "Asking"` cleanly (leaving
            `heldStatus`, `heldAsks`, `heldSincePos`, `heldTriedCount`, `heldReask` intact!); if `carrierOf(ek)` absent
            -> `confirming.status = "Overdue"`, reconcile `forcedRepairs[ek]` (`RepairOverdue`, keeping confirmed +
            `unconfirmed` intact); else if `!(world.ownership === "Owner" || world.ownership === "SingleTab")` -> keep
            `confirming.status = "Overdue"` until ownership permits; else if active ask `askedAt <= pos2` set `reask =
            true`, else launch ask `[0]` (`asks: 1`, `reask = false`, `heldReask = false`, updating `inFlightAskPos`,
            `askedCarrierIdx: Some(0)`, & fresh `askedAt = tx.mintPosition()`) or piggyback active `inFlight.asked >
                sincePos`.
        Held unknown          unknown / restored unknown                       iff `!carrierOf(ek)` (parsing PK from
            `EntityKey` even when uncached!) -> execute `noCarrier` immediately (keep confirmed fields, mark touched
            unconfirmed, clear `predicting`, `unkeep(ek)`, pop matching `Held` items via `queues.releaseHeld(ek,
            attempt)` [`Bug 5C` + `Adopt` `restoredHeld`], leaving any `world.confirming[ek]` untouched with
            `reason: "Confirming"`); else set `heldStatus = Some("Asking")`, `heldAsks = 1`, `heldSincePos = pos`,
            `heldTriedCount = 0`, `heldReask = false`: if `!(world.ownership === "Owner" || world.ownership ===
            "SingleTab")` -> keep `heldStatus = Some("Overdue")` until promoted; else iff `world.confirming[ek]` exists,
            update `forcedRepairs[ek]` to `reason: "Both"`, `status: "Asking"` — reuse an active `"Asking"` ask iff
            `askedAt > pos && askedCarrierIdx === Some(0)` (else if `"Asking"` set `heldReask = true`; else if 
                `confirming`
                was
            `"Overdue"` launch ask `[0]` immediately with `heldReask = false`, `reask = false`,
            `askedCarrierIdx: Some(0)`, fresh `askedAt`!); else create `forcedRepairs[ek]` `{ reason: "Held",
            status: "Asking", heldStatus: Some("Asking"), heldAsks: 1, heldSincePos: Some(pos), heldTriedCount: 0,
            heldReask: false, askedCarrierIdx: Some(0), askedAt }` and launch ask `[0]`.
        Asking (either/both)  CarrierLanded(ok, present, returned, askPos)     require `(world.ownership === "Owner" ||
            "SingleTab") && askPos === forced.askedAt` (else drop stale pre-stepdown response `ReadReplaced`!). Evaluate
            `Confirming` (for ANY `confirming !== undefined`!) and `Held` (for ANY `heldStatus.isSome()`!) 
                independently,
            THEN reconcile:
            - *`Confirming` branch (`confirming !== undefined`):* if `confirming.status === "Asking" && askPos <=
                sincePos` -> keep `Asking` and note `reaskNeeded`; else if `askPos > sincePos`: if `ok && present`,
                confirm returned fields and clear `unconfirmed[f]` (`askPos >= unconfirmed[f]`), then
                `if (unconfirmed.size === 0 && !reask) -> delete world.confirming[ek]` (recovering even `"Overdue"`
                `Confirming` under `"Both"` when proven!); else if `confirming.status === "Asking" &&
                (unconfirmed.size > 0 || (ok && !present)) && askedCarrierIdx === Some(confirming.triedCount)`: advance
                `triedCount += 1` (NEVER call `dropFields`!): if `triedCount < carriers.length`, reset `asks = 1`
                (fresh retry budget on carrier `[triedCount]`) and keep `"Asking"`, else set
                `confirming.status = "Overdue"` (`RepairOverdue`).
            - *`Held` branch (`heldStatus.isSome()`):* if `askPos > heldSincePos && ok && present` (or `.byKey` `.gone`
                `Tombstone`), settle `Held` cleanly (`heldStatus = None`, clear `predicting`, `unkeep(ek)`, quiet
                given-up marks, `queues.releaseHeld(ek, attempt)` — recovering even `"Overdue"` `Held` when proven!);
                else if `heldStatus === Some("Asking")`: if `askPos <= heldSincePos` -> keep `Asking` and note
                `reaskNeeded`; else if `ok && !present && askedCarrierIdx === Some(heldTriedCount)`, advance
                `heldTriedCount += 1`: if `heldTriedCount < carriers.length`, reset `heldAsks = 1` and keep
                `heldStatus = Some("Asking")` to ask next untried carrier `[heldTriedCount]`, else (exhausted all
                carriers without finding `ek`) settle `Held` (`heldStatus = None`, `noCarrier` absence rule: preserve
                confirmed fields, mark touched unconfirmed, clear `predicting`, `unkeep(ek)`, call
                `queues.releaseHeld(ek, attempt)`).
            - *Shared ask carrier index & reconcile `forcedRepairs[ek]`:* let `confirmingActive = confirming` and
                `heldActive = heldStatus.isSome()`; if `!confirmingActive && !heldActive` -> `delete forcedRepairs[ek]`;
                else set `reason = confirmingActive && heldActive ? "Both" : confirmingActive ? "Confirming" : "Held"`
                and derived `status = confirming?.status === "Asking" || heldStatus === Some("Asking") ? "Asking" :
                "Overdue"`. Note: if `Held` hits `Overdue` while `Confirming` stays `"Asking"` (or vice versa), BOTH
                branches retain their independent status under `reason: "Both"` so settling the `"Asking"` branch
                never loses the `"Overdue"` sibling! When `status === "Asking"` and `world.ownership === "Owner" ||
                "SingleTab"`, reset `reask = false`, `heldReask = false`, mint fresh `askedAt = tx.mintPosition()`, and
                dispatch ONE deduplicated ask using **`askedCarrierIdx = Some(min(confirming?.status === "Asking" ?
                confirming.triedCount : Infinity, heldStatus === Some("Asking") ? heldTriedCount : Infinity))`** (so
                late `"Both"` joins NEVER skip `carriers[0]`!).
        Asking (either/both)  CarrierFailed(err, askPos)                       require `(world.ownership === "Owner" ||
            "SingleTab") && askPos === forced.askedAt` (else drop stale pre-stepdown failure!). For each branch
            currently `"Asking"` (matching `entity-marks.ts:262`!): if `askedCarrierIdx !== Some(branchTriedCount)` keep
            `asks = 1` / `heldAsks = 1` intact (late-joining branch on sibling carrier `[1]` keeps full budget on
            `carriers[0]`!); else if `askPos <= branchSincePos` reset `asks = 1` / `heldAsks = 1` without consuming
            retry budget (pre-write ask failure must not eat post-write attempts!); else if `asks <
            forcedRepairMaxAsks` (`3`), increment that branch's `asks += 1` (NEVER increment
            `triedCount`/`heldTriedCount` so transient 500s on carrier `0` never block fallback to carrier `1`!); else
            (`asks >= forcedRepairMaxAsks`) set that branch `"Overdue"` (`RepairOverdue` once per branch exhaustion).
            Keep confirmed + `unconfirmed` intact, reconcile `reason`/`status`, and if `status === "Asking"`, clear
            `reask = false`, `heldReask = false`, mint fresh `askedAt`, and immediately dispatch the retry ask at
            `min(...)` carrier index!
        Asking                `Input.StepDownSecond() | Fenced`                `Input.StepDownSecond()`: clear any
            persisted-actor `Held` branch cleanly (`StepDownSecond` released its RAM claims into `remoteHeldKeys`;
            later `Promote` restores unresolved disk `Held` heads fresh via `restoredHeld`), and transition
            remaining active `Confirming` / `persist: false` `"Asking"` branches -> `"Overdue"` (`askedCarrierIdx =
            None`) with zero new `StoreCall`; `Fenced`: transition active `"Asking"` branches -> `"Overdue"`
            (`askedCarrierIdx = None`); drop late `CarrierLanded` / `CarrierFailed` while `"Second" | "Fenced"`.
        Overdue `News` | `GiveUp` | `Input.ConnectionRestored` | `OwnershipChanged("Owner")`   when `"Owner" |
            "SingleTab"`, first reconcile any `News` confirmations / `Held` settlements; skip launching carrier `[0]`
            if no `Confirming` / `Held` branch remains unresolved! Else reset remaining active `asks = 1` /
            `heldAsks = 1`, `triedCount = 0`, `heldTriedCount = 0`, `reask = false`, `heldReask = false`,
            `status = "Asking"`, `heldStatus = heldStatus.map(() => "Asking")`, `askedCarrierIdx = Some(0)` -> ask
            carrier `[0]` (`step.ts:289` routes `ConnectionRestored` to `store` too).
        any                   `Life.Disposing` | `Confirming + Tombstone`      `Tombstone` clears `confirming` (and
            reconciles `"Both" -> "Held"`); `Disposing` stops new asks keeping `unconfirmed`; disposal `end()` clears.

    MarkTable = `world.marksByRecord` per record and Attempt (owner: `core/entity-marks.ts`)
        (Unifies `AlsoChanged` into `EntityRecord.unconfirmed`; `Delete` populates `fields = meta.valueFields`;
        `EntityMark.Quiet` stores `base: number` alongside `attempt`, `fields`, `basedOn`, `guarded`, `contract`,
        `removal`!)
        State                   Input                                          Next
        Held                    its own Attempt succeeds                       removed.
        Held                    a frame                                        unchanged.
        Held (givenUpAt: None, predicting: true)   forced repair settles (noCarrier / exhausted)   Held (givenUpAt:
            None, predicting: false) (`RecordQueueTable` `releaseHeld` ends UI predictions cleanly).
        Held                    release, ignore, cancel's end, forget, yield   Held { givenUpAt: now }; calls
            `marks.requestForced(ek)` strictly BEFORE `queues.keep` (`I12`).
        Held { givenUpAt: s }   read/repair asked >= s lands, OR running       Quiet { base: landed/asked, ... }:
            repair settles, OR later `Patch` success carrying every field      unconfirmed on touched fields
            when `m.removal === false`                                         (`Patch` NEVER clears `Delete`!).
        Held { givenUpAt: s }   a frame                                        unchanged.
        Quiet                   same or other Attempt succeeds / read >= base  guarded proof (`> basedOn` or matching
            key, cleared by `Patch` only when `m.removal === false`), OR `m.basedOn === None` / unversioned read at
            `asked >= m.base` (even when carrier returns absent/unlisted!) -> removed (never pin GC past
            `entityGcTime`!); reload wipes `Quiet`.
        Quiet                   `Tombstone` (versioned > stored or landed)     removed cleanly.

    RepairChainTable = one answer's repair (owner: `core/entity-answers.ts`)
        `Trailing = "None" | "Repair" | "Refetch"` (join: `Refetch > Repair > None`).
        State                   Input                                          Next / effect
        Idle                    Due("Repair") / Refetch                        Refetch bypasses `repairSlots` (`4`) ->
            `Running("Refetch", chainGen += 1)`; Repair takes slot if free (`Running("Repair", chainGen += 1)` so
            stale in-flight `O.x.more` drops `ReadReplaced`!) else `Waiting("Repair", "None")`.
        Waiting(k, trailing)    Due(incoming)                                  `k = max(k, incoming)`; if `"Refetch"` ->
            immediately promote bypassing `repairSlots` (`chainGen += 1`)!
        Running(k, gen,...)     Page1Land(own, parts, value?, next, hasMore, p1Asked, now)   if `gen !== chainGen ||
            p1Asked !== run.p1Asked`: drop `ReadReplaced` leaving active `run` untouched!; else if `p1Asked <
            minAsked || (answer.state._tag !== "Pending" && p1Asked < answerAsked(answer.state))`: drop `ReadReplaced`,
            `Idle` (`-> trailing`); else if `answer.state._tag !== "Landed" || answer.pages.length <= 1 || next ===
            null || !hasMore` (single-page settle!): replace `answer.pages = [p1]`, clear `heldMoreEntries`, `landedAt =
            now`, `lastError = None`, `chainGen += 1`, `staleAfter = run.dirtySinceStart is Some(r) ? Marked(r) :
            lastDeltaPos > p1Asked ? Marked("delta") : At(now + staleTime)`, `Idle` (`-> trailing`); else (multi-page
            rebuild `P >= 2`, keeping `answer.pages[0..P-1]` & `chainGen` intact!): set `run.buf = [p1]`,
            `run.p1LandedAt = Some(now)` and launch private `StoreCall(k = 2, cursor = next, gen)`.
        Running(k, gen,...)     Page1Land(external, p1Asked)                   if `p1Asked >= minAsked && p1Asked >=
            run.p1Asked && (answer.state._tag === "Pending" || p1Asked >= answerAsked(answer.state))`: adopt external
            page 1, clear `heldMoreEntries`, `lastError = None`, `chainGen += 1`, free `repairSlots` immediately
            (`Idle`), drop old `buf`, committing `staleAfter = run.dirtySinceStart is Some(r) ? Marked(r) : lastDeltaPos
            > p1Asked ? Marked("delta") : At(now + staleTime)`; immediately start `trailing` if `trailing !== "None"`
            (or `"Repair"` if `lastDeltaPos > p1Asked`); else drop stale `ReadReplaced` (`stale` derived cleanly from
            `staleAfter`).
        Running(k, p1Asked,...) Delta(deltaPos, `Due("Repair")` OR `.staleOnChange()` OR `"resume"`/`"peer"`)
            `lastDeltaPos = max(lastDeltaPos, deltaPos)`, set `dirtySinceStart = Some(reason)` (where
            `.staleOnChange()` keeps `trailing` unchanged; `Due("Repair")` sets `trailing = max(trailing, "Repair")`);
            complete swap then run `trailing`.
        Running(...)            `Invalidate(pos)` | `O.x.refetch`              bump `minAsked`, `lastDeltaPos = max(
            lastDeltaPos, pos)`, & `chainGen`, ABORT `buf` (`Operations.R4`), restart page 1 cleanly as
            `Running("Refetch", chainGen, newP1Asked)` (dropping any in-flight pre-abort `MoreLand` as `ReadReplaced`).
        Running(paged)          PageKLand(k >= 2, gen, private `StoreCall`)    require `gen === chainGen && p1Asked >=
            run.p1Asked && p1Asked >= minAsked` (else drop `ReadReplaced` without clobbering active `run`!); append to
            `buf`; if `nextCursor === null` settle early; at end if `p1Asked >= answer.minAsked && (answer.state._tag 
                ===
            "Pending" || p1Asked >= answerAsked(answer.state))` swap `answer.pages = buf`, clear `heldMoreEntries`,
            `landedAt = run.p1LandedAt`, `lastError = None`, `chainGen += 1`, `staleAfter = run.dirtySinceStart is
            Some(r) ? Marked(r) : lastDeltaPos > run.p1Asked ? Marked("delta") : At(run.p1LandedAt + staleTime)`,
            `Idle` (`-> start trailing`); else discard stale `buf`, `Idle` (`-> start trailing`).
        Running                 Page1Fail(GoneTag | DeniedTag, p1Asked, now)   if `gen !== chainGen || p1Asked !==
            run.p1Asked`: drop `ReadReplaced` leaving `run` untouched!; else if `p1Asked < minAsked ||
            (answer.state._tag !== "Pending" && p1Asked < answerAsked(answer.state))`: drop `ReadReplaced`, `Idle`
            (`-> trailing`); else swap cleanly to `Gone(tag, p1Asked)` | `Denied(tag, p1Asked)` (dropping stale
            `pages` & clearing `heldMoreEntries`), `landedAt = now`, `lastError = None`, `chainGen += 1`,
            `staleAfter = run.dirtySinceStart is Some(r) ? Marked(r) : lastDeltaPos > p1Asked ? Marked("delta") :
            At(now + staleTime)`, drop `buf`, `Idle` (`-> start trailing`).
        Running                 Page1Fail(non-tag) | PageKFail(err, k >= 2)    if `gen !== chainGen || p1Asked !==
            run.p1Asked`: drop `ReadReplaced` leaving `run` untouched!; else if `p1Asked >= minAsked &&
            (answer.state._tag === "Pending" || p1Asked >= answerAsked(answer.state))`: keep previous `answer.state`
            (`Landed`/`Gone`/`Denied`) intact, set `lastError = Some(err)` & `staleAfter = Marked("error")`, drop `buf`,
            free `repairSlots` -> `Idle` (`-> start trailing`).
        any                     Leave (`holders(aid) === 0`) / `Disposing` / `Input.StepDownSecond() | Fenced`
            increment `chainGen += 1`, reset `Waiting | Running` -> `Idle` (freeing `repairSlots` immediately); discard
            late responses while `"Second" | "Fenced"` via `chainGen`!

    ListenTable = a `StoreListen` batch or gap against the store (owner: `core/entity-listen.ts`)
        Record state            Frame / Event                                  Effect
        absent                  `Entity.delta` / `Entity.row`                  Present (`delta` missing runtime version
            drops only that frame via `VersionRequiredOnDelta` + `Act.InvalidUpdate`); GC after `entityGcTime`.
        absent                  `Entity.delete`                                versioned `Tombstone(version)`;
            unversioned `Tombstone(version: None, pos)` held ONLY by `entries.oldestRunning` (`.carries` too!), NEVER
            pinned past `entityGcTime` by `Landed` answers.
        Present | Tombstone     `Entity.delta` / `Entity.row` / `Entity.delete`  versioned `compareEntityVersion`; equal
            differing -> `ContestTable`; unversioned check `UnechoedWrite` equivalence & doubt.
        batch frames            same batch consolidation                       `Entity.delete(v)` supersedes prior
            deltas/rows at `<= v`.
        unversioned, unechoed   echo check (`world.lanes` U `world.displaced`) cleared on echo; `listen.unsent` receives
            `settled = !letGo && !settling` so displaced `Cancelling` keeps echo protection until actual exit!
        CollectDue              entity GC collects `ek`                        `delivered.delete(ek)` (bounded memory!).

composition
    flow
        Offers & Needs seams integrating EntityStore into Records (`FORMAT = 10`), Operations (T172 displaced settles),
        Hydration (`R13`), Inspection (`RuntimeCut.domains`), and Multi-Tab Host (`TabChannel`, `SnapshotDeps` `R25`).

        - **Offers** `CacheKey` (`Entry | Entity | Answer`), `SavedEntity` (`SavedEntityField`, required 
            `Tombstone.version`
            — versionless stay RAM-only), `SavedAnswer`, `SavedClaim` (`kind`, `meta.version` `basedOn`), and
            `EntityRefRows`.
        - **Offers** `entity`, `entity.pick`, `entity.where`, `Entity.isDeleted`, overloaded `Entity.delete`,
            `domain`, `Domain.outcomes`, `read.{one,list,derivedFrom}`, `.carries`, `write.fields`, `.alsoChanges`,
            `.staleOnChange()`, `.denied`, plural `.gone`, `serverMatches(input, fields)`, `O.<Domain>.invalidateAll`,
            `PlacedReadHandle.clear`, `ReadHandle.clear`, `Entity.get`, `Domain.entry.get`, `DerivedAnswerView`, and
            `cp.entity`.
        - **Offers** `StoreListen` `onBatch` / `onGap`, `compareEntityVersion` (@spec.Hydration.R13), and `TabChannel`
            `peerSync` (`BatchLanded` / `ReadObserved` / `AnswerInvalidated` / `WorkAdvisory`).

        Required codebase & Spec amendments on merge:
        - `Records` / `record-key.ts` & `record-shape.ts`: bump `FORMAT = 10` (over live `9`), widen `envelopeOf` to
            `[6, 7, 8, 9, 10]`, accept `[9, 10]` on cache records (discarding old domain array blobs in `entry/*` at
            `Boot` and `Adopt`), keep `SavedClaim.kind` + required `Tombstone.version`, add `CacheKey.Answer`,
            `SavedAnswer`, `SavedEntityField { absent: true }`, `Mark.Answer`, `Dormant` retention in
            `world.dormantCache`, and `meta.version` codec for `SavedClaim.basedOn`.
        - `Operations` / `lanes.ts`, `lane-displaced.ts`, `step.ts:289`, `entity-store.ts:223`, `evidence-of.ts`,
            `evidence.ts`: `lanes.ts#settle` and `lane-displaced.ts` and `forgottenAnswered` pass `cells.ts` `delivered`
            outcome (`Move.Answer`) to `EntityStore` (`T172`); `step.ts:289` routes `ConnectionRestored` to `store`;
            `entity-store.ts:223` uses `landedPos = tx.mintPosition()` instead of `head.started` for settled
            unversioned `Present` and `Tombstone` writes; `evidence-of.ts:122-126` & `evidence.ts:194-198` widen
            `Act.InvalidUpdate` / `Evidence.InvalidUpdate` (`actor: Option<Who>`; + `InvalidKey` `:127-133`/`:201-207`
            if needed; leaving `CleanupOf` on `CleanupFailed` `:88`/`:131-136` untouched!) for headless `StoreListen`
            (`evidence-of.ts:103` widens `ReadReplaced`); `contract-types.ts:560` widens `CommitContextOf.basedOn` to
            `EntityVersion`.
        - `EntityStore` baseline fixes / `entity-listen.ts:52-63` (`unsent` `settled` arg + `displaced` echo scan +
            same-batch `Delete(v)` fold), `entity-collect.ts` (keep versioned unheld `Tombstone`, respect
            `oldestRunning`, sweep `unechoed`), `disposal.ts:61-97` (`Life.Disposing` `started()` `:76` cancels running
            repair + keeps writes settling until `end()` `:61` clears `Disposed`), `entity-record.ts:129-137` &
            `entity-marks.ts:206` (`EntityMark.Quiet` + `releaseHeld(ek, attempt)`), `entity-answers.ts` (normalize
            records, clear `Gone` `pages`).
        - `Host` / `tx.ts`, `snapshot.ts`, `publication.ts`, `inspect-cut.ts`, `react-trace.ts`: replace
            `touchedAll = true` in `tx.setEntityStore` with `SnapshotDeps` (`O(affected)` via `publishedCut` cell);
            fix `react-trace.ts:136` `selectViewOnce` & `inspect-cut.ts:501` and expose full `RuntimeCut.domains`.

rules
    Static    checks (`core/checks.ts` CHECKS)
              Existing: WrongKind, DuplicateEntityId, DuplicateDomainId, DuplicateDomainOperation,
              DuplicateByKeyLoader, UndeclaredEntity, GoneWithoutKey, InvalidVersionField, DeleteVersionMissing,
              VersionInFilter, VersionInOrder, VersionInPatch, IncompleteOrderTail, UncoveredReadInput,
              UndeclaredPredictTarget, InvalidWriteKeySelection, CallSiteOptimisticOnDomain,
              DomainWriteCancelConcurrency, ListenRequiresEvery, GuardedUnbound, GuardedWithoutVersion,
              GuardedWithoutTarget.
              NEW (Rev 3): GoneDeniedOverlap, ReservedDomainOperationName, ServerMatchesReadsNothing (WARNING),
              ListenUnversionedWarn (WARNING).
    Runtime   FlowError / Diagnostic codes (`core/catalog.ts` CATALOG)
              Existing: Defect (`ListenerThrew`), StorageFailure, InvalidConfiguration, EntityDiscarded, FieldDropped,
              SchemaValidation, SecondTabNoPersistence.
              NEW (Rev 3 / Multi-Tab): ModuleDisabled (also in `Decline`), OwnershipLost.
    Evidence  Act / Evidence trace records (`core/evidence-of.ts` & `core/evidence.ts`, outside CATALOG)
              Existing: InvalidUpdate, Stale, ContestedField, HiddenOrder, VersionRequiredOnDelta, PredictionFault,
              RecordHeld, RepairOverdue, GuardContradicted, ReadReplaced (`core/evidence-of.ts:103`, widened to entity
              and repair staleness).

realization typescript
    Modules under packages/flow-state-v3/src/
        src/entity.ts, src/entity-types.ts         entity, .pick, .where, RecordRefs, EntitySnapshot,
            Entity.isDeleted, PatchInstruction, overloaded DeleteInstruction
        src/domain.ts, src/domain-types.ts         domain, Domain.outcomes (defaults), .carries/.alsoChanges/.denied,
            AnswerView, DerivedAnswerView, `ReservedDomainOperationName`
        src/handle-types.ts, src/contract-types.ts PlacedReadHandle.clear, ReadHandle.clear, `CommitContextOf.basedOn`
        src/core/tx.ts                             `tx.mintPosition()` using `world.counter`
        src/core/entity-record.ts                  FORMAT = 10 CacheKey, SavedEntityField, SavedAnswer, SavedClaim
        src/core/entity-version.ts                 compareEntityVersion + schemaEquivalence (@spec.Hydration.R13)
        src/core/entity-answers.ts                 normalized AnswerRecord, AnswerTable, RepairChainTable, RepairHeap
        src/core/entity-eval.ts                    3-valued evalWhere, HiddenOrder, nested Map eqBuckets
        src/core/entity-snapshot.ts                EntitySnapshot pure reader (`host/snapshot` wraps `entityReaderAt`)
        src/core/fate.ts                           pure S2-S5 `Fate` classification (`core/entity-store.ts` &
            `incarnations.ts` own runtime `dormantCache` + `dormantClaims`)
        src/core/entity-store.ts                   World EntityStore engine, peerSync, invalidateAll, GC/disposal
        src/core/entity-listen.ts                  StoreListen onBatch/onGap + pruning + same-batch Delete fold
        src/core/entity-queues.ts                  record queues, kept claims, the yield check
        src/core/entity-judge.ts, entity-marks.ts  judge, ForcedRepair, ConfirmingTracker, Bug 5C carrierOf/releaseHeld
        src/host/snapshot.ts, host/publication.ts  `entityReaderAt` + `SnapshotDeps` (`@spec.Host.S27`, `R25`)
        src/host/react-trace.ts, host/inspect-cut.ts `selectViewOnce`, RuntimeCut.domains `{ entities, answers, listen 
            }`
        src/host/testing/domain-testing.ts         cp.entity, domainPropertyOptions, audit refetch verifier

    Core constraints
        Pure and synchronous inside src/core/: no Effect runtime, promises, timers, JSON.stringify, runtime typeof,
        clock reads, or module-level mutable state. Zero erased types exported per census.test-d.ts.

coverage
    @R1    enforced_by [@I1, @I4, @I5]      proven_by [@T1, @T2, @T13]
    @R2    enforced_by [@I2]                proven_by [@T3, @T4]
    @R3    enforced_by [@I3, @I4]           proven_by [@T1]
    @R4    enforced_by [@I5]                proven_by [@T2, @T13]
    @R5    enforced_by [@I2, @I6, @I7]      proven_by [@T3, @T4]
    @R6    enforced_by [@I7, @I9]           proven_by [@T4, @T5]
    @R7    enforced_by [@I19]               proven_by [@T6]
    @R8    enforced_by [@I10, @I11]         proven_by [@T7, @T13]
    @R9    enforced_by [@I12]               proven_by [@T8, @T14]
    @R10   enforced_by [@I13]               proven_by [@T9]
    @R11   enforced_by [@I8, @I14, @I15]    proven_by [@T10]
    @R12   enforced_by [@I16]               proven_by [@T11]
    @R13   enforced_by [@I18, @I21]         proven_by [@T11, @T12, @T14]
    @R14   enforced_by [@I18]               proven_by [@T7, @T12]
    @R15   enforced_by [@I9, @I17]          proven_by [@T5]
    @R16   enforced_by [@I20]               proven_by [@T12]

tests
    T1  RefRows totality and FORMAT = 10 alphabet mutation: checks `SavedEntityField` `{ absent: true }`, all-optional 
        `EmptyHeld`, `SavedAnswer`, `SavedClaim` `Date`/`bigint` `basedOn`, FORMAT 9 domain `entry/*` discard, and
            lazy `Dormant` preservation without `EmptyHeld` false discards. [@I3, @I4]
    T2  Tombstone GC & `.carries` `oldestRunning`: versioned `Tombstone(version)` blocks `<= v`; unversioned 
        `Tombstone(version: None, pos = landedPos)` blocks `asked <= pos`, tracks `.carries`, `RepairChain`, &
            `ForcedRepair` via `oldestRunning`, and is never pinned past `entityGcTime` by `Landed` answers. [@I5]
    T3  Cross-identity H8 reload, Forget, retargetHeldLane & already-heard Held recovery across `Dormant` -> `Adopt`. 
        [@I2, @I6, @I7]
    T4  Multi-record deadlock freedom, numeric mintSeq & basedOn rebase, and `EntityStepOrder`. [@I6, @I9]
    T5  Pure overlay & checkReplays fault isolation, plus `EntityView.missing` excluding confirmed `Absent` and intake 
        normalizing explicit `undefined` -> `FieldValue.Absent`. [@I9, @I17]
    T6  Three-valued filter golden table (confirmed `FieldValue.Absent` is deterministic: `isNull` -> `Yes`, value 
        comparisons -> `No`; only unfetched missing fields -> `Maybe`), `HiddenOrder` downgrade, and `.carries` 
        filtering.
            [@I19]
    T7  `RepairChainTable` & `AnswerTable` adversarial traces: no circular `pages[0]` anchor hold; separate `landedAt` 
        & `staleAfter`; clean `Gone`/`Denied` (`stale: false`); `trailing` lattice `Refetch > Repair > None`; 
        slot-exempt `Invalidate`/`Refetch` aborting pre-invalidation `run.pages` buffers; private `StoreCall` `k >= 2`
            `chainGen` guard; `O.x.more` `NonTagFailure` isolated from `RepairChain.buf`; `Leave` (`holders === 0`)
            freeing `Running` `repairSlots`; `(Gone | Denied)` `(NonTagFailure | More | state._tag !== "Landed")`;
            `.staleOnChange()`. [@I10, @I11]
    T8  `Confirming` & `MarkTable`: sequential `Entity.fields` `reask` (`confirming.asks = 1`, `triedCount = 0` without 
        clobbering `RepairAsk`), piggyback `asked > sincePos`, bounded multi-carrier loop (`triedCount <
            carriers.length`, never wiping fields), transient `500` non-wipe -> `Overdue`, `ConnectionRestored` retry,
            `Patch` `quietCarried` preserving `Delete` marks (`m.removal === false`), unguarded `Quiet` clear on read 
                `>=
            base`, `Bug 5C` `noCarrier` (preserving confirmed truth while releasing held queues) + eager+lazy `Adopt`
            `restoredHeld` queue release. [@I12]
    T9  StoreListen consolidation, pruning & T172: same-batch `Delete(v)` supersedes prior frames; `delivered` pruned 
        at `CollectDue`; `world.displaced` visible to `echoed` / `claimsOn` (`EntityMark.predicting` respected!) /
            `heldRecords`; `BoundPassed` notifies `store.laneMoved`. [@I13]
    T10  Hydration R13 & Dormant Adopt (`merge.test.ts` + `lazy.test.ts`): `sensitive` keys/PKs excluded, React SSR 
         overlay (`react-overlay.ts`), `Pending -> Landed` install, clock-skew `landedAt`, `world.entityHydrateDirty`,
             `Tombstone(version: None)` survival, `Equal` -> `ContestedField`, `Dormant` claims marking `uncertain: 
                 true`,
             and atomic collision rollback at `Adopt`. [@I8, @I14, @I15]
    T11  Public type pins & census (`tests/types/entity-domain.test-d.ts`): `Entity.pick`, `Entity.where`, 
         `write.fields`, `.carries`, `.alsoChanges`, `.staleOnChange`, `.denied`, plural `.gone`,
             `O.Domain.invalidateAll`, `ErasedIn = never` in `census.test-d.ts`. [@I16, @I18]
    T12  Step-12 fixtures (`transfers`, `kanban` 1,024 cards / 8 boards, `chat`) & `RuntimeCut.domains` inspection 
         verifying full `{ entities, answers, listen }` cut without `"entity/"` prefix leak. [@I18, @I20]
    T13  T172 displaced-settle `StillUnknown` + `forgottenAnswered`: displaced `Resending` failing network preserves 
         `Held` mark, calls `marks.requestForced` before `queues.keep`, keeps `listen.unsent` echo watch until actual
             exit, and recovers via `ForcedRepair`. [@I1, @I5, @I10, @I12]
    T14  Cross-tab `TabChannel` & `SnapshotDeps` (@task.V3.T27 seam): claim-scoped `BatchLanded`, `ReadObserved` 
         (all-parts/carried/PK + `ownerEntityTouchSeq` seq guard + `isPeerObserved: true` never confirming `Owner`),
             `AnswerInvalidated`, `WorkAdvisory`, `SyncResponse`, suppressed `RepairHeap` on all `Second` tabs while
             `Owner` exists, `priorClaim > bootClaim || interveningClaimed` `Promote` cleanup, non-flooding
             `Marked("peer") || Marked("resume")` on hidden/resumed tabs, and `O(affected + expired)` updates to
             `Entity.get` / `Domain.entry.get` / `resource.get` (`useView` synchronous active `getSelected()` commit
             + `publishedCut.cutSeq` mount recheck + unprimed imperative subscribers) at deterministic `now`.
             [@I12, @I21]
