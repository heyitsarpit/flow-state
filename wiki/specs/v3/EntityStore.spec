spec EntityStore
status        proposed
basis         From-scratch holistic Spec resolving @task.V3.T24, @task.V3.T125 (H12) and @task.V3.T126 (H8), with
              user decisions Q1-Q6 [decided: user 2026-11-27], composing with @spec.Records (R9, R15, R16, R18),
              @spec.Streams (StoreListen), @spec.Operations, @spec.Changes, @spec.Types, and @spec.Host; revisable when
              building shows it wrong, logged in wiki/specs/specs.log.
location      packages/flow-state-v3/src
provides      entity, domain, read, write, listen, and, or, not, eq, oneOf, contains, between, overlaps, gt, gte, lt,
              lte, isNull, serverMatches, asc, desc, CacheKey, SavedEntity, SavedClaim, EntityRefRows, EntityView,
              EntityDeleted, domainPropertyOptions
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
              @task.V3.T126
              ]

requirements
    R1  Single confirmed base per record and field
        source  @plan.EntityDomains.O1, @plan.Operations.O1.
        must    One Runtime store holds at most one confirmed record state per (entity, keyText), partitioned per
                non-primary-key field (value, version?, position?, confirmedAt). Answer entries for .one, .list, and
                .pagedBy hold membership (keys + cursor + staleness), never duplicate field blobs. Views join confirmed
                base with live predictions in deterministic order; value outcomes and memory capture confirmed data
                only.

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

    R3  Total reference table for entity records and claims
        source  @task.V3.T125 (H12), @plan.Persistence.O5.
        must    Every field and map of EntityRecord (SavedEntity Held and Tombstone) and SavedClaim maps to exactly one
                row in EntityRefRows across {doesNotRead, lacksName, recordLacks, notLoaded}, verified statically by
                type over RefMapsOf and dynamically by mutation over the format alphabet. Cache decode failures resolve
                strictly to Discard or DroppedField (or Waits/Dormant when unadopted); entity records never reset on
                unrelated machine state or memory changes.
                A dropped field and a discarded record are reported as `Reported` with the code `FieldDropped` or
                `EntityDiscarded`, never as tags of their own [decided: agent orchestrator 2026-11-28]. Why: one way
                to report. Reverse: dedicated evidence tags.

    R4  Versioned tombstone guard and single RuntimeDefaults GC eviction
        source  @plan.EntityDomains.O1.
        must    Confirmed deletes on versioned entities leave a Tombstone retaining version until at least
                RuntimeDefaults.entityGcTime while blocking any stale read or frame at equal or lower version from
                resurrecting the record. Confirmed unversioned deletes persist no tombstone across reloads and hold an
                in-memory tombstone only while pre-delete lookups remain in flight. Held records and Tombstones persist
                no at clock (Q1); on boot/restore unheld records set unheldSince := now and collect after
                RuntimeDefaults.entityGcTime.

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

    R8  Conservative, bounded, non-cascading repair
        source  @plan.EntityDomains.O1, @plan.EntityDomains.O5.
        must    Base deltas match candidate active answers and trigger repair strictly per answer kind
                (one/unorderedList/orderedList/serverRankedList/derived/alsoChanges) when before-after evaluation does
                not stay definitely unchanged. Repair responses update copies and mark downstream affected answers stale
                without scheduling secondary repairs (zero cascade). Active repairs bound to
                RuntimeDefaults.repairSlots (4, Q6); paged chains rebuild atomically 1..P in one slot and settle early
                if page k < P returns nextCursor === null. Each answer has one repair in flight and at most one
                trailing refetch; a matching change mid-rebuild restarts the chain from page 1; a failed page keeps
                the previous chain, stale with the failure; an interrupted page is no failure (`RepairChainTable`).

    R9  Forced repair, uncertain/quiet marks, and guarded proof
        source  @plan.EntityDomains.O1.
        must    Unknown write endings keep live predictions (until reload or forced repair), hold the record queue, mark
                claimed records uncertain per Attempt, and force one coalesced prioritized repair without timers (asking
                up to RuntimeDefaults.forcedRepairMaxAsks = 3 before RepairOverdue). An interrupted ask (pagehide,
                disposal) is not a failed ask; a record with no carrier settles its forced repair at once. Released,
                ignored or forgotten unknowns free the queue and give the mark up; a read or repair asked at or after
                the give-up, or a later success carrying every field, makes it quiet, and a frame demotes nothing;
                quiet marks persist until guarded proof strictly exceeds basedOn. Every row is in `RecordQueueTable`,
                `ForcedRepairTable` and `MarkTable`.

    R10  Stream listen batches, unechoed doubt, and gap handling
        source  @plan.EntityDomains.O1.
        must    listen(stream) requires a stream declaring delivers: "every" and registers as StreamTarget.StoreListen
                without a persisted bookmark. Incoming batches enforce runtime version presence on Entity.delta
                (dropping only the offending delta frame with VersionRequiredOnDelta and Act.InvalidUpdate without
                requiring ActorId), drop whole batches on mapper throw (Act.InvalidUpdate + Defect), apply Entity.row
                omitted-field removals and Entity.delete frames, track unechoed doubt via schemaEquivalence, and cover
                Unproven, Lost, Reset, End, and Release gaps. A batch and a gap apply in the core step the chunk or
                gap lands, positioned there, never through a host round trip; a session failure is an End gap and a
                listener's close a Release gap (`ListenTable`).
                A batch is the frames one stream item (one chunk) maps to. A mapper that throws, or a frame the listen
                cannot carry (an entity it does not list, or a patch), refuses that batch before any of its frames
                applies, with one Act.InvalidUpdate and a Defect; the session goes on, and the next item is its own
                batch. A host `Input.StreamBatch` (@spec.Streams R10) is a fairness yield, not a batch. Frames that
                must apply together share one item; the one exception is @plan.EntityDomains' version-less delta
                of a versioned entity, dropped alone [decided: agent builder 2026-11-28]. Why: a pull's grouping
                follows arrival timing, so pull-wide refusal drops valid changes the server sent, and holding the
                position to re-deliver them (@spec.Streams R12) would re-deliver the refused item too, looping to
                Flapping. Reverse: refuse the rest of the host StreamBatch and halt, as an actor's turn does.
                A domain listen saves no bookmark: its position is never written to the actor's record nor read
                back, so a reload starts it afresh, never from a saved position
                [decided: agent builder 2026-11-28]. Why: @plan.EntityDomains ("with no bookmark"); the store's
                answers, not a stream position, carry what a reload keeps. Reverse: save it like an actor's stream.
                A listen's InvalidUpdate keeps the one report shape and names the store in its `store` field
                [decided: agent orchestrator 2026-11-28]. Why: one report shape for every caller. Reverse: widen
                the report type to drop the actor.
                The store's own operations are named `Domain:entry` (`Ledger:adjust`) in reports, trace and explain
                [decided: agent orchestrator 2026-11-28]. Why: a dot already names a nested part. Reverse: rename.

    R11  Internal version comparator, SSR hydrate merge, and lazy domain admission
        source  @plan.EntityDomains.O3, @plan.ServerRendering.O3, @plan.ServerRendering.O5, @plan.LazyFeatures.O2,
                @plan.LazyFeatures.O3, @task.V3.T24.
        must    Provide internal pure value comparator compareEntityVersion (incoming, stored) inside core for
                @task.V3.T115 hydrate merges (statically rejecting string versions with InvalidVersionField). Hydrate
                omits sensitive fields, predictions, tombstones, and uncertain marks while merging field versions. Lazy
                domain adoption executes atomically via admit, verifies no duplicate contracts/entities/loaders, wakes
                dormant entities and dormant claims together, and rolls back wholly on failure.

    R12  Public types, zero-annotation inference, and census compliance
        source  @task.V3.T24, @plan.EntityDomains.O1.
        must    entity, domain, Domain.outcomes, read, write, listen, Entity.Record.Type, Entity.Key, Entity.Order,
                O.Domain.entry handles via operations: ({ E }) => ..., Snapshot readers, cp.entity, and
                domainPropertyOptions infer wholly from config literals with zero user annotations, normalize PK tuples,
                enforce excess-key and version restrictions, forbid call-site optimistic/setData/clear on domain ops,
                and pass census.test-d.ts with zero erased types.

    R13  Passive snapshots, checkpoints, property tests, and audit
        source  @plan.EntityDomains.O2, @plan.EntityDomains.O4, @plan.Testing.O6.
        must    Entity.get(snapshot, key, pick?), Domain.entry.get, and Story cp.entity read passively without mutating
                state or triggering work, expose redacted digests in exported evidence, and support audit refetch
                verification and domainPropertyOptions oracle checking with zero-drift deterministic replay.

    R14  Proportional runtime cost and single-pass memoization
        source  @plan.EntityDomains.O5.
        must    Record lookups, prediction projections, delta matching via nested equality-bucket Maps, heap-ordered
                repair scheduling, single-Tx bulk install, and Actor/Snapshot memoization run without quadratic scans or
                template-key allocation so unchanged cards retain exact referential identity across updates.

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

    Q2  **`FORMAT = 9` after `Streams` `8` and no `DisplacedAttempt.claims`** [decided: user 2026-11-27]: widen 
        `envelopeOf` to `[6, 7, 8, 9]`, keep persisted claims strictly inside `Head.claims` + `EntityRecord` at
        `FORMAT = 9`, and omit `DisplacedAttempt.claims`.
        Why: `core/cells.ts:285,287` never moves `O.x.cancel()` on `OnWire`/`Held` into `displaced`, and `admit-work.ts`
        restores `displaced` without a `Lane`; keeping claims on `Head` avoids dead persistence paths.
        Reverse: persist optional `claims` inside `DisplacedAttempt`.
        outcome  B (coordinated `FORMAT = 9`): `Head.claims` + `EntityRecord` only; drop `DisplacedAttempt.claims`.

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
    WorldAdditions = pure EntityStore state, nested indexes, and Mark.Entity extensions in World
        ```ts
        // lint-bomb clean: no *Shape symbols, no delimiter template BucketKey, Schema.optionalKey / Option only
        type WorldEntityFields = {
            readonly entities: Map<EntityKey, EntityState>;
            readonly domains: Map<DomainId, CompiledDomain>;
            readonly entityAnswers: Map<AnswerKey, AnswerRecord>;
            readonly claimsByRecord: Map<EntityKey, ReadonlyArray<ActiveClaim>>;
            readonly claimsRev: Map<EntityKey, number>;
            readonly answersByRecord: Map<EntityKey, ReadonlySet<AnswerKey>>;
            readonly answersByEntity: Map<EntityId, EntityAnswerIndex>;
            readonly derivedByEntity: Map<EntityId, Map<FieldKeyOrWild, ReadonlySet<AnswerKey>>>;
            readonly recordQueues: Map<EntityKey, ReadonlyArray<RecordQueueEntry>>;
            readonly marksByRecord: Map<EntityKey, ReadonlyArray<EntityMark>>;
            readonly forcedRepairs: Map<EntityKey, ForcedRepairState>;
            readonly repairQueue: RepairHeap;
            readonly repairInFlight: Map<AnswerKey, InFlightRepair>;
            readonly unechoed: Map<EntityKey, Map<FieldName, UnechoedWrite>>;
            readonly dormantCache: Map<EntityKey, DormantCacheEntry>;
            readonly dormantClaims: Map<EntityKey, ReadonlyArray<DormantClaim>>;
            readonly nextMintSeq: number;
            // UnechoedWrite.writeSeq shares tx.mintPosition() (world.counter) with askedAtSeq
            readonly storeDisabled: Option<DefectInfo>;
        };
        type EntityAnswerIndex = {
            // nested Maps obey flow-state/no-id-text (zero delimited key strings)
            readonly eqBuckets: Map<FieldName, Map<CanonicalKey, ReadonlySet<AnswerKey>>>;
            readonly broadAnswers: ReadonlySet<AnswerKey>;
            readonly allAnswers: ReadonlySet<AnswerKey>;
        };
        ```

    PersistentStructures = CacheKey separation (preserving RecordKey.owner), SavedEntry untouched, and FORMAT = 9
        ```ts
        // RecordKey stays { Actor | Work | Lane | Owed } owning .owner; CacheKey parses cache prefixes separately
        type CacheKey = Data.TaggedEnum<{
            Entry: { contract: string; text: string };
            Entity: { entity: string; keyText: string };
        }>;
        // FORMAT = 9; envelopeOf allows [6, 7, 8, 9]; SavedEntry keeps { data, at } intact for v6-v8 compatibility
        type SavedEntityField = { readonly value: Json; readonly version?: Json }; // Schema.optionalKey in TS codec
        type SavedEntity = Data.TaggedEnum<{
            Held: { fields: Readonly<Record<string, SavedEntityField>> };
            Tombstone: { version: Json };
        }>;
        // Persisted only in Head.claims; DisplacedAttempt has NO .claims (Q2)
        type SavedClaim =
            | { readonly kind: "Patch"; readonly entity: string; readonly keyText: string;
                readonly fields: NonEmptyReadonlyArray<string>; readonly basedOn?: Json }
            | { readonly kind: "Delete"; readonly entity: string; readonly keyText: string;
                readonly fields: readonly []; readonly basedOn?: Json };
        // Non-head Lane branch in record-shape.ts:227-230 widens to support WaitRecord queued heads cleanly:
        // { queue: Array(Json), displaced: Array(DisplacedAttempt) } with (queue.length > 0 || displaced.length > 0)
        ```

    RuntimeState = in-memory confirmed entities, claims, marks, and evaluation types
        ```ts
        type EntityState = Data.TaggedEnum<{
            Present: {
                entity: EntityId; keyText: string; keyValues: Values;
                fields: Map<FieldName, ConfirmedField>;
                unheldSince: Option<number>; deletedEpoch: number; entityRev: number;
            };
            Tombstone: {
                entity: EntityId; keyText: string; keyValues: Values;
                version: Option<unknown>; deletedAt: number; deleteStartedAt: number;
                inflightBeforeDelete: ReadonlySet<CallId>; unheldSince: Option<number>; entityRev: number;
            };
        }>;
        type ConfirmedField = {
            readonly value: unknown; readonly version: Option<unknown>;
            readonly position: Option<number>; readonly confirmedAt: number;
        };
        type ActiveClaim = {
            readonly owner: ClaimOwner; readonly attempt: AttemptId; readonly mintSeq: number;
            readonly entityKey: EntityKey; readonly kind: "Patch" | "Delete";
            readonly fields: ReadonlyArray<string>; readonly basedOn: Option<unknown>;
            readonly origin: "Live" | "Restored" | "Dormant";
            readonly patches: ReadonlyArray<CompiledPatch>;
        };
        type DormantClaim = {
            readonly owner: ClaimOwner; readonly attempt: AttemptId; readonly mintSeq: number;
            readonly claim: SavedClaim;
        };
        type ClaimOwner = {
            readonly actor: ActorId; readonly subject: Address;
            readonly operation: string; readonly laneKeyText: string;
        };
        type EntityMark = Data.TaggedEnum<{
            Held: {
                attempt: AttemptId; owner: ClaimOwner; fields: ReadonlyArray<string>;
                basedOn: Option<unknown>; repairedEpoch: number;
                givenUpAt: Option<number>; // the world.counter position of a release, ignore or forget
            };
            Quiet: {
                attempt: AttemptId; owner: ClaimOwner; operation: string; contract: string;
                businessKeys: Values; fields: ReadonlyArray<string>; basedOn: Option<unknown>;
                isRemoval: boolean; sinceLandingSeq: number;
            };
        }>;
        type UnechoedWrite = {
            readonly expected: unknown; readonly writeSeq: number;
            readonly unsettledCount: number; readonly doubted: boolean;
        };
        type VersionOrder = "Greater" | "Equal" | "Lower" | "Incomparable";
        type EvalOutcome = "Yes" | "No" | "Maybe";
        ```

    EntityRefRows = exhaustive decode table over SavedEntity and SavedClaim across Records.spec Cell vocabulary
        (doesNotRead | lacksName | recordLacks | notLoaded) with Cell in
        { Dropped, Carried, Starts, ResetRecord, Waits, Discard, Never }:
        1. cache.Entry.{contract,key,data,at}   -> Discard | Discard | Never | Waits
        2. cache.Entity.{entity,keyText}        -> Discard | Discard | Never | Waits
        3. cache.Entity.Held.fields[f].value    -> Dropped | Dropped | Starts | Never
        4. cache.Entity.Held.fields[f].version  -> Dropped | Dropped | Starts | Never
        5. cache.Entity.Tombstone.version       -> Discard | Discard | Discard | Waits
        6. work.claims[i].{entity,keyText}      -> Dropped | Dropped | Never | Waits
        7. work.claims[i].{kind,fields[f]}      -> Dropped | Dropped | Never | Never
        8. work.claims[i].basedOn               -> Dropped | Dropped | Starts | Never
        Post-actions per row:
        - Row 1 (Entry): preserved { data, at }; gcTime expired -> Discard; else Starts stale.
        - Row 2 (Entity): PK present in Held.fields -> Discard (Records I8); notLoaded -> Waits(Dormant) zero callbacks.
        - Row 3 (Held.fields[f].value): unheld boot initializes unheldSince := now (Q1); after drops, Held.fields: {}
            is valid iff entity declares 0 non-PK fields, else EmptyHeld -> Discard + EntityDiscarded.
        - Row 4 (Held.fields[f].version): lacksName clears field version := None (stale); recordLacks sets None if
            entity declares version, else absent.
        - Row 5 (Tombstone.version): unversioned entities NEVER persist Tombstone -> recordLacks always Discard.
        - Row 6 (claims.{entity,keyText}): notLoaded -> Waits(DormantClaim keyed in world.dormantClaims).
        - Row 7 (claims.{kind,fields}): Patch strips lacksName fields; empty remaining Patch drops claim (never []).
        - Row 8 (claims.basedOn): decode/name loss clears basedOn := None (Starts(None)); forced repair still runs.

