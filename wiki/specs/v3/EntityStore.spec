spec EntityStore
status        proposed
basis         Converged Rev 3 Spec resolving @task.V3.T24, @task.V3.T125 (H12), @task.V3.T126 (H8), @task.V3.T171
              (@proposal.entity-store-rev3), @task.V3.T172 displaced-settle, @spec.Hydration R13, @spec.Host R25,
              and Multi-Tab @proposal.multitab-coherent-handover, Q1-Q6 [decided: user 2026-11-27] and Rev 3
              decisions [decided: agent design-lead 2026-12-01]; revisable when building shows wrong, logged in
              wiki/specs/specs.log.
location      packages/flow-state-v3/src
provides      entity, entity.pick, entity.where, domain, read, write, listen, and, or, not, eq, oneOf, contains,
              between, overlaps, gt, gte, lt, lte, isNull, serverMatches, asc, desc, CacheKey, SavedEntity,
              SavedAnswer, SavedClaim, EntityRefRows, EntityPick, EntityView, AnswerView, EntityDeleted,
              domainPropertyOptions, O.Domain.invalidateAll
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
        must    [decided: agent design-lead 2026-12-01] Why: duplicating row arrays inside cached reads caused field
                drift, circular anchor holds, and broken `Gone`/`Denied` freshness. Reverse: keep raw list blobs.
                One Runtime store holds at most one confirmed record state per `(entity, keyText)`, partitioned per
                non-primary-key field (`FieldValue` Value | Absent, `version?`, `foreignAt?`). Domain read `Answer`s
                (`Pending | Landed | Gone | Denied`) hold ordered `EntityKey` parts, cursors, `hasMore`, `landedAt`,
                `staleAfter`, `error?: unknown`, and secondary `more` holds (never holding anchor `pages[0]`!).
                `answer.stale` is derived purely from `(state, run._tag, staleAfter, now)`: `Pending` -> `false`; clean
                `Gone` / `Denied` -> `staleAfter = At(now + staleTime)` (`stale: false`); non-tag refetch error
                preserves stale `Landed` items with `error` set. Views join confirmed base (`FieldValue.Absent` omitted
                from `missing`, `contested` fields surfaced in `EntityView.contested`) with live predictions.

    R2  Optimistic claims live solely in lane heads
        source  @plan.Persistence.O2, @task.V3.T126 (H8).
        must    Predicted field changes and deletes never persist in EntityStore records. Active claims live strictly
                inside their owning Head.claims (keys, kind, touched fields, optional basedOn; never predicted values).
                Deleting, cancelling, superseding, leaving, or forgetting a lane head removes all its claims in the
                same Tx step so no gone head ever strands an unconfirmed field, with one exception: a head released
                (a cancel's end, an ignored or bare unknown) while its forced repair runs keeps its claims in memory
                until that repair settles, then they go [decided: agent requirements 2026-11-28]. Why: case: a lost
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
                `EmptyHeld`). `FieldDropped` / `EntityDiscarded` report via `Reported` [decided: agent orchestrator
                2026-11-28]. Why: one way to report. Reverse: dedicated evidence tags.

    R4  Versioned tombstone guard, `.carries` `oldestRunning`, & single RuntimeDefaults GC
        source  @plan.EntityDomains.O1, @proposal.entity-store-rev3.
        must    Confirmed deletes on versioned entities persist `Tombstone { version }` until
                `RuntimeDefaults.entityGcTime` while blocking stale reads or frames at equal or lower version. Confirmed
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
                active pre-invalidation `run.pages` buffers (`@spec.Operations.I7/I9/R4`). Rebuild pages `k >= 2` use
                private `StoreCall` (zero cascade I10; never sharing active `O.x.more`), landing `more` enforces `asked
                >= minAsked && asked >= pages[0].asked`, and `Gone`/`Denied` tags only swap out `Landed` pages at
                `k === 1` (not page `>= 2`). Failed pages preserve previous `Landed` items stale with transient
                `lastError` set (`Gone`/`Denied` store semantic tag cleanly). Cross-tab `BatchLanded` marks hidden
                `Second` answers `Marked("peer")` without flooding N-tab repairs.

    R9  Forced repair, `Confirming`, T172 `StillUnknown`, & Bug 5C carrier/queue fixes
        source  @plan.EntityDomains.O1, @proposal.entity-store-rev3.
        must    Unknown endings (`Unknown`, `StillUnknown`, `Cancelled` — including displaced settles, `BoundPassed`,
                and `forgottenAnswered` via `cells.ts` `delivered` `Move.Answer`, `@spec.Operations` T172 fix) retain
                `Held` marks, keep `world.displaced.values()` visible to `claimsOn` (reading `EntityMark.predicting` in
                `keptClaims`), `heldRecords`, and `echoed`, and call `marks.requestForced(ek)` BEFORE `queues.keep(head,
                isUnknown)` while passing `settled = !letGo && !settling` to `listen.unsent`. `world.confirming` runs
                orthogonally beside `world.forcedRepairs` (`Asking`/`Overdue`) so sequential `Entity.fields` writes and
                `Held` repairs never clobber each other: tracking `sincePos`/`reask`, resetting `asks = 0` per write,
                requiring `inFlight.asked > sincePos`, advancing `triedCount` on omitting or failed carriers without
                wiping fields on 500s, honoring `asks < forcedRepairMaxAsks` (`3`), retrying `Overdue` on
                `Input.ConnectionRestored`, and clearing cleanly on `Tombstone`. `Delete` marks populate `fields =
                meta.valueFields`, `Patch` `quietCarried` NEVER clears a `!m.removal === false` mark
                (`entity-marks.ts:291`), `carrierOf(ek)` extracts PK values from `EntityKey` even when uncached, and
                `settleForced` pops matching `Held` entries via `queues.releaseHeld(ek, attempt)` at ANY queue index
                (preventing BOTH `Bug 5C` `noCarrier` and eager+lazy `Adopt` `restoredHeld` queue deadlocks!).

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
                (`Entity.delete | Entity.delta | Entity.row`, never versioned `Entity.patch`), `.alsoChanges`
                (`Entity.all | Entity.where | Entity.fields` or standalone read target), `.staleOnChange()`, `.denied`,
                plural `.gone`, 2-arg `serverMatches(input, fields)` (`ServerMatchesReadsNothing` warn on 1-arg),
                `O.Domain.invalidateAll`, `AnswerView<R, E>` (`Pending | Landed | Gone | Denied` + `error?`), and
                `EntityView` (`contested`, confirmed `Absent` omitted from `missing`) infer clean (`census.test-d.ts`).

    R13  Passive snapshots, `SnapshotDeps` O(affected + expired), `TabChannel` coherence, checkpoints, property audit
        source  @plan.EntityDomains.O2, @plan.EntityDomains.O4, @plan.Testing.O6, @spec.Host.R25.
        must    `Entity.get`, `Domain.entry.get`, and `cp.entity` read passively (`entityReaderAt` with deterministic
                cut `now`) recording `(EntityKey, AnswerId, earliestStaleAt)` into `SnapshotDeps` (swapped atomically
                post-compute) so `tx.setEntityStore` never sets `touchedAll = true` and `publication.ts` updates
                in `O(affected + expired)` at cut `now`. Multi-Tab `TabChannel` syncs `BatchLanded`,
                `AnswerInvalidated`, and `WorkAdvisory` (full replacement per broadcast, `Owner -> Second`), plus
                `ReadObserved` (`Second -> Owner` guarded by `ownerLastTouchSeq[ek] <= afterBatchSeq`,
                `afterInvalidationEpoch`, ignored for lazy un-adopted entities; `ramOnly*` cleared on `Promote` if IDB
                `diskClaim > bootClaim`).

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
        `Records.spec:345-346` `Held` and `Tombstone` free of persisted `at`, omit `gcTime` on `entity(...)`, and
        govern both unheld confirmed records and versioned tombstones via one `RuntimeDefaults.entityGcTime` (defaulting
        boot-restored unheld clocks `unheldSince := now`).
        Why: avoids competing expiration clocks against `resource.gcTime` and preserves existing `Records.spec` shapes.
        Reverse: add `gcTime?` on `entity(...)` and store `at: Schema.Finite` inside `SavedEntity`.
        outcome  B: single `RuntimeDefaults.entityGcTime`; no `entity.gcTime` option and no persisted `at`.

    Q2  **`FORMAT = 9` after `Streams` `8` and no `DisplacedAttempt.claims`** [decided: user 2026-11-27; FORMAT = 9 
        superseded by Rev 3 FORMAT = 10 (@proposal.entity-store-rev3) [decided: agent design-lead
        2026-12-01]]: original Q2 widened `envelopeOf` to `[6..9]`; Rev 3 extends to `FORMAT = 10` (`envelopeOf`
        `[6..10]`, cache `[9, 10]`) keeping `DisplacedAttempt.claims` omitted and live `SavedClaim.kind` intact.
        Why: `core/cells.ts:285,287` never moves cancel into `displaced`, and Rev 3 needs `SavedAnswer` + `Absent`.
        Reverse: persist optional `claims` inside `DisplacedAttempt` or drop `SavedAnswer` back to `FORMAT = 9`.
        outcome  B (`FORMAT = 10` extending `Q2` `FORMAT = 9`): `Head.claims` + `EntityRecord` + `SavedAnswer`.

    Q3  **Confirmed base + `uncertain: true` on restored `Held` heads** [decided: user 2026-11-27]: restored `Held` 
        claims carry no saved prediction values (`Records.spec:783`) and invoke no callbacks on boot or `O.x.retry`
        (`Records.spec I14`), surfacing confirmed base plus `uncertain: true` and `unconfirmed` flags until forced
        repair or retry settles.
        Why: strictly preserves install silence and `retry` determinism without regenerating unconfirmed estimates.
        Reverse: re-invoke pure `predicts` lazily after boot over restored base from `head.input`.
        outcome  A: confirmed base + `uncertain: true` + `unconfirmed` per touched field; zero boot/retry predictions.

    Q4  **First-class `Entity.order` helper and `Entity.Order.Type`** [decided: user 2026-11-27]: provide 
        `Entity.order((r, { asc, desc }) => [...])` on the entity face enforcing total `primaryKey` tail ordering at
        helper creation plus `typeof Entity.Order.Type` for shared module boundaries.
        Why: closes `dispatch-desk` `ticket.domain.ts:45-46` ergonomics gap with zero manual parameter annotations.
        Reverse: expose type-only `EntityOrder<E>` requiring per-helper annotation.
        outcome  A: `Entity.order(...)` builder + `typeof Entity.Order.Type`.

    Q5  **Accept both `Bound` ops and `Domain` objects inside `operations: ({ E }) => ...`** 
        [decided: user 2026-11-27]: keep `definition.ts:152` `operations: ({ E }) => ({ ... })` callback shape and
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
    StateInventory = Each mutable EntityStore field has one owning module and deterministic step order:
        S1  `world.entities` (`Map<EntityKey, EntityState>`): owner `core/entity-store.ts`. Writers boot admit,
            EntityJudge, `collectDue`, `disposal.ts#end()`. Persisted as `SavedEntity`.
        S2  `world.claimsByRecord`, `world.claimsRev` (derived index from `Head.claims` + `world.displaced` +
            `dormantClaims`): owner `core/entity-store.ts`. Rebuilt when heads join/settle/release/retarget/forget.
        S3  `world.recordQueues` (`Map<EntityKey, RecordQueueEntry[]>`): owner `core/entity-queues.ts` (RAM only).
        S4  `world.marksByRecord`, `world.forcedRepairs`, `world.confirming`: owner **`core/entity-marks.ts`**.
            Orthogonal `ConfirmingTracker` + shared `Asking`/`Overdue` executor (`Held` rebuilt from `Head`).
        S5  `world.entityAnswers` (`Map<AnswerId, AnswerRecord>`) + `answersByRecord` / `answersByEntity` /
            `derivedByEntity` + `repairQueue` / `repairInFlight`: owner `core/entity-answers.ts` (`SavedAnswer`).
        S6  `world.unechoed` (`Map<EntityKey, Map<FieldName, UnechoedWrite>>`): owner `core/entity-listen.ts`.
        S7  `world.dormantCache`, `world.dormantClaims`: owner **`core/fate.ts`** (`Records.spec S4`; read by `Adopt`
            & `Forget`, marking loaded entities uncertain via `dormantClaims` without holding queues).
        S8  `world.remoteHeldKeys`, `world.ramOnlyEntities`, `world.ramOnlyAnswers`, `ownerLastTouchSeq`,
            `answerInvalidationEpoch`: owner `core/entity-store.ts` (multi-tab `TabChannel` & `Promote` state).
        S9  `world.entityHydrateDirty`, `world.nextMintSeq`, `world.storeDisabled`: owner `core/entity-store.ts`.
        S10 `SnapshotDeps` (`publication.ts`): owner `host/publication.ts` (`@spec.Host S27`; read-only tracker).

    WorldAdditions = pure EntityStore state, normalized Answer state, nested indexes, and Mark.Entity / Mark.Answer
        ```ts
        // lint-bomb clean: no *Shape symbols, no delimiter template BucketKey, Schema.optionalKey / Option only
        type WorldEntityFields = {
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
            readonly remoteHeldKeys: ReadonlySet<EntityKey>; // full-replacement WorkAdvisory from Owner
            readonly forcedRepairs: Map<EntityKey, RepairAsk>; // shared Asking / Overdue repair executor
            readonly confirming: Map<EntityKey, ConfirmingTracker>; // orthogonal Confirming PATCH field tracker
            readonly ownerLastTouchSeq: Map<EntityKey, number>; // monotonic batchSeq guarding unversioned ReadObserved
            readonly answerInvalidationEpoch: Map<AnswerId, number>; // guards stale peer ReadObserved answers
            readonly ramOnlyEntities: ReadonlySet<EntityKey>; // Second fresher reads preserved on Promote if no clash
            readonly ramOnlyAnswers: ReadonlySet<AnswerId>;
            readonly repairQueue: RepairHeap;
            readonly repairInFlight: Map<AnswerId, InFlightRepair>;
            readonly unechoed: Map<EntityKey, Map<FieldName, UnechoedWrite>>;
            readonly dormantCache: Map<string, DormantCacheEntry>; // unloaded lazy entity/answer records kept whole
            readonly dormantClaims: Map<EntityKey, ReadonlyArray<DormantClaim>>;
            readonly nextMintSeq: number;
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
        type StaleAfter = Data.TaggedEnum<{
            Unknown: {};
            Marked: { reason: "delta" | "invalidate" | "hydrate" | "resume" | "error" | "peer" };
            At: { time: number };
        }>;
        type AnswerRun = Data.TaggedEnum<{
            Idle: {};
            Waiting: { kind: "Repair" | "Refetch"; trailing: Trailing };
            Running: {
                kind: "Repair" | "Refetch"; p1Asked: number; p1LandedAt: Option<number>;
                dirtySinceStart: Option<string>; buf: ReadonlyArray<AnswerPage>; trailing: Trailing;
            };
        }>;
        type AnswerPage = {
            readonly asked: number; readonly landedPos: number;
            readonly cursor: Option<Json>; readonly next: Option<Json>; readonly hasMore: boolean;
            readonly parts: Map<EntityId, ReadonlyArray<string>>;
        };
        type AnswerRecord = {
            readonly id: AnswerId; readonly domain: DomainId; readonly entry: string; readonly keyText: string;
            readonly state: "Pending" | { _tag: "Landed"; pages: ReadonlyArray<AnswerPage> }
                | { _tag: "Gone"; error: string; pages: ReadonlyArray<AnswerPage> }
                | { _tag: "Denied"; error: string };
            readonly minAsked: number; readonly pendingDirty: Option<string>;
            readonly landedAt: Option<number>; readonly staleAfter: StaleAfter;
            // transient read error; cleared on Page1Land / Gone / Denied / Invalidate
            readonly lastError: Option<unknown>;
            readonly heldMoreEntries: ReadonlySet<EntryKey>; // NEVER holds pages[0] anchor entry
            readonly run: AnswerRun; readonly rev: number;
        };
        type RepairAsk = {
            readonly reason: "Held" | "Confirming" | "Both";
            readonly status: "Asking" | "Overdue";
            readonly asks: number; readonly askedAt: number;
            readonly triedCount: number; readonly lastSincePos: number;
            readonly heldSincePos: Option<number>; readonly heldReask: boolean;
        };
        type ConfirmingTracker = {
            readonly sincePos: number; readonly fields: ReadonlyArray<string>;
            readonly inFlightAskPos: Option<number>; readonly reask: boolean;
        };
        ```

    EntityRefRows = exhaustive decode table over SavedEntity, SavedAnswer, and SavedClaim
        1. cache.Entry.{contract,key,data,at}          -> Discard | Discard | Never | Dormant
        2. cache.Entity.{entity,keyText}               -> Discard | Discard | Never | Dormant
        3. cache.Entity.Held.fields[f].{value|absent}  -> Dropped | Dropped | Starts | Never
        4. cache.Entity.Held.fields[f].version         -> Dropped | Dropped | Starts | Never
        5. cache.Entity.Tombstone.version              -> Discard | Discard | Discard | Dormant
        6. cache.Answer.{domain,entry,keyText,pages}   -> Discard | Discard | Never | Dormant
        7. work.claims[i].{entity,keyText}             -> Dropped | Dropped | Never | Dormant
        8. work.claims[i].{kind,fields[f]}             -> Dropped | Dropped | Never | Never
        9. work.claims[i].basedOn                      -> Dropped | Dropped | Starts | Never
        Post-actions per row:
        - Row 1 & 6 (Entry / Answer): old FORMAT = 9 domain array blobs in `entry/*` Discard on Boot & Adopt;
            `gcTime` expired -> Discard; else Starts stale from `at`.
        - Row 2 & 3: confirmed `{ absent: true }` omits `FieldValue.Value` cleanly; empty `Held.fields: {}` is valid
            even on optional-only entities (no false `EmptyHeld` discard).
        - Row 7-9: `notLoaded` holds raw dormant claim bytes in `world.dormantClaims` (marking loaded records
            uncertain) until `Adopt`, at which point rows 8 & 9 validate: Patch strips `lacksName` fields (drops empty
            non-removal claim); `basedOn` decodes/encodes via `meta.version` JSON codec (`Date`/`bigint` intact;
            corrupt -> `None`).