invariants
    I1  Confirmed data lives once: no Read Entry blob duplicates fields of an entity registered in domains; Answer 
        records store only ordered EntityKeys, pagination cursor, and freshness metadata. [@R1, @R14]

    I2  Claims live exclusively inside Head.claims (zero claims in DisplacedAttempt per Q2) and world.claimsByRecord is 
        strictly derived from active live Heads + dormantClaims + the claims of a head released while its forced
        repair runs (kept in memory until that repair settles, as @plan.EntityDomains.O1 says a release removes
        nothing); removing, superseding, cancelling, leaving, or forgetting any Head clears its claims in the same
        step. [@R2, @R5]

    I3  No persisted SavedEntity or SavedClaim field escapes EntityRefRows: exhaustive type key mapping over RefMapsOf 
        rejects unmapped schema fields at compile time, and cells use strictly Records.spec Cell members. [@R3]

    I4  Held.fields never contains primaryKey fields (Records.spec I8); Held.fields: {} decodes cleanly iff entity 
        declares 0 non-PK fields and always Discards (EmptyHeld) iff entity declares >= 1 non-PK field. [@R1, @R3]

    I5  Per-field version monotonicity: confirmed fields never transition to a strictly Lower version; a Tombstone on a 
        versioned entity blocks any Present confirmation with version <= tombstone.version while live. [@R1, @R4]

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

    I10  Zero repair cascade: responses tagged isRepair update EntityStore fields, settle confirmed holds, and mark 
         downstream newly affected answers stale, never scheduling secondary answer repairs (confirming-read lookup for
        unconfirmed fields excluded); the rows are `ResponseKindTable`'s repair and forced-ask rows. [@R8]

    I11  Repair slot cap: background repairs run prioritized via canonical RepairHeap bounded by 
         RuntimeDefaults.repairSlots (4); paged chain rebuilds run pages 1..P sequentially in one slot, settle early on
        nextCursor === null, and swap atomically. [@R8]

    I12  Bounded forced repair and persistent uncertainty: unknown write holds hold RecordQueue until boot or turn 
         forced repair settles, or the head is released, forgotten or yields (`RecordQueueTable`) (never releasing if
        slot-0 is actively WaitRecord or !Phase.$is("Held")(head.phase) — Acknowledging/Unsent/Withdrawing/
        Recapturing/Resending/OnWire/Cancelling), ask up to forcedRepairMaxAsks (3) before RepairOverdue,
        and clear only on retry or guarded proof past basedOn. [@R9]

    I13  Version enforcement on StreamListen: Entity.delta without valid runtime version drops only that delta frame 
         (never partial fields) emitting VersionRequiredOnDelta + Act.InvalidUpdate without requiring ActorId; a
        mapper throw, an entity the listen does not list, or a patch drops the whole batch (one item's frames)
        before any frame applies, with Act.InvalidUpdate + Defect. [@R10]

    I14  Zero prediction/claim/tombstone/sensitive leak on hydrate: Server dehydrate excludes claims, predictions, 
         tombstones, uncertain marks, and Schema-sensitive fields; hydrate merges via internal compareEntityVersion
        (incoming, stored). [@R11]

    I15  Lazy adoption atomicity: adopting a lazy domain checks all id/entity/byKey collisions and reconciles dormant 
         entities and dormant claims (clearing/preserving already-heard Held without re-owing Restored) in one Tx cut,
        rolling back completely on refusal. [@R11]

    I16  Erased-type quarantine: every callable exported on Entity, Domain, Snapshot, Story, and domainPropertyOptions 
         satisfies ErasedIn = never in census.test-d.ts. [@R12, @R13]

    I17  Closed defect safety: once storeDisabled is set, queued writes entering RecordQueue decline NotSent { 
         ModuleDisabled } cleanly without corrupting actor lanes or persistence. [@R15]

    I18  Snapshot reference stability: publications propagate actor/scope Tx.Touched sets and check entity/store 
         revision alongside sameValue in publication.ts#reuse (or expose entityRev on Snapshot) so Entity.get updates
        are never swallowed by sameValue ignoring WeakMap/symbol backing; Entity.get caches by (entityRev, claimsRev,
        pickKey) keeping exact identity across untouched cards. [@R13, @R14]

    I19  Conservative evaluator soundness: evalWhere returns Yes or No only when all read fields exist and operators 
         are definite; every orderBy tail covers full primaryKey (byCodeUnits allowed on PK tails only), skips
        non-finite/null/Date ties, and downgrades conflicts to server-ranked with HiddenOrder evidence. [@R7]

    I20  Catalog completeness and step-12 coherence: every entity static check derives from CHECKS and runtime/evidence 
         diagnostic from CATALOG, verified across step-12 transfers, kanban (1,024 cards / 8 boards), and chat. [@R16]

operations
    entity(config)
        requires  unique id in app; fields is non-empty Schema.Struct; primaryKey (PK | nonEmptyArray) subsets fields;
                  optional version names single non-PK field (not string).
        ensures   returns frozen branded Entity face carrying Record, Key, Order, order, patch, delete, fields, delta,
                  row, pick, and get builders; zero work started.
        fails     InvalidConfiguration on duplicate id, empty primaryKey, unknown field, version in PK, or string 
                  version.

    domain(id, entries)
        requires  unique domain id; each read has output Schema; write uses output Schema for .one/.list and .confirms
                  when deleting versioned records without full row; listen requires a stream declaring delivers:
                  "every"; each operation in at most one domain/entry; <= 1 .byKey loader per entity across App.
        ensures   returns frozen Domain face providing Domain.outcomes(...) (plus direct bare read/listen Domain
                  binding) into definition operations: ({ E }) => ... and Domain.entry.get readers.
        fails     InvalidConfiguration on duplicate operation, two .byKey loaders, un-covered inputs, invalid orderBy
                  tail, UndeclaredEntity, DeleteVersionMissing, ListenRequiresEvery, or InvalidWriteKeySelection.

    bootAndAdmitEntities(source, stored, now)
        requires  source in { Boot, Adopt(entry), Hydrate(token) }; compiled live + lazy catalogs.
        ensures   decodes CacheKey.Entity and Head.claims strictly via EntityRefRows; sets unheldSince := now on boot 
                  (Q1);
                  stashes lazy-only bytes in dormantCache/dormantClaims; keeps already-heard Held (hold === "Held" &&
                  unknown === None) without re-owing unknown Restored while installing ActiveClaim + Held mark + forced
                  repair cleanly; preserves zero user callbacks (I8).
        fails     field/entity corruption resolves to FieldDropped or Discard (EntityDiscarded); lazy collision aborts
                  Adopt atomically with zero mutation.

    joinRecordQueue(attempt, owner, targets)
        requires  attempt promoted from lane.queue; storeDisabled is none; canonical sorted targets.
        ensures   enqueues attempt in each target RecordQueue; when behind slot 0 stays WaitRecord (started = None)
                  persisted only inside Lane.queue; computes initial predicts overlay isolating per-field throws
                  (PredictionFault + Uncomputed fallback) and top-level throws (no overlay, still dispatches); on
                  front of ALL targets rebases valid targets, sets started, persists Ack with Head.claims, enters
                  Phase.Acknowledging, then Phase.OnWire when the Ack lands, and creates UnechoedWrite trackers
                  (writeSeq := tx.mintPosition() from world.counter) for unversioned targets.
        fails     NotSent { ModuleDisabled } if storeDisabled; emits PredictionFault/Defect without blocking write.

    settleWrite(attempt, channel, ending, landedAt)
        requires  attempt currently owns lane.head (or WaitRecord superseded/cancelled/left).
        ensures   1. Success: decodes .one/.list or .confirms rows; confirms per-field judge; recomputes consolidated
                  deltas over pre-prediction and post-settlement bases; triggers repair checks; retires confirmed
                  predictions + older claims; decrements UnechoedWrite.unsettledCount (clearing UnechoedWrite when
                  unsettledCount === 0 && !doubted); pops RecordQueues and wakes slot-0 waiters; clears Held mark ONLY
                  for this Attempt.
                  2. Definite Failure / NotSent / Superseded / Cancel / Leave: drops claims & predictions, decrements
                  UnechoedWrite.unsettledCount (if dispatched) and clears UnechoedWrite on non-application when
                  unsettledCount === 0, pops RecordQueues, wakes slot-0 waiters, preserves confirmed base.
                  3. Unknown (including Cancelling -> Answered with unknown Cancelled): keeps Held mark + live
                  predictions, holds RecordQueue, schedules prioritized coalesced forced repair via requestForcedRepair
                  (skipping new ForcedRepair Lookup when Life.Disposing is active).
                  4. Every ending runs in `EntityStepOrder`: the store's effects first, the machine's ending after.
                  A predicted field a success does not carry stays unconfirmed and schedules one confirming read (an
                  affected answer already refetching, else the loader, else the first active answer carrying it, in
                  canonical order); with no carrier the prediction ends and the field is dropped.
        fails     InvalidUpdate / Defect on schema mismatch; sets storeDisabled if store invariant fails.

    applyReadResponse(answerKey, input, result, isRepair, isPagedStep, askedAtSeq, landedAt)
        requires  active answer entry; result from lookup.
        ensures   Success: extracts entities + verifies conservative order (HiddenOrder fallback); checks confirmJudge
                  (compareEntityVersion(incoming, stored) -> position -> schemaEquivalence); clears UnechoedWrite doubt
                  (and clears entry when unsettledCount === 0) when askedAtSeq > writeSeq (shared world.counter);
                  updates confirmed/unconfirmed fields (scheduling confirming lookup on vanished unconfirmed target
                  outside cascade rule I10); computes deltas (a first sighting included) and repairs or marks the
                  answers they reach per `ResponseKindTable`; proves Quiet marks past basedOn; resets forcedRepair ask
                  count; early-settles paged rebuild when nextCursor === null at k < P.
                  Failure(.gone on .byKey): writes Tombstone at read position + returns failure unchanged; for a
                  forced repair it is a placing answer (`ForcedRepairTable`).
                  Failure(other): preserves previous stale answer; forcedRepair increments ask count -> RepairOverdue.

    applyListenBatch(listenerId, scopeKey, frames, now)
        requires  active StreamTarget.StoreListen registration; called by `core/stream-deliver.ts` inside the step
                  the chunk lands (no `Command.DeliverStoreBatch` round trip).
        ensures   runs pure mapping inside Result.try over one item; a throw, an entity the listen does not list or
                  a patch drops that item's whole batch before any frame applies (Act.InvalidUpdate + Defect); missing 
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
                Resurrect Present; unversioned incomingPos <= tombstone.deleteStartedAt -> Stale.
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
        - Absent field -> Maybe. Absent optional input without default -> identity under root/And, dropped bound in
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
            6. Answer targeted by explicit alsoChanges(Entity.all / Entity.where / Entity.fields): Entity.fields marks
                fields unconfirmed, schedules confirming read, and repairs ONLY lists inspecting those fields in
                where or orderBy.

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
        Held (hold)               forced repair settles                 Held; each target's queue is released when
            its slot 0 is this `Held` head, and stays held otherwise (I12); predictions end, the claim stays for the
            mark and the saved head.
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
            `WaitRecord` write or a retry waiting its turn; a held head behind, not retried, is not ready). Events that 
                can make it hold: a
            waiter joins; the identity is disposed, forgotten or ends by grace; the write ahead leaves or settles,
            bringing a held head to the front; a head goes `Held`; a boot restores held heads; a reload. One owner,
            `core/entity-queues.ts`, checks the condition over every queue once the step's inputs and turns have
            run, again after each yield it causes, so no event needs its own call. A grace end whose lane a sibling
            adopts leaves the head bound: no yield. Why: a per-event re-check missed grace end and a held head
            reaching the front in two review rounds; one check of the condition covers every event, new ones too.
            Its moves are part of the step (`EntityStepOrder` 6) and its one capture. Reverse: re-check from each
            event in the list.

    ForcedRepairTable = `world.forcedRepairs` per record (owner: `core/entity-store.ts`)
        [decided: agent requirements 2026-11-28]. Why: interrupted asks counted as failures (three pagehides gave a
        false `RepairOverdue`), and a record no answer carries held its queue forever. Reverse: count every settled
        ask; hold until news.
        State              Input                                         Next / effect
        absent             an unknown on the record, a restored unknown  Asking { asks: 1 }: one prioritized Lookup
            through an affected answer, else the loader, else the first active answer carrying the record.
        absent             as above, no carrier                          absent: settles at once without a Lookup;
            the queue is released, predictions end, the touched fields are dropped so the next reader fetches; the
            mark stays.
        Asking { n }       the Lookup places the record                  absent; base updated; held queues released
            per `RecordQueueTable`; ask count reset.
        Asking { n }       the `.byKey` loader answers its `.gone` tag   absent, as a placing answer: the Tombstone it
            writes (`applyReadResponse` Failure(.gone)) places the record; the hold is released, the mark stays; not a
            failed ask [decided: agent requirements 2026-11-28]. Why: case: a delete's answer is lost and the forced
            ask hears `NotFound`; read as a failure it asks again and again and ends RepairOverdue with the queue held
            over a record the server says is gone; read as placing it, the tombstone settles it. Reverse: count
            `.gone` as a failed ask.
        Asking { n }       the Lookup fails, n < forcedRepairMaxAsks     Asking { n + 1 }: asked again.
        Asking { n }       the Lookup fails, n = forcedRepairMaxAsks     Overdue; `RepairOverdue`; hold and mark stay.
        Asking { n }       the Lookup is interrupted (pagehide)          Asking { n }; asked again when its parked
            ending settles as the page resumes; not a failed ask.
        Asking / Overdue   another read asked after the unknown places   absent, as its own Lookup placing it would;
            the record                                                   the ask count resets.
        Asking { n }       news (below)                                  unchanged: news joins the running ask.
        Overdue            news                                          Asking { asks: 1 }.
        any                `Life.Disposing`                              no new Lookup; a running one may settle;
            the saved `Held` head restores it at the next boot.
        any                disposal end                                  cleared.
        News: a new unknown on the record (a re-send's StillUnknown included), a give-up that leaves a mark, an
        answer the store cannot place, a newer value landing past a running repair, a reload's restored unknown.

    MarkTable = `world.marksByRecord` per record and Attempt (owner: `core/entity-store.ts`)
        [decided: agent requirements 2026-11-28]. Why: R9 let a frame demote a given-up mark, which the Plan forbids,
        and forget deleted marks. Reverse: none wanted.
        State                   Input                                          Next
        Held                    its own Attempt succeeds                       removed.
        Held                    a read, forced repair, failure, StillUnknown,  unchanged.
            a later write's success, a frame, time.
        Held                    release, ignore, a cancel's end, forget, yield Held { givenUpAt: now }: uncertain, and
            asks one read (a running forced repair serves).
        Held { givenUpAt: s }   a read or repair asked at or after s lands,    Quiet: unconfirmed on the fields its
            the forced repair running at s lands, or a later success           prediction touched.
            (landing order) carrying every field
        Held { givenUpAt: s }   a frame                                        unchanged.
        Quiet                   guarded proof (version strictly past basedOn,  removed.
            on its targets, or a later success of the contract with the same business keys).
        Quiet                   an equal version, a refusal                    unchanged.
        Quiet                   a live `.covers` session, no open gap, filter  hidden, not ended; a removal is never
            reading no field the write changed                                 hidden; an open gap shows it.
        Held                    reload                                         rebuilt from the saved `Held` head.
        Held { givenUpAt }, Quiet  reload                                      gone: no saved shape holds a mark
            (Q1, Q2), and restored records start stale while covered answers with subscribers refetch (restore).
        any                     disposal end                                   cleared.

    RepairChainTable = one answer's repair (owner: `core/entity-store.ts`) [decided: agent requirements 2026-11-28].
        Why: R8 said nothing of a change or a failure mid-rebuild, or of a second request. Reverse: none wanted.
        State                   Input                                          Next / effect
        idle                    a repair is due                                Running when a slot is free, in
            `RepairHeap` order (I11).
        Running                 a repair is due again (not a paged matching    one trailing refetch, started when the
            change)                                                            running one settles (never two).
        Running                 its response, or page P, lands                 idle, chain swapped; then the trailing
            refetch if one is due.
        Running (paged)         a matching change before page P lands          restart from page 1; the old chain
            stays served stale.
        Running (paged)         page k < P answers `nextCursor: null`          settle: swap pages 1..k, drop k+1..P.
        Running                 a page or response fails                       idle; the previous chain stays, stale
            with the failure; then the trailing refetch if one is due.
        Running                 a page is interrupted (pagehide)               restart from page 1 when its parked
            ending settles; not a failure.
        Running                 the answer's last subscriber leaves            idle; marked stale.
        any                     `Life.Disposing`                               `RepairHeap` cleared; no new page.

    ListenTable = a `StoreListen` batch or gap against the store (owner: `core/entity-listen.ts`)
        [decided: agent requirements 2026-11-28]. Why: batches reached the store by a host command and a later
        input, so a frame was positioned after reads it preceded, and failure and close reasons had no row.
        Reverse: keep `Command.DeliverStoreBatch` with the landing step's position carried in it.
        Case: an unversioned frame (title "B") lands at step N; a `.one` read asked at N+1 lands at N+2 with "C";
        through the host the frame applies at N+3, positioned after the read, and shows "B". In the core at N, the
        read started after it and "C" stands. In the core.
        Record state            Frame                                          Effect
        absent                  `Entity.delta` / `Entity.row`                  Present, unheld (GC after
            entityGcTime), so a lookup started before it cannot install an older field.
        absent                  `Entity.delete`                                versioned: Tombstone at its version;
            unversioned: an in-memory tombstone only while lookups started before it are in flight.
        Present                 delta / row / delete                           `EntityVersionJudge`; deltas match.
        Tombstone               any                                            the tombstone guard (`judgeField` 1).
        claims live             any                                            base updated, predictions replayed over
            it; no repair from predictions.
        forced repair Asking    a newer value                                  news: joins the running ask.
        paged repair Running    a matching change                              `RepairChainTable` restart.
        unversioned, unechoed   differs from the write                         doubted, not applied; one confirming
            read is scheduled (`UnechoedWrite`).
        unversioned, unechoed   equal to the write (`schemaEquivalence`)        applied; the echo clears the doubt.
        gap open (Unproven)     any                                            applied; covered fields stay unconfirmed
            until a read asked after the gap lands on that record; a second gap moves the bar to itself.
        A `StoreListen` session keeps no bookmark, so it never hears Reset (a restored bookmark's reset); its gaps are
        Unproven, Lost, End and Release [decided: agent requirements 2026-11-28]. Why: Reset comes only from a saved
        bookmark (`admit-position.ts`). Reverse: none; a bookmark for listeners would bring it back.
        Gap: Unproven / Lost / Reset mark covered non-key fields unconfirmed and suspend Quiet hiding; End and Release
        mark nothing; each refetches covered answers with subscribers and marks the rest stale. A session failure
        (`Closed`, `Silent`, `Flapping`, `Defect`, `Interrupted`, a declared failure) is End; a listener's close is
        Release. A hidden page is no store state: the store applies what the session delivers, when it delivers it.
        A listen entry opens while an actor's activity subscribes it (`O.Domain.entry.subscribe(input)`), as any
        stream placement does, and its frames go to the store, never to that actor
        [decided: agent requirements 2026-11-28]. Why: nothing said who opens one; Q5 already binds listen entries
        under `operations`. Reverse: open a listen entry while any answer it covers is active.

composition
    flow
        Offers & Needs seams integrating EntityStore into existing codebase files without breaking invariants.

        - **Offers** `CacheKey` (`Entry | Entity` escaping `%`, `/`, `|`), `SavedEntity` (`Held | Tombstone`),
            `SavedClaim` (`Patch | Delete`), and `EntityRefRows`: total decode codecs without altering 
                `RecordKey.owner`.
        - **Offers** `entity`, `domain`, `Domain.outcomes`, `read`, `write`, `listen`, query/order AST combinators,
            `Entity.get`, `Domain.entry.get`, `cp.entity`, and `domainPropertyOptions`: inferred zero-annotation API.
        - **Offers** `StoreListen` `onBatch` / `onGap` and internal `compareEntityVersion(incoming, stored)` for T115.

        Required codebase & Spec amendments on merge:
        - `Records` / `record-key.ts` & `record-shape.ts`: extract `CacheKey`, keep `SavedEntry` (`{ data, at }`), bump
            `FORMAT = 9`, widen `envelopeOf` to `[6, 7, 8, 9]`, widen non-head `Lane` schema for `WaitRecord`, add
            `EntityRecord` to `bodiesDigest`, add `Mark.Entity` to `world.ts`/`persist.ts`, amend `Records.spec:265-266`
            (`CacheKey`), `Records.spec:334` (`SavedClaim.kind`), `Records.spec:344-347` (`SavedEntry` kept without
            `_tag: "Entry"`, `SavedEntity.Tombstone` required `version`), `Records.spec:694` (`claims` `notLoaded` ->
            `Waits`), and `Records.spec:697-698` (`EmptyHeld` `Discard` & `Tombstone.version` `Discard`).
        - `Records` / `lanes.ts`, `lane-moves.ts`, `admit-work.ts`, `incarnations.ts`, `lane-adopt.ts`, `disposal.ts`,
            `alarm-drift.ts`, `vocabulary.ts`: `WaitRecord` `started = None` + `sendPromoted` guard, no
            `Displaced.claims`, already-heard `Held` preserve `unknown: None`, `Forget(actor)` drops actor domain
            lanes/claims/queues, `retargetHeldLane` re-owners claims/marks/queues, `disposal.ts#started()` stops new
            `ForcedRepair` `Lookup`s / clears `RepairHeap` / clears `Alarm.CollectEntity` while `disposal.ts#end()`
            clears `world.entities` / `claimsByRecord` / `recordQueues` / `marksByRecord`, `CollectEntity` drift
            parity, add `"ModuleDisabled"` to `Decline` and `Abandoned` to `Unknown` (Q7; `Flow.Unknown`'s pins in
            `tests/types/operations-endings.test-d.ts` gain both).
        - `Streams` / `evidence-of.ts` & `evidence.ts`: widen `Act.InvalidUpdate` & `CleanupOf` target for
            `StoreListen` without `ActorId`, handle `delivers: "every"` + `MissedTag` including `Lost`.
        - `Streams` / `stream-deliver.ts` & `streams.ts`: a `StoreListen` chunk, gap, failure or close calls
            `applyListenBatch` / `applyListenGap` in its own step (`ListenTable`); `Command.DeliverStoreBatch` and
            `Command.NotifyStoreGap` stop being the store's path.
        - `Operations` & `contract.ts` / `definition.ts`: add `output?`, `guarded?`, `{ basedOn }` on `Transaction` /
            `CommitContextOf`; accept `Domain` / `Domain.outcomes(...)` alongside `Bound` ops in `operations: ({ E }) 
                =>`;
            forbid `.optimistic`/`.setData`/`.clear` on `O.Domain.entry`.
        - `Changes`, `Types`, `Host` & `vite.config.ts`: propagate actor/scope `Tx.Touched`, check entity/store revision
            alongside `sameValue` in `host/publication.ts#reuse` (or expose entityRev on `Snapshot`), type `Entity.get`
            / `Domain.entry.get` via pure core/root `EntitySnapshot` + shared core symbol hook (zero `src/host/` imports
            in `src/entity.ts` / `src/domain.ts`, obeying `hostFromCore`), wire `cp.entity`, extend `census.test-d.ts`
            allowlists/paths if needed, add `no-optional-domain-properties` overrides only on new public builder option
            files.

rules
    Static   checks (CHECKS)
             DuplicateEntityId, DuplicateDomainId, DuplicateDomainOperation, DuplicateByKeyLoader, UndeclaredEntity,
             GoneWithoutKey, InvalidVersionField, DeleteVersionMissing, VersionInFilter, VersionInOrder,
             VersionInPatch, IncompleteOrderTail, UncoveredReadInput, UndeclaredPredictTarget, InvalidWriteKeySelection,
             CallSiteOptimisticOnDomain, DomainWriteCancelConcurrency, ListenRequiresEvery, ListenUnversionedWarn,
             GuardedUnbound, GuardedWithoutVersion, GuardedWithoutTarget
    Runtime  & Evidence codes (CATALOG)
             Stale, ContestedField, HiddenOrder, VersionRequiredOnDelta, SchemaValidation, Defect, StorageFailure,
             InvalidConfiguration, PredictionFault, RecordHeld, RepairOverdue, GuardContradicted, ModuleDisabled,
             EntityDiscarded, FieldDropped

realization typescript
    Modules under packages/flow-state-v3/src/
        src/entity.ts, src/entity-types.ts         entity(...), Entity builders/views/order, EntitySnapshot boundary
        src/domain.ts, src/domain-types.ts         domain(...), Domain.outcomes, read/write/listen, query AST
        src/core/entity-record.ts                  CacheKey, SavedEntity, SavedClaim, WaitRecord lane, EntityRefRows
        src/core/entity-version.ts                 internal compareEntityVersion + schemaEquivalence (used by T115)
        src/core/entity-eval.ts                    3-valued evalWhere, HiddenOrder check, nested Map eqBuckets
        src/core/entity-snapshot.ts                core EntitySnapshot reader symbol hook (hostFromCore clean)
        src/core/entity-store.ts                   World EntityStore engine, RepairHeap, queues, marks, GC/disposal
        src/core/entity-listen.ts                  StoreListen onBatch / onGap + schemaEquivalence unechoed tracker
        src/core/entity-queues.ts                  record queues, kept claims, the yield check
        src/core/entity-judge.ts, entity-repairs.ts    records (`ResponseKindTable` judged), repair chains and marks
        src/host/snapshot-entities.ts              Entity.get / Domain.entry.get projection + (entityRev, claimsRev,
            pickKey) memo reuse
        src/host/testing/domain-testing.ts         cp.entity, domainPropertyOptions, audit refetch verifier

    Core constraints
        Pure and synchronous inside src/core/: no Effect runtime, promises, timers, JSON.stringify, runtime typeof, or
        module-level mutable state. Obey all lint-bomb rules: zero *Shape TS identifiers, zero delimited id strings,
        Schema.optionalKey/Option inside models, frozen views via core/frozen.ts under Story/dev.
        Zero erased types exported from src/index.ts or src/host/testing/index.ts per census.test-d.ts.

coverage
    @R1    enforced_by [@I1, @I4, @I5]      proven_by [@T1, @T2]
    @R2    enforced_by [@I2]                proven_by [@T3, @T4]
    @R3    enforced_by [@I3, @I4]           proven_by [@T1]
    @R4    enforced_by [@I5]                proven_by [@T2]
    @R5    enforced_by [@I2, @I6, @I7]      proven_by [@T3, @T4]
    @R6    enforced_by [@I7, @I9]           proven_by [@T4, @T5]
    @R7    enforced_by [@I19]               proven_by [@T6]
    @R8    enforced_by [@I10, @I11]         proven_by [@T7]
    @R9    enforced_by [@I12]               proven_by [@T8]
    @R10   enforced_by [@I13]               proven_by [@T9]
    @R11   enforced_by [@I8, @I14, @I15]    proven_by [@T10]
    @R12   enforced_by [@I16]               proven_by [@T11]
    @R13   enforced_by [@I18]               proven_by [@T11, @T12]
    @R14   enforced_by [@I18]               proven_by [@T7, @T12]
    @R15   enforced_by [@I9, @I17]          proven_by [@T5]
    @R16   enforced_by [@I20]               proven_by [@T12]

tests
    T1  RefRows totality and alphabet mutation (T125 H12): compile-time RefMapsOf check plus runtime mutation test 
        flipping every field of SavedEntity (Held, Tombstone), SavedClaim, CacheKey, and WaitRecord Lane verifies exact
            Discard/Dropped/Waits(Dormant)/Starts/EmptyHeld behavior across 0-field and >=1-field entities. [@I3, @I4]
    T2  Tombstone GC & single RuntimeDefaults clock (Q1): versioned delete blocks <= version reads and StoreListen 
        frames until RuntimeDefaults.entityGcTime expiry; unversioned delete guards in-flight lookups with zero
            persisted tombstone; boot sets unheldSince := now and respects entityGcTime <= 0 deferral; 
                disposal.ts#started()
            stops ForcedRepair Lookups and clears RepairHeap + CollectEntity while preserving OnWire settlement until
            disposal.ts#end() clears world.entities/claimsByRecord/recordQueues/marksByRecord. [@I5]
    T3  Cross-identity H8 reload, Forget, retargetHeldLane & already-heard Held recovery: two actors hold/write same 
        entity; crash, WaitRecord restore (NotSent Restored), already-heard Held restore without re-owing Restored,
            retargetHeldLane owner transfer, and Forget(actor) lane/claim cleanup. [@I2, @I6, @I7]
    T4  Multi-record deadlock freedom, numeric mintSeq & basedOn rebase: (A, B) vs (B, A) swaps serialize cleanly; 
        mintSeq > 9 compares numerically against < 10; multi-target [K, L] rebases only on uniform monotonic earlier
            success; O.x.retry() overlaps ForcedRepair safely without unblocking active slot 0; `EntityStepOrder`:
            a success whose handler commits on the same record queues behind the promoted waiter; every
            `RecordQueueTable` row (Ack refused, pagehide while OnWire, retry behind another holder). [@I6, @I9]
    T5  Pure overlay & checkReplays fault isolation: mutating frozen beneath/input, per-field throw, top-level predicts 
        throw, or schema rejection emits PredictionFault / Uncomputed without dropping server writes or setting false
            state. [@I9, @I17]
    T6  Three-valued filter golden table & HiddenOrder downgrade: verifies every operator/null/uncarried/absent-input 
        cell; number/Date conflict raises HiddenOrder -> server-ranked; Date ms ties skip; PK string tie-break works
            while non-PK string ordering fails InvalidConfiguration. [@I19]
    T7  Oracle propertyTest, counterfactual repair, eqBuckets fallback & early paged settle (Q6): kanban/dispatch-desk 
        oracle verifies unorderedList/orderedList/alsoChanges rules, partial Entity.delta omitting unknown indexed
            fields falling back to allAnswers(entityId), repairSlots=4 heap order, zero cascade, confirming-read 
                fallback,
            and early paged settle when page k < P returns nextCursor === null; `RepairChainTable` (trailing
            refetch, restart on a matching change, failed and interrupted pages). [@I10, @I11]
    T8  Forced repair, unknown release, quiet demotion, and guarded proof (Q6): ask budget=3 -> RepairOverdue, 
        Cancelling -> Answered (Cancelled) repair, .covers({ record, input }) suspension across gaps, GuardContradicted
            voiding; `ForcedRepairTable` (no carrier, interrupted asks across pagehide, news joining, Overdue) and
            `MarkTable` (a frame demotes nothing, forget gives up, reload drops given-up marks). [@I12]
    T9  StoreListen doubt, delivers: "every", & missing-version drop: listen rejects non-"every" streams 
        (ListenRequiresEvery); missing Entity.delta version drops only that frame (Act.InvalidUpdate +
            VersionRequiredOnDelta, no ActorId); mapper throw drops whole batch (Defect); Entity.row clears omitted 
                optional
            fields; UnechoedWrite uses tx.mintPosition() shared with askedAtSeq and cleans up on non-success settlement 
                and
            collectDue; `ListenTable` (frame for an absent record, frame mid-repair, failure as End, close as
            Release, positioned at its landing step). [@I13]
    T10  Lazy adoption atomic rollback, SSR hydrate & internal comparator: colliding lazy entity/loader rolls back 
         cleanly; dormant claim wakes once domain adopts; hydrate excludes sensitive/claims/tombstones via internal
             compareEntityVersion (incoming, stored). [@I8, @I14, @I15]
    T11  Public type pins & census (PT1-PT8): positive expectTypeOf beside every @ts-expect-error for Entity (all, 
         where, Record.Type, Order, EntityView with missing/predicted), Domain.outcomes, O.Domain.entry via
             operations: ({ E }) => ..., Entity.get with const S over EntitySnapshot (hostFromCore clean) + publication
             entityRev reactivity, cp.entity, domainPropertyOptions, ErasedIn = never in census.test-d.ts. [@I16]
    T12  Step-12 fixtures & 1,024-card benchmark: transfers (Statement, paged, .gone, POST_DELETE_FAILED reversal), 
         kanban (S2 1,024 cards in one column, S3 8 distinct board domains, excluding step-15 CardDetail S7), and chat
             (history pages, send serialize idempotency, guarded edit, .gone tombstone). [@I18, @I20]