invariants
    I1  Confirmed truth & derived views: EntityStore records hold confirmed fields (`Value` | `Absent` + optional 
        `version`); normalized `Answer`s hold ordered `EntityKey` parts, cursors, `landedAt`, `staleAfter`, and `error?`
        (never holding anchor `pages[0]`, never duplicating field blobs). `answer.stale` is derived purely from
        `(state, run._tag, staleAfter, now)`. [@R1, @R14]

    I2  Claims live exclusively inside Head.claims (`basedOn` encoded via `meta.version` JSON codec) and 
        world.claimsByRecord is derived from active live `world.lanes` + `world.displaced` + `dormantClaims` + released
        heads kept during forced repair (`I7`, `R9`); settled/superseded/cancelled/left/forgotten heads clear cleanly in
        the same step. [@R2, @R5]

    I3  No persisted `CacheKey` (`Entity`, `Answer`, `Entry`) or `SavedClaim` escapes `EntityRefRows`; `FORMAT = 10` 
        keeps `SavedClaim.kind` + optional `Tombstone.version` while adding `SavedAnswer` & `{ absent: true }`. [@R3]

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
        `run.pages` buffers; landing `more` enforces `asked >= minAsked && asked >= pages[0].asked`; `Gone`/`Denied`
        tags only replace `Landed` at `k === 1`. [@R8]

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
         answers }` without `touchedAll = true`; `entityReaderAt` uses deterministic cut `now`; `publication.ts`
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
                  `value`/`success` to `Flow.ignore`) into `operations: ({ E }) => ...` plus `Domain.entry.get` readers
                  and `O.Domain.invalidateAll` token.
        fails     InvalidConfiguration / `GoneDeniedOverlap` / `UncoveredReadInput` / `ListenRequiresEvery` /
                  `ServerMatchesReadsNothing` warning on 1-arg `serverMatches`.

    bootAndAdmitEntities(source, stored, now)
        requires  source in { Boot, SecondReadOnly, Promote(entries), Adopt(entry), Hydrate(token) }; compiled catalogs.
        ensures   decodes `CacheKey` (`Entity | Answer | Entry`) and `Head.claims` strictly via `EntityRefRows` at
                  `FORMAT = 10` (keeping `SavedClaim.kind` & optional `Tombstone.version`, discarding old `FORMAT = 9`
                  domain `entry/*` blobs at `Boot` AND lazy `Adopt`); sets `unheldSince := now` on Boot; stashes
                  lazy-only bytes in `dormantCache` / `dormantClaims`; under `SecondReadOnly` loads read-only and marks
                  remote `heldKeys` without emitting `Ended(Restored)`; on `Promote` reconciles read-only `persist:
                  true` actors from disk, preserves `ramOnlyEntities`/`ramOnlyAnswers` when fresher, and keeps
                  `persist: false` active `RecordQueue` slots intact (`I8`).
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
        ensures   1. Success: decodes `.one`/`.list`/`.confirms` rows; confirms per-field judge; marks unconfirmed
                  `Entity.fields` targets into `EntityRecord.unconfirmed` + `world.confirming`; triggers repair checks
                  & `.alsoChanges` targets; retires older claims; clears `Held` ONLY for this Attempt; `Patch`
                  `quietCarried` NEVER clears a `Delete` removal mark (`!m.removal`).
                  2. Definite Failure / NotSent / Superseded / Cancel / Leave: drops claims & predictions, pops
                  `RecordQueue`s (`queues.releaseHeld` on ANY index), preserves confirmed base; passes `settled =
                  !letGo && !settling` to `listen.unsent` so displaced `Cancelling` keeps echo watch until exit.
                  3. Unknown / `StillUnknown` / `Cancelled`: if non-displaced or settled displaced/forgotten unknown,
                  retains `Held` mark + live predictions (`EntityMark.predicting`), calls `marks.requestForced(ek)`
                  BEFORE `queues.keep(head, true)` (`I12`), and asks coalesced `ForcedRepair` via key-based
                  `carrierOf(ek)` (`Bug 5C` + `Adopt` `restoredHeld`).
                  4. Every ending executes `EntityStepOrder` first, then broadcasts `TabChannel.BatchLanded` /
                  `WorkAdvisory` when `Owner` (with `O.x.more` invalidated on `Owner` mutations).
        fails     InvalidUpdate / Defect on schema mismatch; sets storeDisabled if store invariant fails.

    applyReadResponse(answerKey, input, result, isRepair, isPagedStep, askedAtSeq, landedAt)
        requires  active answer entry; result from lookup (`StoreCall` for private `k >= 2` rebuild pages).
        ensures   Success: extracts main entities + `.carries` nested parts; checks `asked >= minAsked && asked >=
                  pages[0].asked` on `more` (stale drops `ReadReplaced`, judging entities only); updates `Answer`
                  `pages`, `landedAt`, and `staleAfter`; confirms `world.confirming` fields when `askedAtSeq >
                  sincePos`; clears `UnechoedWrite` when `askedAtSeq > writeSeq`; checks `ResponseKindTable`.
                  TagFailure(`.gone` | `.denied`): transitions `Gone` / `Denied` with `staleAfter = At(now + staleTime)`
                  (`stale: false`) cleanly on initial/k=1 load; `.gone` on `.byKey` writes `Tombstone(landedPos)`.
                  NonTagFailure(other): preserves existing `Landed` items with transient `lastError` set (`stale:
                  true`); `Confirming` never wipes valid fields on transient 500s (`asks < forcedRepairMaxAsks`).

    invalidateAll(domain)
        requires  called via `O.<Domain>.invalidateAll` inside active machine turn (`@proposal.entity-store-rev3`).
        ensures   marks every cached `Answer` in `domain` `staleAfter = Marked("invalidate")`, bumps `minAsked`, aborts
                  active `Running` `run.pages` buffers (`Refetch`), triggers slot-exempt refetch for placed answers,
                  and posts `TabChannel.AnswerInvalidated` when `Owner`.

    peerSync(message)
        requires  `TabMessage` (`BatchLanded` | `AnswerInvalidated` | `WorkAdvisory` in `Second`; `ReadObserved` in
                  `Owner`) decoded strictly through `EntityMeta` / `SavedAnswer` codecs.
        ensures   applies confirmed `SavedEntityField`s / `Tombstone`s monotonically via `EntityVersionJudge` over
                  local `ActiveClaim`s (`Second` tracks `ramOnlyEntities`/`ramOnlyAnswers` for `Promote` safety),
                  updates `remoteHeldKeys` (`uncertain: true`), and marks hidden `Second` `Answer`s `Marked("peer")`.

    applyListenBatch(listenerId, scopeKey, frames, now)
        requires  active StreamTarget.StoreListen registration; called by `core/stream-deliver.ts` inside the step
                  the chunk lands (no `Command.DeliverStoreBatch` round trip).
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
                  popping woken slot-0 waiters safely; each `Held` mark of the actor is given up, never deleted
                  (`MarkTable`) [decided: agent requirements 2026-11-28]. Why: deleting it showed a record whose write
                  may have applied as certain. Reverse: delete the actor's marks with its lanes.

    retargetHeldLane(oldOwner, newOwner)
        requires  lane adoption transfers a Held lane between actors.
        ensures   rewrites ClaimOwner on claimsByRecord, marksByRecord, and recordQueues from oldOwner to newOwner
                  atomically alongside ledger and lane maps.

algorithm
    EntityVersionJudge = compareEntityVersion(entityMeta)(incomingVer, storedVer) -> VersionOrder
        - Both None -> Incomparable; Some vs None -> Greater; None vs Some -> Lower; finite number / valid Date
            (getTime()) / bigint -> exact numeric order (NaN / non-finite / invalid Date -> Incomparable).
        - judgeField(entityMeta, storedField, incomingVal, incomingVer, incomingPos, isRepair):
            1. If Tombstone: versioned incomingVer <= tombstone.version -> Stale; incomingVer > tombstone.version ->
                Resurrect Present; unversioned incomingPos <= tombstone.pos (`landedPos`) -> Stale (`source.position >
                t.position` in `entity-judge.ts:143`).
            2. Compare (incomingVer, storedField.version):
                a. Greater -> apply incoming; clear unechoed doubt; check guarded quiet proofs; delta if value changed.
                b. Lower -> drop Stale; the answers holding the record per `ResponseKindTable`.
                c. Equal -> `ContestTable` (a differing value opens a contest; an open contest absorbs more).
                d. Incomparable -> if incomingPos < stored.position drop Stale; else apply incoming & clear matching 
                    echo.

    ContestTable = one versioned field's contest (owner: `core/entity-store.ts`, beside `ConfirmedField`; a
        contest is in memory only) [decided: agent requirements 2026-11-28]. Why: case: stored 100 at version 1,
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
        Contested    Equal, from a write's success positioned at or after      none; its value applies, as a settling
            `since`; one positioned before is absorbed                         answer (the success is the server's word
            after the contest) [decided: agent builder 2026-11-28]. Why: Spec advice; a success at the same version
            had no row. Reverse: absorb every write success.
        Contested    a versioned tombstone past the version                    none; the tombstone's rows.
        Contested    collectDue, disposal end, reload                          gone with the record or the World; a
            restored field starts stale and its carrier refetches.

    ResponseKindTable = what a confirmed input does to the answers beside it, by its kind (owner:
        `core/entity-judge.ts` judges, `core/entity-repairs.ts` repairs or marks) [decided: agent builder 2026-11-28].
        Why: the repair flag was fixed one effect at a time over two rounds; a plain read's first sighting and a
        repair's marks had no row. Reverse: a read's first sighting is news, not a change, and a repair's response
        marks nothing.
        Kinds: a plain read (an answer's own request, not a repair's), a frame (a listen batch), a repair (a
        repair's page, its first page included) and a forced ask (a forced repair's or confirming read's Lookup).
        Effects: stale (a Lower version, judge 2b), contest (judge 2c), enter (a record joins an answer, a first
        sighting included), leave (a record moves out of an answer or is deleted), cascade (whether the answers
        an effect reaches are asked again).
        Kind          stale                 contest opened        enter / leave (`ThreeValuedWhereAndRepair`)   cascade
        plain read    holders repaired      holders repaired      affected answers repaired                     yes
        frame         none (Stale only)     holders repaired      affected answers repaired                     yes
        repair holders marked stale  holders marked stale  affected answers marked stale                 none (I10)
        forced ask holders marked stale  holders marked stale  affected answers marked stale                 none (I10)
        "Repaired" pushes `RepairHeap` (the answer is asked as a repair); "marked stale" sets the answer stale and
        asks nothing (an answer with a request running keeps it); "holders" are the answers whose data carries the
        record. "Contest opened" is `ContestTable`'s none -> Contested row only; its other rows ask nothing. A
        write's success acts as a frame here. A read's Lower answer repairs its holders, its own answer included,
        whose membership is older than the store; a frame's asks nothing: the store holds the newer value and a
        frame belongs to no answer. A `.gone` tombstone is a leave of the read's kind; a gap's effects are
        `ListenTable`'s; a failure other than `.gone` reaches no other answer.
        First sighting: a record the store did not hold counts as an enter from absent, for every kind
        [decided: agent builder 2026-11-28], as @plan.EntityDomains says (a first sighting is no for a list). Own
        answer: a read's enters and leaves never reach the answer the response belongs to, nor its paged chain,
        which take the response as their own data; its stale and contest rows do (that answer was the older one).
        Why, by trace: (1) Watch north min 60 shows b; the server makes c with balance 100; a lookup of c sees it
        first: the watch now misses c, so it is repaired. (2) A thread's history page 1 holds m50 to m31; loading
        page 2 sees m30 to m11 first: without the own-answer rule each page load rebuilds its own chain from page
        1. A lookup of an old m3 still repairs that chain: a wasted refetch, never a hidden record. Reverse: a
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
            6. Answer targeted by `.alsoChanges` (`Entity.all | Entity.where | Entity.fields` or standalone read
                target): `Entity.fields` marks fields unconfirmed, confirms via `Confirming`, and repairs ONLY lists
                inspecting those fields in `where` or `orderBy`.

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

    EntityStepOrder = one order for every store input in one core step (owner: `core/entity-store.ts`)
        [decided: agent requirements 2026-11-28]. Why: nothing owned the order, so a success whose handler commits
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

    RecordQueueTable = a domain write's head across its record queues (owner: `core/entity-store.ts`; the lane owns
        `Phase`) [decided: agent requirements 2026-11-28]. Why: the rows were spread over prose and some inputs had
        none. Reverse: none wanted; a row that proves wrong is fixed here.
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
            `Held` mark per Attempt, forced repair requested (none while `Life.Disposing`).
        Held (hold)               forced repair settles                 Held; removes matching `Held` entry from each
            target's queue via `queues.releaseHeld(ek, attempt)` (even behind an eager `OnWire` write at index 0!),
            waking the front (I12); predictions end, the claim stays for the mark and the saved head.
        Held (hold)               forced repair fails                   unchanged; `ForcedRepairTable`.
        Held                      retry, first in every target          Recapturing (its Ack), Resending, then OnWire;
            no prediction, no rebase; a running forced repair settles without releasing the queue.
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
        Yield check [decided: agent builder 2026-11-28]: the yield row holds whenever, while `Life.Open`, a queue's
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

    AnswerTable = `world.entityAnswers` per answer id (owner: `core/entity-answers.ts`)
        [decided: agent design-lead 2026-12-01]. Why: replaces duplicated row caches and prevents circular anchor
        holds while keeping `stale` strictly derived. Reverse: store raw response arrays on `entries.ts`.
        State             Event                                   Next / effect
        Missing           Place                                   Pending (`minAsked: pos`, `pendingDirty: None`,
            `staleAfter: Unknown`, `run: Idle`); ask page 1 (if saved cache `age < gcTime`, install `SavedAnswer`,
            refresh if stale & placed).
        Pending           Page1Land(parts, next, hasMore, asked, now)   if `asked < minAsked`: drop `ReadReplaced`
            (still judge entities!); else Landed(pages: [p1], next, hasMore), `landedAt = now`, `lastError = None`,
            `staleAfter = Marked(r)` if `pendingDirty = Some(r)` else `At(now + staleTime)` (NEVER holds `pages[0]`!).
        Pending           TagFailure(GoneTag | DeniedTag, asked, now)   if `asked < minAsked`: drop `ReadReplaced`;
            else `Gone(tag)` / `Denied(tag)`, `landedAt = now`, `lastError = None`, `staleAfter = At(now + staleTime)`
            (`stale: false`).
        Pending           NonTagFailure(err, asked)               if `asked >= minAsked`: Pending, `lastError =
            Some(err)`.
        Pending           Delta                                   `pendingDirty = Some("delta")`.
        Pending | Landed | Gone | Denied   Invalidate / Refetch   `minAsked = ++pos`, `lastError = None`, `staleAfter =
            Marked("invalidate")`, start/promote `Refetch`.
        Pending           More                                    no-op.
        Landed(hasMore)   More                                    ask `cursor = last.next` via `more` slot; hold that
            secondary `more` entry (`heldMoreEntries`) ONLY.
        Landed(!hasMore)  More                                    no-op.
        Landed(paged)     MoreLand(page, asked)                   guard `asked >= minAsked && asked >= pages[0].asked &&
            page.cursor === last.next`; stale drops `ReadReplaced` (judging entities only); valid appends to `pages`.
        Landed | Gone | Denied   TagFailure(Gone|Denied, k, asked, now)   only when `k === 1 && asked >= minAsked &&
            (state !== "Landed" || asked >= pages[0].asked)`: swap -> `Gone(tag)` | `Denied(tag)`, `landedAt = now`,
            `lastError = None`, `staleAfter = At(now + staleTime)`, clear `heldMoreEntries`. (`k >= 2` keeps `Landed`
            page 1 intact.)
        Landed            NonTagFailure(err, asked)               if `asked >= minAsked`: keep existing `pages`, set
            `lastError = Some(err)`, `staleAfter = Marked("error")`, clear `run` buffer.
        any               Leave (holders(aid) === 0)              if `run` is `Waiting`, reset `Idle`; stop scheduling
            new `k >= 2` private pages.
        any               CollectDue (anchor unheld)              drop `Answer` and release all `heldMoreEntries`.

    FreshnessTable = derived `answer.stale` (never stored separately):
        `answer.stale = (state !== "Pending") && (run._tag !== "Idle" || staleAfter._tag === "Marked" ||
            (staleAfter._tag === "At" && now >= staleAfter.time))`
        Rebuild swap sets `landedAt = run.p1LandedAt`, `lastError = None`, committing `staleAfter = Marked(r)` when
        `run.dirtySinceStart` is `Some(r)` else `At(run.p1LandedAt + staleTime)`.

    ForcedRepairTable = `world.forcedRepairs` (`Asking | Overdue`) + orthogonal `world.confirming` (owner:
        `core/entity-marks.ts`) [decided: agent design-lead 2026-12-01]. Why: orthogonal `world.confirming` +
        `heldSincePos`/`heldReask` keep sequential `Entity.fields` writes, carrier 500s, and `Held` head asks from
        clobbering each other. Reverse: single shared `asks`/`sincePos` field.
        State                 Input                                            Next / effect
        Confirming (init/up)  `Entity.fields` write `(fields, pos2)`           `unconfirmed[f] = pos2`; set/update
            `world.confirming[ek] = { sincePos: pos2, fields U= new, inFlightAskPos, reask }`; reset `asks = 1` &
            `triedCount = 0` on executor; if active ask `askedAt <= pos2` set `reask = true`, else launch next ask if
            none active or piggyback `inFlight.asked > sincePos`.
        Confirming            CarrierLanded(ok, present, returned, askPos)     if `askPos <= sincePos`: set `reask =
            true` and ask next untried carrier (never confirm stale pre-write reads!); if `ok && present && askPos >
            sincePos`: confirm returned fields, clear `unconfirmed[f]` where `askPos >= unconfirmed[f]`, else if
            `reask` or `unconfirmed` non-empty advance `triedCount += 1` (`asks <= forcedRepairMaxAsks`); if `ok &&
            !present` (omitting/filtered search carrier): advance `triedCount += 1` and ask next untried carrier —
            NEVER call `dropFields` on an omitting search carrier! If all carriers omit cleanly, hold `unconfirmed` ->
            `Overdue` (or clear on `.byKey` / `Tombstone`).
        Confirming            CarrierFailed(err)                               `asks += 1`, NEVER increment
            `triedCount` (preserve carrier rotation index across transient 500s!); KEEP `unconfirmed` intact; if `asks
            <= forcedRepairMaxAsks` ask next/same carrier else `Overdue`.
        Confirming            `Tombstone` | `Disposing`                        `Tombstone` -> clear `confirming`;
            `Disposing` -> stop new asks keeping `unconfirmed` until disposal ends.
        Held unknown          unknown / restored unknown                       set `heldSincePos = pos`; iff
            `carrierOf(ek)` resolves (parsing PK directly from `EntityKey` even when uncached!) -> `Asking { asks: 1
            }`; else `noCarrier` drops touched fields/predicting AND pops all matching `Held` items on `ek` via
            `queues.releaseHeld(ek)` (preventing `Bug 5C` & eager+lazy `Adopt` deadlock!).
        Asking { n }          Lookup places (or `.byKey` `.gone` Tombstone)    if `askPos <= heldSincePos` set
            `heldReask = true` & retry; else pop ALL matching `Held` items on `ek` via `queues.releaseHeld(ek)` (even
            behind eager writes!); `confirming` checks remaining unconfirmed fields.
        Asking { n }          Lookup fails, n < forcedRepairMaxAsks            `Asking { n + 1 }`.
        Asking { n }          Lookup fails, n >= forcedRepairMaxAsks           `Overdue`; emit `RepairOverdue`.
        Overdue               `News` | `GiveUp` | `Input.ConnectionRestored`   reset `asks = 1` -> re-ask `Asking`.
        any                   `Life.Disposing` / disposal end                  stop new asks; clear at disposal end.

    MarkTable = `world.marksByRecord` per record and Attempt (owner: `core/entity-marks.ts`)
        (Unifies `AlsoChanged` into `EntityRecord.unconfirmed`; `Delete` populates `fields = meta.valueFields`!)
        State                   Input                                          Next
        Held                    its own Attempt succeeds                       removed.
        Held                    a frame                                        unchanged.
        Held                    release, ignore, cancel's end, forget, yield   Held { givenUpAt: now }; calls
            `marks.requestForced(ek)` strictly BEFORE `queues.keep` (`I12`).
        Held { givenUpAt: s }   read/repair asked >= s lands, OR running       Quiet: unconfirmed on touched fields
            repair settles, OR later `Patch` success carrying every field      (guarded by `m.removal === false`:
            when `m.removal === false`                                         `Patch` NEVER clears `Delete`!).
        Held { givenUpAt: s }   a frame                                        unchanged.
        Quiet                   same or other Attempt succeeds / read >= base  if guarded proof (`> basedOn` or matching
            key; never cleared by `Patch` when `m.removal === false`!) -> removed; reload wipes `Quiet`.

    RepairChainTable = one answer's repair (owner: `core/entity-answers.ts`)
        `Trailing = "None" | "Repair" | "Refetch"` (join: `Refetch > Repair > None`).
        State                   Input                                          Next / effect
        Idle                    Due("Repair") / Refetch                        Refetch bypasses `repairSlots` (`4`) ->
            `Running("Refetch")`; Repair takes slot if free else `Waiting("Repair", "None")`.
        Waiting(k, trailing)    Due(incoming)                                  `k = max(k, incoming)`; if `"Refetch"` ->
            immediately promote bypassing `repairSlots`!
        Running(k, p1Asked,...) Due("Repair") (not `.staleOnChange()`)         set `dirtySinceStart = Some("delta")`,
            `trailing = max(trailing, "Repair")`; complete swap then run `trailing`.
        Running(...)            `Invalidate` | `O.x.refetch`                   bump `minAsked`, ABORT `buf` (`Operations
            R4`), restart page 1 cleanly as `Running("Refetch", newP1Asked)`.
        Running(paged)          PageKLand(k >= 2, private `StoreCall`)         require `p1Asked >= run.p1Asked &&
            p1Asked >= minAsked` (drop stale `ReadReplaced`); append to `buf`; if `nextCursor === null` settle early; at
            end if `answer.state === "Pending" || p1Asked >= answer.minAsked && (answer.state === "Denied" || p1Asked >=
            answer.pages[0].asked)` swap `answer.pages = buf`, `lastError = None` (`Idle` -> start `trailing`); else
            discard stale `buf`, `Idle`.
        Running                 PageKFail(non-tag) | Tag(Gone|Denied at k=1)   require `p1Asked >= run.p1Asked &&
            p1Asked >= minAsked`: `k === 1` Gone/Denied swaps state cleanly; other failure keeps previous `pages`, sets
            `lastError` & `Marked("error")`, drops `buf`, `Idle`.
        any                     Leave (`holders(aid) === 0`) / `Disposing`     clear Waiting -> `Idle`; stop new pages.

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

        - **Offers** `CacheKey` (`Entry | Entity | Answer`), `SavedEntity` (`SavedEntityField`, optional `Tombstone`
            `version`), `SavedAnswer`, `SavedClaim` (`kind`, `meta.version` `basedOn`), and `EntityRefRows`.
        - **Offers** `entity`, `entity.pick`, `entity.where`, `domain`, `Domain.outcomes`,
            `read.{one,list,derivedFrom}`, `.carries`, `write.fields`, `.alsoChanges`, `.staleOnChange()`, `.denied`,
            plural `.gone`, `serverMatches(input, fields)`, `O.<Domain>.invalidateAll`, `Entity.get`,
            `Domain.entry.get`, and `cp.entity`.
        - **Offers** `StoreListen` `onBatch` / `onGap`, `compareEntityVersion` (@spec.Hydration.R13), and `TabChannel`
            `peerSync` (`BatchLanded` / `ReadObserved` / `AnswerInvalidated` / `WorkAdvisory`).

        Required codebase & Spec amendments on merge:
        - `Records` / `record-key.ts` & `record-shape.ts`: bump `FORMAT = 10` (over live `9`), widen `envelopeOf` to
            `[6, 7, 8, 9, 10]`, accept `[9, 10]` on cache records (discarding old domain array blobs in `entry/*` at
            `Boot` and `Adopt`), keep `SavedClaim.kind` + optional `Tombstone.version`, add `CacheKey.Answer`,
            `SavedAnswer`, `SavedEntityField { absent: true }`, `Mark.Answer`, `Dormant` retention in
            `world.dormantCache`, and `meta.version` codec for `SavedClaim.basedOn`.
        - `Operations` / `lanes.ts`, `lane-displaced.ts`, `entity-store.ts`: `lanes.ts#settle` and `lane-displaced.ts`
            and `forgottenAnswered` pass `cells.ts` `delivered` outcome (`Move.Answer`) to `EntityStore` (`T172`);
            `headLeft` calls `marks.requestForced` before `queues.keep` and scans `world.displaced.values()` in
            `claimsOn`, `heldRecords`, and `echoed`.
        - `Host` / `tx.ts`, `snapshot.ts`, `publication.ts`, `inspect-cut.ts`: replace `touchedAll = true` in
            `tx.setEntityStore` with `SnapshotDeps` (`O(affected)` at deterministic `now`); fix `inspect-cut.ts:501`
            and expose full `RuntimeCut.domains`.

rules
    Static   checks (CHECKS)
             DuplicateEntityId, DuplicateDomainId, DuplicateDomainOperation, DuplicateByKeyLoader, UndeclaredEntity,
             GoneWithoutKey, GoneDeniedOverlap, InvalidVersionField, DeleteVersionMissing, VersionInFilter,
             VersionInOrder, VersionInPatch, IncompleteOrderTail, UncoveredReadInput, ServerMatchesReadsNothing,
             UndeclaredPredictTarget, InvalidWriteKeySelection, CallSiteOptimisticOnDomain,
             DomainWriteCancelConcurrency, ListenRequiresEvery, ListenUnversionedWarn, GuardedUnbound,
             GuardedWithoutVersion, GuardedWithoutTarget
    Runtime  & Evidence codes (CATALOG)
             Stale, ContestedField, HiddenOrder, VersionRequiredOnDelta, SchemaValidation, Defect, StorageFailure,
             InvalidConfiguration, PredictionFault, RecordHeld, RepairOverdue, GuardContradicted, ModuleDisabled,
             EntityDiscarded, FieldDropped, ReadReplaced

realization typescript
    Modules under packages/flow-state-v3/src/
        src/entity.ts, src/entity-types.ts         entity, .pick, .where, RecordRefs (version-free), EntitySnapshot
        src/domain.ts, src/domain-types.ts         domain, Domain.outcomes (defaults), .carries/.alsoChanges/.denied
        src/core/entity-record.ts                  FORMAT = 10 CacheKey, SavedEntityField, SavedAnswer, SavedClaim
        src/core/entity-version.ts                 compareEntityVersion + schemaEquivalence (@spec.Hydration.R13)
        src/core/entity-answers.ts                 normalized AnswerRecord, RepairChainTable, HoldTable
        src/core/entity-eval.ts                    3-valued evalWhere, HiddenOrder, nested Map eqBuckets
        src/core/entity-snapshot.ts                EntitySnapshot reader + SnapshotDeps tracker (`host/snapshot`)
        src/core/entity-store.ts                   World EntityStore engine, peerSync, invalidateAll, GC/disposal
        src/core/entity-listen.ts                  StoreListen onBatch/onGap + pruning + same-batch Delete fold
        src/core/entity-queues.ts                  record queues, kept claims, the yield check
        src/core/entity-judge.ts, entity-marks.ts  judge, ForcedRepair.Confirming, Bug 5C carrierOf/settleForced
        src/host/inspect-cut.ts                    RuntimeCut.domains `{ entities, answers, listen }`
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
    T6  Three-valued filter golden table, `Absent` -> `Maybe`, `HiddenOrder` downgrade, and `.carries` filtering. [@I19]
    T7  `RepairChainTable` & `AnswerTable` adversarial traces: no circular `pages[0]` anchor hold; separate `landedAt` 
        & `staleAfter`; clean `Gone`/`Denied` (`stale: false`); `trailing` lattice `Refetch > Repair > None`; 
        slot-exempt
            `Invalidate`/`Refetch` aborting pre-invalidation `run.pages` buffers; private `StoreCall` `k >= 2`; stale 
                `more`
            `asked < pages[0].asked` rejection; `.staleOnChange()`. [@I10, @I11]
    T8  `Confirming` & `MarkTable`: sequential `Entity.fields` `reask` (`asks = 0`), piggyback `asked > sincePos`, 
        partial `Pick` multi-carrier loop (`triedCount`), transient `500` non-wipe -> `Overdue`, `ConnectionRestored`
            retry, `Patch` `quietCarried` preserving `Delete` marks (`!m.removal`), `Bug 5C` uncached `carrierOf` +
            `queues.releaseHeld` (including `Adopt` `restoredHeld` behind eager writes!). [@I12]
    T9  StoreListen consolidation, pruning & T172: same-batch `Delete(v)` supersedes prior frames; `delivered` pruned 
        at `CollectDue`; `world.displaced` visible to `echoed` / `claimsOn` (`EntityMark.predicting` respected!) /
            `heldRecords`; `BoundPassed` notifies `store.laneMoved`. [@I13]
    T10  Hydration R13 & Dormant Adopt (`merge.test.ts` + `lazy.test.ts`): `sensitive` keys/PKs excluded, React SSR 
         overlay (`react-overlay.ts`), `Pending -> Landed` install, clock-skew `landedAt`, `world.entityHydrateDirty`,
            `Tombstone(version: None)` survival, `Equal` -> `ContestedField`, `Dormant` claims marking `uncertain: 
                true`,
            and atomic collision rollback at `Adopt`. [@I8, @I14, @I15]
    T11  Public type pins & census (`tests/types/entity.test-d.ts`): `Entity.pick`, `Entity.where`, `write.fields`, 
         `.carries`, `.alsoChanges`, `.staleOnChange`, `.denied`, plural `.gone`, `O.Domain.invalidateAll`,
            `ErasedIn = never` in `census.test-d.ts`. [@I16, @I18]
    T12  Step-12 fixtures (`transfers`, `kanban` 1,024 cards / 8 boards, `chat`) & `RuntimeCut.domains` inspection 
         verifying full `{ entities, answers, listen }` cut without `"entity/"` prefix leak. [@I18, @I20]
    T13  T172 displaced-settle `StillUnknown` + `forgottenAnswered`: displaced `Resending` failing network preserves 
         `Held` mark, calls `marks.requestForced` before `queues.keep`, keeps `listen.unsent` echo watch until actual
            exit, and recovers via `ForcedRepair`. [@I1, @I5, @I10, @I12]
    T14  Cross-tab `TabChannel` & `SnapshotDeps` (@task.V3.T27 seam): `BatchLanded`, `ReadObserved`, 
         `AnswerInvalidated`, `WorkAdvisory`, non-flooding `Marked("peer")` on hidden tabs, `O(affected + expired)`
            updates to `Entity.get` & `.carries` components at deterministic `now` (including `staleTime` boundary).
            [@I12, @I21]
