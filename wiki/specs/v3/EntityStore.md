# EntityStore: companion to the Spec

**Bottom line:** `EntityStore` adds one runtime store for entity records (`entity(config)`), shared declarative domains
(`domain(id, entries)` with `Domain.outcomes`), conservative non-cascading repair, serialized per-record write queues,
`Head.claims`-owned optimistic marks (`H8`), and total `SavedEntity` / `SavedClaim` admission (`H12` +
@spec.Records.R15).

Today's `packages/flow-state-v3/src/` sits at `FORMAT = 9` (`src/core/record-shape.ts:10`,
`src/core/entity-record.ts:287`) with `Head.claims`, `RecordKey` vs `CacheKey`, and `SavedEntity`. Under
@proposal.entity-store-rev3 and @proposal.multitab-coherent-handover (@task.V3.T171, @task.V3.T172,
@task.V3.T27), `EntityStore` steps cleanly to `FORMAT = 10`, normalizes `Answer`s (`Pending | Landed | Gone |
Denied`, zero circular anchor holds, derived `stale`), adds `.pick`, `.fields`, `Entity.where`, `.carries`,
`.alsoChanges`, `.staleOnChange()`, `.denied`, plural `.gone`, `O.Domain.invalidateAll`, `AnswerView.error`,
`Hydration.spec` `R13` `MergeTable`, `Dormant` `Adopt` entity/answer retention, T172 `StillUnknown` + `Bug 5C`
carrier/queue fixes, `SnapshotDeps` `O(affected)` reactivity, expanded `RuntimeCut.domains`, and Multi-Tab
`TabChannel` coherence.

---

## 1. Walkthrough & Complete Before/After Code (`kanban` Step 12)

Consider step-12 `kanban`: `1,024` single-column cards (`S2`), `8` boards with distinct domains (`S3`), `MoveCard`
updates, pushed collaborator frames on `boardEvents`, and versioned deletes with tombstones.

### Before (Manual Read Optimistic Updates — Pre-EntityDomains)

```ts
// existing: resource, transaction, definition, machine, Flow, Schema
// user-defined: KanbanApi, BoardCardList, MoveCard, CardRow, DragCardDef, DragCard
import { Schema } from "effect";
import { definition, Flow, machine, resource, transaction } from "flow-state";

const BoardCardList = resource({
  id: "Kanban/boardCards",
  input: { boardId: Schema.String, columnId: Schema.String },
  output: Schema.Array(CardRow),
  key: ["boardId", "columnId"],
  services: [KanbanApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => KanbanApi.use((api) => api.listCards(input)),
});

const MoveCard = transaction({
  id: "Kanban/moveCard",
  input: { id: Schema.String, boardId: Schema.String, columnId: Schema.String, position: Schema.Number },
  key: ["id"],
  concurrency: "serialize",
  services: [KanbanApi],
  commit: (input, { attempt }) =>
    KanbanApi.use((api) => api.moveCard(input, { idempotencyKey: attempt.id })),
});

const DragCardDef = definition({
  id: "Kanban/DragCard",
  states: ["IDLE", "MOVING", "UNSURE"],
  events: { Move: { id: Schema.String, boardId: Schema.String, columnId: Schema.String, position: Schema.Number } },
  internalEvents: { Moved: {}, MoveUnsure: Flow.uncertain({}) },
  operations: ({ E }) => ({
    boardCards: BoardCardList.outcomes({ value: Flow.ignore, failure: {} }),
    moveCard: MoveCard.outcomes({ success: E.Moved, failure: {}, unknown: E.MoveUnsure }),
  }),
});

// Problem before EntityStore:
// 1. Call sites manually patch each BoardCardList entry via optimistic helpers — duplicated per screen.
// 2. Two lists holding the same card can disagree on card.title or position after a crash or cross-actor move.
// 3. No persisted entity cache, version comparison, tombstones, or cross-actor queue serialization per card.
```

### After (Declarative Entity, Domain & Machine Surface)

Note the real `contract.ts` / `definition.ts` extensions explicit here:
- `Transaction` (`src/contract.ts`, `contract-types.ts`) gains optional `output?: Schema`, optional `guarded?: boolean`,
  and `CommitContextOf` exposes `basedOn` (existing un-guarded `Transaction`s remain untouched).
- `operations: ({ E }) => ({ ... })` (`definition.ts:152`) preserves its callback shape and accepts standalone
  `Bound` ops, `Domain.outcomes({ ... })` binding domain entries to `E.*`, and bare read/listen `Domain`s cleanly.

```ts
// existing: resource, transaction, stream, definition, machine, Flow, Schema
// NEW: entity, domain, read, write, listen, and, eq, Entity.order, Entity.get, Domain.entry.get,
//      EntitySnapshot, Domain.outcomes, .confirms, Transaction.{output, guarded, basedOn}
// user-defined: KanbanApi, KanbanStream, Card, cardOrder, KanbanDomain, AuthDomain, pingTx, DragCardDef, DragCard
import { Option, Schema, Stream } from "effect";
import { and, definition, domain, entity, eq, Flow, listen, machine, read, resource, stream, transaction, write }
  from "flow-state";

export const Card = entity({                                     // NEW: no gcTime (Q1 uses entityGcTime default)
  id: "Kanban/Card",
  fields: {
    id: Schema.String,
    boardId: Schema.String,
    columnId: Schema.String,
    title: Schema.String,
    position: Schema.Number,
    revision: Schema.Number,
  },
  primaryKey: "id",
  version: "revision",
});

export type CardRecord = typeof Card.Record.Type;                // NEW: PT3 schema .Type, zero hand-written shape
export const cardOrder = Card.order((card, { asc }) => [         // NEW (Q4): closes ticket.domain.ts:45-46 gap
  asc(card.position),
  asc(card.id),
]);

const cardByIdRes = resource({
  id: "Kanban/cardById",
  input: { id: Schema.String },
  output: Card.Record,
  key: ["id"],
  services: [KanbanApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => KanbanApi.use((api) => api.getCard(input)),
});

const boardCardsOut = Schema.Struct({
  cards: Schema.Array(Card.Record),
  nextCursor: Schema.NullOr(Schema.String),
});

const boardCardsRes = resource({
  id: "Kanban/boardCards",
  input: { boardId: Schema.String, columnId: Schema.String, cursor: Schema.NullOr(Schema.String) },
  output: boardCardsOut,
  key: ["boardId", "columnId", "cursor"],
  services: [KanbanApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => KanbanApi.use((api) => api.listCards(input)),
});

const columnCountRes = resource({
  id: "Kanban/columnCount",
  input: { boardId: Schema.String, columnId: Schema.String },
  output: Schema.Struct({ count: Schema.Number }),
  key: ["boardId", "columnId"],
  services: [KanbanApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => KanbanApi.use((api) => api.countCards(input)),
});

const moveCardTx = transaction({
  id: "Kanban/moveCard",
  input: { id: Schema.String, columnId: Schema.String, position: Schema.Number },
  output: Card.Record,                                           // NEW: write output Schema decodes confirmed row
  key: ["id"],
  concurrency: "serialize",                                      // existing: reject | latest | serialize | cancel
  guarded: true,                                                 // NEW: supplies basedOn version for server compare
  services: [KanbanApi],
  commit: (input, { attempt, basedOn }) =>
    KanbanApi.use((api) =>
      api.moveCard(input, { idempotencyKey: attempt.id, ifMatch: Option.getOrUndefined(basedOn) }),
    ),
});

const deleteCardTx = transaction({
  id: "Kanban/deleteCard",
  input: { id: Schema.String },
  output: Schema.Struct({ deletedAt: Schema.Number, revision: Schema.Number }),
  key: ["id"],
  concurrency: "reject",
  guarded: true,
  services: [KanbanApi],
  commit: (input, { attempt, basedOn }) =>
    KanbanApi.use((api) =>
      api.deleteCard(input, { idempotencyKey: attempt.id, ifMatch: Option.getOrUndefined(basedOn) }),
    ),
});

const boardStream = stream({
  id: "Kanban/boardStream",
  input: { boardId: Schema.String },
  output: Schema.Struct({
    _tag: Schema.Literals(["Patched", "Removed"]),
    card: Card.Record,
  }),
  key: ["boardId"],
  services: [KanbanStream],
  delivers: "every",                                             // existing (@spec.Streams): "every" | "latest"
  subscribe: (input) => Stream.unwrap(KanbanStream.use((s) => s.subscribeBoard(input))),
});

const columnCountRead = read(columnCountRes)
  .derivedFrom(Card, ["boardId", "columnId"])
  .where(({ record, input }) =>
    and(eq(record.boardId, input.boardId), eq(record.columnId, input.columnId)),
  );

export const KanbanDomain = domain("Kanban", {                   // NEW: shared declarative domain
  cardById: read(cardByIdRes)
    .one(Card)
    .byKey(({ input }) => ({ id: input.id }))
    .gone(["NotFound"])
    .denied(["Forbidden"]),
  boardCards: read(boardCardsRes)
    .list(Card, ({ output }) => output.cards)
    .where(({ record, input }) =>
      and(eq(record.boardId, input.boardId), eq(record.columnId, input.columnId)),
    )
    .orderBy(cardOrder)
    .pagedBy("cursor", ({ output }) => output.nextCursor)
    .denied(["Forbidden"]),
  columnCount: columnCountRead,
  moveCard: write(moveCardTx)
    .one(Card)
    .predicts(({ input }) =>
      Card.patch({ id: input.id }, { columnId: input.columnId, position: input.position }),
    )
    .alsoChanges(({ output }) => [columnCountRead.where({ boardId: output.boardId })]),
  deleteCard: write(deleteCardTx)
    .predicts(({ input }) => Card.delete({ id: input.id }))
    .confirms(({ input, output }) =>                             // NEW: extracts versioned Tombstone revision on settle
      Card.delete({ id: input.id }, { version: output.revision }),
    ),
  boardEvents: listen(boardStream)
    .as([Card], (frame) =>
      frame._tag === "Removed"
        ? Card.delete({ id: frame.card.id }, { version: frame.card.revision })
        : Card.delta({ id: frame.card.id }, {
            boardId: frame.card.boardId,
            columnId: frame.card.columnId,
            title: frame.card.title,
            position: frame.card.position,
            revision: frame.card.revision,
          }),
    )
    .covers(({ record, input }) => eq(record.boardId, input.boardId)),
});

const DragCardDef = definition({
  id: "Kanban/DragCard",
  states: ["IDLE", "MOVING", "UNSURE"],
  events: {
    Move: { id: Schema.String, columnId: Schema.String, position: Schema.Number },
    Delete: { id: Schema.String },
    Retry: { id: Schema.String },
  },
  internalEvents: {
    Moved: { columnId: Schema.String, position: Schema.Number },
    MoveConflict: {},
    MoveUnsure: Flow.uncertain({}),                              // existing: unknown routes via Flow.uncertain/ignore
    CardDeleted: {},
    DeleteForbidden: {},
    DeleteUnsure: Flow.uncertain({}),
    CardLoaded: { title: Schema.String },
    CardMissing: {},
    Pinged: {},
  },
  operations: ({ E }) => ({                                      // NEW (Q5): mixes Bound ops + Domain bindings cleanly
    Kanban: KanbanDomain.outcomes({
      cardById: {
        value: E.CardLoaded.from((c) => ({ title: c.title })),
        failure: { NotFound: E.CardMissing, Forbidden: Flow.ignore },
      },
      boardCards: { failure: { Forbidden: Flow.ignore } },
      moveCard: {
        success: E.Moved.from((c) => ({ columnId: c.columnId, position: c.position })),
        failure: { Conflict: E.MoveConflict },
        unknown: E.MoveUnsure,
      },
      deleteCard: {
        success: E.CardDeleted,
        failure: { Forbidden: E.DeleteForbidden },
        unknown: E.DeleteUnsure,
      },
    }),
    Auth: AuthDomain,                                            // NEW (Q5): bare read/listen Domain needs no map
    ping: pingTx.outcomes({ success: E.Pinged, failure: {}, unknown: Flow.ignore }),
  }),
});

export const DragCard = machine(DragCardDef, ({ S, O }) => ({
  default: S.IDLE,
  on: {
    Move: {
      target: S.MOVING,
      actions: [O.Kanban.moveCard.commit(({ event }) => event)], // Zero annotation; no .optimistic allowed
    },
    MoveUnsure: { target: S.UNSURE },
  },
  states: {
    UNSURE: { on: { Retry: { actions: [O.Kanban.moveCard.retry(({ event }) => ({ id: event.id }))] } } },
  },
}));

// Passive snapshot reads (outside render / Story / view)
const readCardView = (snap: EntitySnapshot) =>
  Card.get(snap, { id: "c-1" }, ["title", "columnId", "position"]);
const readBoardList = (snap: EntitySnapshot) =>
  KanbanDomain.boardCards.get(snap, { boardId: "b-1", columnId: "todo" });
```

### Added vs Dropped

- **Authoring builders**
  - *Added:* `entity`, `entity.pick`, `entity.where`, `domain`, `Domain.outcomes` (with read/listen defaults),
    `read` (`.one(Entity | Pick, extractor?)` / `.list` / `.byKey` / `.carries` / `.gone` / `.denied` / `.where` /
    `.orderBy` / `.pagedBy` / `.unordered()` / `.derivedFrom` / `.staleOnChange()` / `.ignoring` / `.unaffectedBy`),
    `write` (`.one` / `.list` / `.fields` / `.predicts` / `.confirms` / `.alsoChanges`), `listen` (`.as` /
    `.covers`), `O.<Domain>.invalidateAll`, query AST (`and` / `or` / `not` / `eq` / `oneOf` / `contains` / `between`
    / `overlaps` / `gt` / `gte` / `lt` / `lte` / `isNull` / `serverMatches(input, fields)`), `asc` / `desc` /
    `Entity.order`, `Transaction` (`output?`, `guarded?`, `basedOn`), `operations: ({ E }) => ...` accepting
    `Bound | Domain`.
  - *Dropped / Forbidden:* `entity({ gcTime? })` (Q1); `AlsoChanged` duplicate mark; call-site `.optimistic`,
    `O.x.setData`, and `O.x.clear` on domain operations; `concurrency: "cancel"` on predicting domain writes.
- **Snapshot & Testing**
  - *Added:* `Entity.get(snapshot, key, pick?)`, `Domain.entry.get(snapshot, input)`, `EntitySnapshot`, `EntityView`
    (`missing` omits confirmed `Absent` fields / `predicted`), `AnswerView` (`Pending | Landed | Gone | Denied`,
    `stale`, `items`, `hasMore`, `error?`), `EntityDeleted`, `cp.entity`, `domainPropertyOptions`.
  - *Dropped / Forbidden:* `compareEntityVersion` on public `Entity` face and `provides` (kept internal inside
    `src/core/entity-version.ts` for @task.V3.T115); `EntityStoreTypes`; importing `src/host/snapshot-types.ts` from
    `src/entity.ts` / `src/domain.ts` (`hostFromCore`); duplicating entity fields across normalized `Answer` caches.
- **Persistence Shapes & Core**
  - *Added:* `CacheKey` (`Entry | Entity | Answer`), `SavedEntityField` (`{ value, version? } | { absent: true,
    version? }`), `SavedEntity` (`Held { fields }` | `Tombstone { version? }` without `at`), `SavedAnswer`,
    `SavedClaim` (`Patch` | `Delete` in `Head.claims`), `WaitRecord` non-head `Lane` encoding, `EntityRefRows`,
    `Mark.Entity`, `Mark.Answer`, `"ModuleDisabled"` in `Decline`, `EntityDiscarded` in `CATALOG`,
    `Act.InvalidUpdate` & `CleanupOf` widened for `StoreListen` without `ActorId`.
  - *Dropped / Forbidden:* `DisplacedAttempt.claims` (Q2); persisted `at` on `Held`/`Tombstone` (Q1); old `FORMAT = 9`
    array-blob domain caches inside `entry/*` (discarded at Boot and Adopt); breaking `SavedClaim.kind` rename; `*Shape`
    TypeScript identifiers (`pickKey` only); delimited template `BucketKey` strings; invented `StorageRefused` codes.

---

## 2. State Inventory & Single-Owner Rules

Every mutable field in `World` (`packages/flow-state-v3/src/core/world.ts`) has one owning module inside `src/core/`.
The order of writes within one step is @spec.EntityStore `EntityStepOrder`; the rows per state are its
`RecordQueueTable`, `ForcedRepairTable`, `MarkTable`, `RepairChainTable` and `ListenTable`:

- **`world.entities`** (`Map<EntityKey, EntityState>`, owner: `entity-store.ts`, persisted as `SavedEntity`): mutated
  only by `admitEntity`, `confirmField`, `confirmDelete`, `collectDue`, `disposeEntityStore` (`disposal.ts#end()`).
- **`world.claimsByRecord`, `world.claimsRev`** (`Map<EntityKey, ActiveClaim[]>`, `Map<EntityKey, number>`, owner:
  `entity-store.ts`, derived index from `Head.claims` + `dormantClaims`): updated atomically whenever heads promote,
  settle, cancel, leave, supersede, retarget, or forget, and cleared in `disposal.ts#end()`.
- **`world.recordQueues`** (`Map<EntityKey, RecordQueueEntry[]>`, owner: `entity-store.ts`, in-memory only): mutated by
  `joinRecordQueue`, `settleWrite`, `abortLane`, `forgetActor`, `retargetHeldLane`, `disposal.ts#end()`.
- **`world.marksByRecord`** (`Map<EntityKey, EntityMark[]>`, owner: `entity-store.ts`, `Held` rebuilt from `Head`):
  mutated by `markUncertain`, `demoteQuiet`, `clearAttemptMark`, `proveGuarded`, `retargetHeldLane`, `forgetActor`,
  `disposal.ts#end()`.
- **`world.forcedRepairs`, `world.confirming`** (`Map<EntityKey, RepairAsk>` owned by `entity-marks.ts`,
  `Map<EntityKey, ConfirmingTracker>` owned by `entity-marks.ts`): orthogonal `Asking`/`Overdue` executor and partial
  `Entity.fields` `Confirming` tracker (`World` + `Boot` restore).
- **`world.entityAnswers`** (`Map<AnswerId, AnswerRecord>` owned by `entity-answers.ts`): normalized `Pending |
  Landed | Gone | Denied` answers with derived `answer.stale` (`FreshnessTable`), `minAsked`, and transient
  `lastError`.
- **`world.answersByRecord`, `world.answersByEntity` (nested `eqBuckets` + `broadAnswers` + `allAnswers`),
  `world.derivedByEntity`** (inverted lookup indexes, owner: `entity-store.ts`): mutated by `attachAnswer`,
  `detachAnswer`, `confirmEntity`, `disposal.ts#end()`.
- **`world.repairQueue` (`RepairHeap`), `world.repairInFlight`** (min-heap priority queue + slot map, owner:
  `entity-store.ts`): `repairQueue` cleared in `disposal.ts#started()`, `repairInFlight` cleared in `disposal.ts#end()`.
- **`world.unechoed`** (`Map<EntityKey, Map<FieldName, UnechoedWrite>>`, owner: `entity-listen.ts`): mutated by
  `recordWriteDispatch`, `settleWrite` (all endings), `onListenFrame`, `applyReadResponse`, `collectDue`,
  `disposal.ts#end()`.
- **`world.dormantCache`, `world.dormantClaims`** (`Map<EntityKey, DormantCacheEntry>`, `Map<EntityKey,
  DormantClaim[]>`, owner: `core/fate.ts`, `@spec.Records S4`): mutated by `boot`, `adoptDomainFragment`,
  `forgetActor`, `disposal.ts#end()`.
- **`world.nextMintSeq`, `world.storeDisabled`**: monotonic `mintSeq` counter (`UnechoedWrite.writeSeq` uses
  `tx.mintPosition()` on shared `world.counter` alongside `askedAtSeq`) and session disable lock, owned by
  `entity-store.ts`.

---

## 3. Resolving Hole H12 (@task.V3.T125) — `CacheKey`, `EntityRefRows`, GC & Internal Comparator (`FORMAT = 10`)

### 3.1 `CacheKey` Separation & Normal Form (`Records.spec I8`)

- **Preserving `RecordKey.owner` (`record-key.ts:12-17`):** Extracting **`CacheKey`** (`Entry | Entity | Answer`)
  with `parseCacheKey` leaves `RecordKey.owner` intact while unifying `entry-store.ts`, `entity-store.ts`, and
  `entity-answers.ts` inside `record-structure.ts` (`Structured.cache`) and `admit.ts`. `CacheKey.Entity` encodes
  `entity/<escapedEntityId>|<keyText>` and `CacheKey.Answer` encodes `answer/<domain>|<entry>|<keyText>`.
- **Unified `FORMAT = 10` & Backward-Compatible Upgrade from Live `FORMAT = 9`:** `record-shape.ts:10` and
  `entity-record.ts:247` step from live `FORMAT = 9` to `FORMAT = 10`; `envelopeOf` widens to `[6..10]`, cache
  envelopes (`Entry`, `Entity`, `Answer`) accept `[9, 10]`. Keeping `SavedClaim.kind: "Patch" | "Delete"` and optional
  `Tombstone.version?` preserves every `FORMAT = 9` `work/*` and `entity/*` record verbatim under `onExcessProperty:
  "error"`. Old `FORMAT = 9` array-blob domain read caches inside `entry/*` classify `Discard` cleanly both at `Boot`
  AND at lazy `Adopt` (populating fresh normalized `answer/*` records while keeping plain `resource` `entry/*`
  intact). Unloaded lazy `entity/*` and `answer/*` bytes stay untouched inside `world.dormantCache`.
- **Normal Form (`Records.spec I8` & `I4`):** Primary-key fields NEVER repeat inside `Held.fields`. `SavedEntityField`
  unifies `{ value, version? } | { absent: true, version? }`, and `Held.fields: {}` is valid even on optional-only
  records (fixing the false `EmptyHeld` discard). Persisted `Tombstone` carries `{ version }` on versioned entities;
  unversioned `Tombstone`s stay RAM-only (`asked <= pos` where `pos = landedPos`, held ONLY by `oldestRunning <= pos`,
  never pinned past `entityGcTime` by plain `Landed` answers).
- **Envelope Independence:** Entity records validate solely against each entity's `fields`, `primaryKey`, and
  `version?` schemas — editing machine states or memory never wipes valid cached entity records.

### 3.2 Complete `EntityRefRows` Table (@spec.EntityStore.I3, `Records.spec R15`)

Every persisted field of `SavedEntity`, `SavedAnswer`, and `SavedClaim` maps strictly over `Records.spec`
`Cell = Dropped | Carried | Starts | ResetRecord | Discard | Dormant | Never` (no `Waits` cell — lazy machines hold
whole bytes in `Dormant` until adoption!) across `(doesNotRead | lacksName | recordLacks | notLoaded)`:

- **1. `cache.Entry.{contract, key, data, at}`** -> `Discard | Discard | Never | Dormant`
  - *Post:* Domain array blobs with `format < 10` discard at `Boot` & `Adopt`; plain reads expire on `now - at >=
    gcTime -> Discard`, else `Starts` stale.
- **2. `cache.Entity.{entity, keyText}`** -> `Discard | Discard | Never | Dormant`
  - *Post:* Bad key / PK failure -> `Discard`; `notLoaded` stashes `Dormant` bytes in `world.dormantCache`; zero user
    callbacks (`I8`).
- **3. `cache.Entity.Held.fields[f].{value|absent}`** -> `Dropped | Dropped | Starts | Never`
  - *Post:* PK in `Held.fields` -> `Discard` whole record. Confirmed `{ absent: true }` omits `Value`; `Held.fields:
    {}` stays valid across all-optional records (`Starts: absent`). Unheld boot sets `unheldSince := now` (`Q1`).
- **4. `cache.Entity.Held.fields[f].version`** -> `Dropped | Dropped | Starts | Never`
  - *Post:* `lacksName` clears version to `None` (stale); `recordLacks` sets `None` if declared.
- **5. `cache.Entity.Tombstone.version`** -> `Discard | Discard | Discard | Dormant`
  - *Post:* Unversioned entities NEVER persist tombstones (`recordLacks` always `Discard`).
- **6. `cache.Answer.{domain, entry, keyText, pages}`** -> `Discard | Discard | Never | Dormant`
  - *Post:* Expired `now - at >= gcTime` -> `Discard`; zero circular anchor `pages[0]` holds (`AnswerTable`).
- **7. `work.claims[i].{entity, keyText}`** -> `Dropped | Dropped | Never | Dormant`
  - *Post:* `notLoaded` stores full `DormantClaim { owner, attempt, mintSeq, claim }` in `world.dormantClaims`
    (marking loaded entities `uncertain: true` and preventing GC without entering `RecordQueue`!).
- **8. `work.claims[i].{kind, fields[f]}`** -> `Dropped | Dropped | Never | Never`
  - *Post:* `SavedClaim` preserves `kind: "Patch" | "Delete"`; stripping `lacksName` fields to empty on `"Patch"` drops
    that claim cleanly.
- **9. `work.claims[i].basedOn`** -> `Dropped | Dropped | Starts | Never`
  - *Post:* `basedOn` encodes/decodes via `meta.version` JSON codec (preserving `Date` and `bigint`); corrupt -> `None`.

Type-level totality over `RefMapsOf` fails compilation if any persisted field lacks a cell; a runtime alphabet mutation
test flips every field and confirms exact `Fate` / `Discard` / `Dropped` behavior.

### 3.3 GC Eviction, Lifecycle Shutdown & Internal Comparator (@task.V3.T115)

- **Held Definition:** An `EntityState` is held if ANY holds: (1) listed in `answersByRecord`, (2) active `.byKey`
  loader subscription, (3) non-empty `claimsByRecord` or in-queue write, (4) non-empty `marksByRecord` (`Held` or
  `Quiet`, never auto-evicted), or (5) `Tombstone.inflightBeforeDelete.size > 0`.
- **Single Clock & Shutdown (`Q1`, `disposal.ts:83-89`, `step.ts:122,202`, `alarm-drift.ts`):**
  - Hold `1 -> 0` sets `unheldSince := now` and schedules `Alarm.CollectEntity { entityKey }` at
    `now + RuntimeDefaults.entityGcTime` (zero persisted `at`, Q1; when `entityGcTime <= 0`, defers cleanly to
    step-end collection). Hold `0 -> 1` cancels the alarm; `alarm-drift.ts` checks `CollectEntity` in `owed`/`ownedBy`.
  - When `Life.Disposing` is active (`disposal.ts#started()`), `settleWrite` / `requestForcedRepair` schedule NO new
    `ForcedRepair` `Lookup`s, `RepairHeap` (`world.repairQueue`) clears, and `Alarm.CollectEntity` clears — while
    `world.entities`, `world.claimsByRecord`, `world.recordQueues`, and `world.marksByRecord` stay intact until
    `disposal.ts#end()` so `OnWire` writes can still settle during `Life.Disposing`. `disposal.ts#end()` clears
    `world.entities`, `claimsByRecord`, `claimsRev`, `recordQueues`, `marksByRecord`, `forcedRepairs`,
    `repairInFlight`, `unechoed`, derived indexes, and dormant stashes.
- **Internal Version Comparator (`compareEntityVersion(entityMeta)(incoming, stored)`):**
  - Lives internally in `src/core/entity-version.ts` for @task.V3.T115 SSR hydrate merge (not exported on public
    `Entity` or `provides`). Parameter order is consistently **`(incoming, stored)`**:
    - Both `None` -> `"Incomparable"`; `Some` vs `None` -> `"Greater"`; `None` vs `Some` -> `"Lower"`.
    - Finite `number`, valid `Date` (`getTime()`), or `bigint` -> exact numeric `"Greater" | "Equal" | "Lower"`.
    - `NaN` / non-finite / invalid `Date` -> `"Incomparable"`. `Schema.String` version fields fail statically with
      `InvalidVersionField`.

---

## 4. Resolving Hole H8 (@task.V3.T126) — Claims in `Head.claims`, `WaitRecord`, & Races

### 4.1 Ownership Cleanup & Drop of `DisplacedAttempt.claims` (`Q2`)

Per Q2 (`[decided: user 2026-11-27]`), `core/cells.ts:285,287` never moves `Cancel` on `OnWire` or `Held` into
`displaced`, and `admit-work.ts:193-225` restores `displaced` without a `Lane`; predicting domain writes also forbid
`concurrency: "cancel"`. Claims persist **exclusively in `Head.claims`** (no `DisplacedAttempt.claims`).
- **Atomic Pop & Clear:** Any `CommitLatest` supersede (`Move.Replace`), `Cancel` (`EndUnsent`, `Release`), `Leave`
  (`Release`, `StepAside`), `DisposalStarts` (`EndUnsent`, `Recapturing/Resending -> Held`), or `answered`
  (`settleWrite`) pops joined `RecordQueue` entries and clears `ActiveClaim` in the same `Tx` cut.
- **`Cancelling -> Answered` (`cells.ts:330`):** An in-flight `Cancelling` write resolving with `unknown Cancelled`
  keeps `Held` + live mark + coalesced forced repair cleanly (distinct from `entry-view.ts:335` `"removed"`
  projection on finished local cancellation).
- **`Forget` & `retargetHeldLane`:** `incarnations.ts:248-275` (`dispose(actor, true)`) explicitly drops domain lanes
  and purges `claimsByRecord`, `recordQueues` and `dormantClaims` owned by `actor`, waking slot-0 waiters; the actor's
  `Held` marks are given up, never deleted (@spec.EntityStore `MarkTable`). `lane-adopt.ts:243-274`
  (`retargetHeldLane`) re-owners `ClaimOwner` across `claimsByRecord`, `marksByRecord`, and `recordQueues` atomically.

### 4.2 Two-Stage Serialization, `WaitRecord` Lane Persistence & Multi-Target Rebase

```
  [lane.queue] ─▶ [WaitRecord head] ─front of all RecordQueues─▶ [Persist Ack] ─▶ [Phase.OnWire / Held]
  draft only       started = None                                 writes Head.claims  on wire
  no RecordQueue   persists in Lane.queue (NO Head, NO claims)
  no saved claim   crash here ─▶ restores NotSent { Restored }!
```

1. **`WaitRecord` Persistence (`record-shape.ts:227-230`, `lane-moves.ts:259`, `lanes.ts:147`):** The non-head branch of
   `Lane` widens from `{ queue: Tuple([]), displaced: NonEmptyArray }` to `{ queue: Array(Json), displaced:
   Array(DisplacedAttempt) }` checked with `queue.length > 0 || displaced.length > 0`. A slot `>= 1` `WaitRecord` head
   keeps `started = None`, guards `lanes.ts:147` `sendPromoted` against early dispatch, and serializes `[head.rest,
   ...queue]` inside `Lane.queue` with NO `Head` and NO `claims` — restoring cleanly as `NotSent { Restored }`. If
   `world.storeDisabled` is set on promotion, it declines `NotSent { ModuleDisabled }` (`vocabulary.ts`).
2. **Numeric `mintSeq` & `[K, L]` Rebase:** `Head`, `RecordQueueEntry`, and `ActiveClaim` record numeric `mintSeq`
   from `world.attempts` (never comparing string `"att-...-10" < "att-...-2"`!). Multi-target writes acquire queues in
   sorted `(entityId, keyText)` order. When waiter `N` reaches slot `0` of ALL targets `[K, L]`, it rebases `basedOn[T]`
   for each target `T` **only** if all intervening base updates (writes + `StoreListen` deltas) came from strictly
   earlier `mintSeq` successes advancing monotonically from `N`'s initial base version across every target; then it
   re-runs `N.predicts`, persists `Ack` with `Head.claims`, and enters `Phase.OnWire`.
3. **`predicts` Fault Isolation:** Per-field throws, schema rejections, or frozen mutations emit `PredictionFault` +
   `Uncomputed` falling back beneath; top-level callback throws emit `PredictionFault` / `Defect` without overlay. In
   both cases the server write itself still enqueues and executes cleanly.

### 4.3 Reload, Already-Heard `Held`, & `O.x.retry()` Race Guard

- **Already-Heard `Held` (`admit-work.ts:232-263`, `Records.spec:731`):** When a persisted `Head` reloads with
  `saved.hold === "Held" && saved.unknown === undefined`, `admitWork` preserves `unknown: None` (never re-owing
  `unknown Restored`) while `EntityStore` still restores `ActiveClaim` (`origin: "Restored"`), `EntityMark.Held`, and
  schedules coalesced forced repair.
- **Canonical Determinism & `Q3`:** Restored `Held` claims carry zero saved prediction values and invoke no `predicts`
  callbacks (`Q3`, `I8`), surfacing confirmed base + `uncertain: true` + `unconfirmed` sorted by
  `byCodeUnits(actorKey, subjectPath, op, laneKeyText, attemptId)`.
- **`O.x.retry()` Race Guard:** A settling `ForcedRepair` clears `ForcedRepairState` and updates confirmed base only;
  it never pops or unblocks `RecordQueue` if slot-0 is actively `WaitRecord` or `!Phase.$is("Held")(head.phase)`
  (`Acknowledging | Unsent | Withdrawing | Recapturing | Resending | Phase.OnWire | Cancelling`).

---

## 5. Full `StoreListen` Seam (@spec.Streams), Query & Conservative Repair

```
  Streams (StreamTarget.StoreListen { listenerId, scopeKey }, delivers: "every", bookmark: none)
     │
     ├── onBatch ─▶ Result.try(map) ─▶ [throw/undeclared] ─▶ drop batch + Act.InvalidUpdate + Defect
     │                │
     │                ├─ Entity.delta missing version ─▶ drop delta frame (VersionRequiredOnDelta)
     │                ├─ Entity.row ──▶ omitted optional fields become confirmed absent
     │                ├─ version <= Tombstone.version ─▶ drop Stale
     │                └─ unversioned + !schemaEquivalence ─▶ doubted + confirming read
     │
     └── onGap(kind) ─▶ kind in { Unproven, Lost, Reset, End, Release } via .covers({ record, input })
                          ├─ covers checks confirmed base + live predictions + Maybe fields
                          ├─ Unproven | Lost | Reset: mark covered fields unconfirmed & suspend Quiet hide
                          └─ subscribed answers -> RepairHeap (repairSlots=4); unsubscribed -> stale
```

- **Catalog & Target Alignment:** Report whole-batch mapper failures via `Defect` (`ListenerThrew`) +
  (`ListenerThrew`) + `Act.InvalidUpdate` and drop only offending versionless `Entity.delta` frames via runtime
  `CATALOG` `VersionRequiredOnDelta` + `Act.InvalidUpdate` (widening `Act.InvalidUpdate` & `CleanupOf` to accept
  `StoreListen` without `ActorId`). `listen(stream)` requires `delivers: "every"` (`ListenRequiresEvery` in `CHECKS`);
  undeclared entities fail `UndeclaredEntity` (`CHECKS`).
- **`UnechoedWrite` Equivalence & Lifetime:** Dispatched unversioned writes (`Phase.OnWire`) create `UnechoedWrite {
  expected, writeSeq: tx.mintPosition(), unsettledCount }` using `world.counter` — the exact same monotonic clock as
  `askedAtSeq` (`entries.ts`). `settleWrite` decrements `unsettledCount` and clears `UnechoedWrite` on BOTH `Success`
  (when `unsettledCount === 0 && !doubted`) and non-success endings (`DefiniteFailure`, `NotSent`, `Superseded`,
  `Cancel`, `Leave`), and `collectDue` deletes `world.unechoed` on GC eviction. Incoming unversioned frames compare via
  **`Schema.toEquivalence`** (never JS `!==`). Doubt clears strictly on matching echo or `applyReadResponse` landing
  with `askedAtSeq > writeSeq`.
- **Precise Repair Rules & Early Paged Settle:**
  - `unorderedList`: trigger repair iff `membership(before) !== membership(after)` OR (`Maybe` involved AND existence
    or any referenced condition path changed).
  - `alsoChanges(Entity.fields(...))`: marks fields unconfirmed, schedules confirming read, and repairs active lists
    inspecting those fields in `.where` or `.orderBy`.
  - `orderBy`: allows `byCodeUnits` strictly on `primaryKey` tie-breaker tails (forbidding arbitrary non-PK strings).
  - `forcedRepairs` schedule at dedicated/highest priority independent of background `repairSlots = 4` starvation.
  - Paged chain rebuild (`1..P` in 1 slot) settles early and truncates old trailing pages `k+1..P` atomically whenever
    page `k < P` returns `nextCursor === null`. Confirming-read verification of vanished unconfirmed targets routes via
    secondary lookup cleanly without breaking `I10`'s zero-answer-repair-cascade rule.

---

## 6. Public Type Integration (`PT1`–`PT8`, `census.test-d.ts`, & Checks/Catalog)

### Core Generic Declarations (`PT1`, `PT2`, `PT3`, `PT6`)

```ts
// NEW: Effect v4 Schema typing, normalized PK, pure EntitySnapshot (hostFromCore clean), zero compareEntityVersion
export type EntitySnapshot = {
  readonly state: string;
  readonly lifecycle: Lifecycle;
  readonly issues: ReadonlyArray<Diagnostic>;
};

export type Entity<
  Id extends string,
  F extends Schema.Struct.Fields,
  PK extends ReadonlyArray<keyof F & string>,
  V extends Exclude<keyof F & string, PK[number]> | undefined,
> = Branded<"entity"> & {
  readonly [Declared]: EntityDeclaration<Id, F, PK, V>;
  readonly id: Id;
  readonly primaryKey: PK;
  readonly version: V;
  readonly Record: Schema.Struct<F>;                             // typeof Entity.Record.Type (Schema.Struct<F>["Type"])
  readonly Key: Schema.Struct<Pick<F, PK[number]>>;              // typeof Entity.Key.Type
  readonly Order: { readonly Type: EntityOrderSpec<F, PK, V> };  // Q4: alias for shared helpers
  readonly order: <const O extends ValidOrderTuple<F, PK, V>>(
    build: (record: OrderRecordProxy<F, V>, ops: OrderOps) => O,
  ) => EntityOrderSpec<F, PK, V>;
  readonly patch: <K extends ExactEntityKey<F, PK> | ReadonlyArray<ExactEntityKey<F, PK>>>(
    key: K,
    fields: ValidPatch<F, V>,
  ) => PatchInstruction<Id, unknown>;
  readonly delete: <K extends ExactEntityKey<F, PK>>(
    key: K,
    options?: { readonly version?: V extends keyof F ? F[V]["Type"] : never },
  ) => DeleteInstruction<Id>;
  readonly where: (predicate: (record: RecordRefs<F>) => WhereExpr<never>) => EntityPredicate<Id>;
  readonly delta: V extends keyof F & string
    ? <K extends ExactEntityKey<F, PK>>(
        key: K,
        fields: Partial<RecordWithoutPK<F, PK>> & { readonly [P in V]: F[P]["Type"] },
      ) => ListenInstruction<Id>
    : never;
  readonly row: (record: Schema.Struct<F>["Type"]) => ListenInstruction<Id>;
  readonly pick: <const Ks extends ReadonlyArray<keyof F & string>>(...fields: Ks) => EntityPick<Id, F, Ks>;
  readonly get: <const S extends ReadonlyArray<keyof F & string> = ReadonlyArray<keyof F & string>>(
    snapshot: EntitySnapshot,
    key: ExactEntityKey<F, PK>,
    pick?: S,
  ) => EntityView<F, PK, S> | EntityDeleted | undefined;
};

export type EntityPick<
  Id extends string,
  F extends Schema.Struct.Fields,
  Ks extends ReadonlyArray<keyof F & string>,
> = Branded<"entityPick"> & { readonly entity: Id; readonly Record: Schema.Struct<Pick<F, Ks[number]>> };

export type EntityView<F extends Schema.Struct.Fields, PK extends ReadonlyArray<keyof F & string>,
  S extends ReadonlyArray<keyof F & string>> = Pick<Schema.Struct<F>["Type"], S[number]> & {
    readonly key: Pick<Schema.Struct<F>["Type"], PK[number]>;
    readonly uncertain: boolean;
    readonly missing: ReadonlySet<S[number]>;
    readonly predicted: ReadonlySet<S[number]>;
    readonly unconfirmed: ReadonlySet<S[number]>;
    readonly uncomputed: ReadonlySet<S[number]>;
    readonly contested: ReadonlySet<S[number]>;
  };
export type EntityDeleted = { readonly _tag: "Deleted"; readonly uncertain: boolean };
export type AnswerView<R> =
  | { readonly state: "Pending"; readonly stale: false; readonly error?: unknown }
  | {
      readonly state: "Landed";
      readonly stale: boolean;
      readonly items: ReadonlyArray<R>;
      readonly hasMore: boolean;
      readonly error?: unknown;
    }
  | {
      readonly state: "Gone";
      readonly stale: boolean;
      readonly error: string;
      readonly items?: ReadonlyArray<R>;
    }
  | { readonly state: "Denied"; readonly stale: boolean; readonly error: string };
```

- **`hostFromCore` Boundary (`vite.config.ts:375-382`):** `src/entity.ts` and `src/domain.ts` sit outside `src/host/`,
  so `Entity.get` and `Domain.entry.get(snapshot, input)` MUST NOT import `src/host/snapshot-types.ts`. They type
  `snapshot: EntitySnapshot` via pure root/core types (which `Snapshot<D, "inside" | "outside">` satisfies structurally)
  and invoke the host reader registered via a shared core symbol in `src/core/entity-snapshot.ts` (matching
  `src/tokens.ts` for `O.x.get`).
- Also exposed cleanly: read builders `.ignoring(...)` & `.unaffectedBy(...)`, `Domain.outcomes(...)`, and Story
  `cp.entity`.

### Why `census.test-d.ts` Passes (`ErasedIn = never`) & `vite.config.ts` Overrides

- `tests/types/census.test-d.ts:18-53`: `HasErasedMember` guards symbols via `Extract<keyof M, symbol> extends never`,
  while `IsErasedElement` flags `unknown`, `object`, `Values`, `unknown[]`, or `Container` (`<= 3` depth). Every new
  export (`entity`, `domain`, `read`, `write`, `listen`, AST combinators, `Entity.order`, `Entity.get`,
  `Domain.entry.get`, `cp.entity`, `domainPropertyOptions` returning concrete `PropertyOptions`) preserves concrete
  generic or branded types with zero erased members (`ErasedIn = never`).
- Static `CHECKS` host `UndeclaredEntity`, `ListenRequiresEvery`, `GuardedUnbound`, `GuardedWithoutVersion`,
  `GuardedWithoutTarget`, `InvalidVersionField`, and `DeleteVersionMissing`; runtime `CATALOG` hosts
  `VersionRequiredOnDelta`, `GuardContradicted`, `EntityDiscarded`, `StorageFailure`, `SchemaValidation`, and `Defect`
  (`ListenerThrew`).
- `vite.config.ts`: add targeted `lint-bomb/no-optional-domain-properties` overrides solely for new public option-bag
  builder files (`src/entity.ts`, `src/entity-types.ts`, `src/domain.ts`, `src/domain-types.ts`, `src/contract.ts`).

### Two-Sided Type Pins (`PT7`, written in `tests/types/entity-domain.test-d.ts`)

```ts
// 1. PT3 unannotated helper snippet + positive/negative Order pins (Q4)
const cardTitle = (card: typeof Card.Record.Type) => card.title;
expectTypeOf(cardTitle).parameter(0).toEqualTypeOf<{
  readonly id: string; readonly boardId: string; readonly columnId: string;
  readonly title: string; readonly position: number; readonly revision: number;
}>();
expectTypeOf(cardOrder).toEqualTypeOf<typeof Card.Order.Type>();
// @ts-expect-error IncompleteOrderTail: primaryKey `id` omitted at tail
Card.order((c, { asc }) => [asc(c.position)]);
// @ts-expect-error VersionInOrder: version field forbidden inside orderBy
Card.order((c, { asc }) => [asc(c.revision), asc(c.id)]);

// 2. Patch / Delete / Delta positive + negative pins
const validPatch = Card.patch({ id: "c1" }, { title: "Updated" });
expectTypeOf(validPatch).toEqualTypeOf<PatchInstruction<"Kanban/Card">>();
// @ts-expect-error VersionInPatch: cannot patch declared version field
Card.patch({ id: "c1" }, { revision: 2 });
// @ts-expect-error ExcessKey: literal contains field not in primaryKey
Card.patch({ id: "c1", extra: 1 }, { title: "Bad" });
const validDelta = Card.delta({ id: "c1" }, { title: "Push", revision: 3 });
expectTypeOf(validDelta).toEqualTypeOf<ListenInstruction<"Kanban/Card">>();
// @ts-expect-error missing required `revision` on delta (runtime equivalent: VersionRequiredOnDelta in CATALOG)
Card.delta({ id: "c1" }, { title: "Push" });

// 3. Covered read input & Domain ops positive + negative pins
const validRead = read(boardCardsRes)
  .list(Card, ({ output }) => output.cards)
  .where(({ record, input }) => and(eq(record.boardId, input.boardId), eq(record.columnId, input.columnId)))
  .orderBy(cardOrder)
  .pagedBy("cursor", ({ output }) => output.nextCursor);
expectTypeOf(validRead).toEqualTypeOf<
  DomainReadEntry<"Kanban/boardCards", Card, typeof boardCardsRes, "orderedList", "cursor">
>();
domain("BadKanban", {
  // @ts-expect-error UncoveredReadInput: `columnId` missing from where/orderBy/pagedBy/ignoring/serverMatches
  bad: read(boardCardsRes)
    .list(Card, ({ output }) => output.cards)
    .where(({ record, input }) => eq(record.boardId, input.boardId))
    .orderBy(cardOrder)
    .pagedBy("cursor", ({ output }) => output.nextCursor),
});

machine(DragCardDef, ({ S, O }) => ({
  default: S.IDLE,
  on: {
    Move: { actions: [O.Kanban.moveCard.commit(({ event }) => event)] },
    Retry: { actions: [O.Kanban.moveCard.retry(({ event }) => ({ id: event.id }))] },
  },
}));
machine(DragCardDef, ({ S, O }) => ({
  default: S.IDLE,
  on: {
    // @ts-expect-error CallSiteOptimisticOnDomain: domain writes forbid .optimistic
    Move: { actions: [O.Kanban.moveCard.commit(({ event }) => event, { optimistic: [] })] },
  },
}));
```

---

## 7. Honest Algorithm Design & Complexity Grounded in Real V3 Core

### 7.1 Index & Memoization Mechanics Grounded in Codebase

1. **Nested Equality-Bucket Answer Index (`answersByEntity`):** Parses top-level `and(...)` conjuncts into nested
   `Map<FieldName, Map<CanonicalKey, ReadonlySet<AnswerId>>>` (no delimited `BucketKey` template strings, obeying
   `flow-state/no-id-text`). When a partial `Entity.delta` omits an indexed field whose before/after value is unknown,
   `eqBuckets[field]` plus `broadAnswers` alone can miss a bucketed `eq(field, v)` answer that evaluates to `Maybe`, so
   matching falls back to scanning `allAnswers(entityId)` not ruled out by known fields (`O(A_entity * E_ast)` worst
   case).
2. **Derived Claim & Mark Lists (`claimsByRecord`, `marksByRecord`):** Keyed by `EntityKey` (`O(C_k)`, `O(M_k)`).
3. **`tx.ts` Single-Step Copy, `SnapshotDeps` (`O(affected + expired)`), & `publication.ts` Reactivity:** `tx.ts`
   `draft(field)` copies `new Map(map)` only on first write per step, and `tx.setEntityStore` collects touched
   `{ entities, answers }` without setting `touchedAll = true`! `host/snapshot.ts#entityReaderAt(world, machines, now,
   tracker)` records each computed actor's read `(EntityKey, AnswerId, earliestStaleAt)` pairs and swaps that actor's
   `SnapshotDeps` entry only after `snapshotIn` returns. `host/publication.ts` evaluates `pending.touched` union
   tracked dependents union `placingActors` union `earliestStaleAt <= now` at cut `now`, preventing `PublicationDrift`
   on stale boundary expiry (@spec.Host.R25) while keeping untouched components referentially identical (`reuse`).

### 7.2 Honest Time & Space Complexity

Notation: `R` = cached entities (`1,024`), `F` = fields (`~6..15`), `F_patch` = patched fields per claim, `A_match` =
matched candidate answers, `A_entity` = all active answers for one `entityId`, `E_ast` = AST nodes per filter, `C_k` =
live claims on key `k`, `M_k` = marks on key `k`, `K_list` = rows in one list response (`1,024`), `P` = `pagedBy` pages,
`Q` = pending repairs in `RepairHeap`, `S_sched` = repairs enqueued in one turn, `S_q` = `repairSlots` (`4`), `B` =
frames in a `StoreListen` batch, `J` = targets in a multi-record write, `H_tot` = persisted lane heads, `C_tot` =
restored/dormant claims across `H_tot`.

- **`Entity.get`:** `O(1)` memo hit; miss `O(F + C_k * F_patch)` time/space over `(entityRev, claimsRev, pickKey)`.
- **`1,024`-card `.list` load (1 `Tx` batch):** `O(K_list * F + R)` time (`1` shallow `Map` copy, `O(K_list)`
  single-pass order check; dev/Story `makeFreezer` runs once per new confirmed field object).
- **1-card `MoveCard` delta:** `O(F + C_k + A_match * E_ast + R)` time (`O(A_entity * E_ast)` worst case when
  `serverMatches` or a partial `Entity.delta` omits indexed fields whose before/after value is unknown).
- **Multi-record write enqueue (`J` keys):** `O(J log J + sum(C_k))` time, `O(J)` space.
- **Repair queue (`Q` pending):** `O(S_sched log Q)` push + `O(S_q log Q)` pump (`RepairHeap`). Paged chain `1..P`
  executes in `1` slot, `O(sum(pageSizes))` swap (or early settles at page `k < P`).
- **`StoreListen` batch (`B` frames):** `O(B * (F + C_k + A_match * E_ast) + R)` time (`O(B * (F + A_entity * E_ast) +
  R)` worst case on omitted indexed partial-delta fields), `O(B * F)` space.
- **`Quiet` mark scan:** `O(M_k)` localized per key `k`; unforgotten `Quiet` marks never auto-evict, so bounded per
  record `k`, never global across `world`.
- **Cold boot / `admit`:** `O(R * F + C_tot log C_tot)` deterministic claim sort (`C_tot` restored/dormant claims across
  `H_tot` lane heads), zero user callbacks (`I8`).

---

## 8. Implementation Map, Step-12 Parity & Confirmed Decisions (`Q1`–`Q6`)

- **`core/record-key.ts` & `entry-store.ts`:** Extract `CacheKey` (`Entry | Entity`) keeping `RecordKey.owner` intact.
- **`core/record-shape.ts` & `record-format.test.ts`:** `FORMAT = 10` (from live `FORMAT = 9`), `envelopeOf` `[6..10]`,
  cache `[9, 10]` (discarding old `FORMAT = 9` domain `entry/*` array blobs cleanly on `Boot` and `Adopt`),
  `SavedEntity` (`{ value | absent: true }`, optional `Tombstone.version`) without `at`, `SavedAnswer`, `SavedClaim`
  `kind` in `Head.claims` (no `DisplacedAttempt.claims`), `WaitRecord` non-head `Lane`, `bodiesDigest()`.
- **`core/admit.ts`, `admit-work.ts`, `incarnations.ts`, `lanes.ts`, `entity-*.ts`:** `EntityRefRows`, `Dormant`
  `world.dormantCache` + `Adopt` collision check, `T172` displaced settles passing `cells.ts` `delivered` outcome,
  `Bug 5C` key-only `carrierOf` + `queues.releaseHeld` on any queue index, `Confirming` orthogonal state, and
  `TabChannel` `BatchLanded`/`ReadObserved`/`AnswerInvalidated`/`WorkAdvisory`.
- **`core/cells.ts`, `lanes.ts`, `lane-moves.ts`, `lane-adopt.ts`, `incarnations.ts`, `disposal.ts`, `vocabulary.ts`:**
  `WaitRecord` `started = None` + `sendPromoted` guard, atomic queue pops on supersede/cancel/leave/dispose,
  `Forget(actor)` cleanup, `retargetHeldLane` re-owner, `disposal.ts#started()` vs `end()` (`Life.Disposing` repair
  skip while `OnWire` writes settle), `"ModuleDisabled"`.
- **`core/evidence-of.ts`, `evidence.ts`, `checks.ts`, `catalog.ts`:** Widen `StoreListen` target, register unified
  `CHECKS` (`UndeclaredEntity`, `ListenRequiresEvery`, ...) and `CATALOG` (`VersionRequiredOnDelta`, ...).
- **`src/contract.ts`, `definition.ts`, `entity.ts`, `domain.ts`, `core/entity-*.ts`, `src/host/`, `vite.config.ts`:**
  Implement EntityStore core/host modules (`EntitySnapshot` + core symbol hook obeying `hostFromCore`,
  `publication.ts#reuse` entity revision reactivity), `Transaction` extensions, `operations: ({ E }) => ...` Domain
  support, and step-12 fixtures:
  - `transfers`: `Statement` (`<- customer`), `transfers` domain (`list`/`one`/`byKey`/`pagedBy`/`more`), `guarded`
    transfer, `.gone` tombstone, `POST_DELETE_FAILED` reversal restoration.
  - `kanban`: `S2` (`1,024` single-column cards under `L5`), `S3` (`8` boards with distinct domains), `moveCard`
    (`latest`, `key: ["board", "card"]`, `guarded`), `cards` domain (`pagedBy`/`more`), `.gone` tombstones — excluding
    step-15 `CardDetail` / `S7` context cycle.
  - `chat`: `history` resource (`messages` domain with `pagedBy`/`more`, `.byKey`), `send` (`serialize`, `idempotency:
    ["clientId"]`), `deleteMessage`, `.gone` tombstones, `guarded` edit.

| Q    | Confirmed Decision                                  | Impact                                             |
| ---- | --------------------------------------------------- | -------------------------------------------------- |
| `Q1` | **B**: Drop `entity.gcTime` & `at` (`2026-11-27`)   | One `entityGcTime`; no `at` on `SavedEntity`       |
| `Q2` | **B**: No `DisplacedAttempt.claims`; `FORMAT = 10`  | Superseded `9` -> `10` for `SavedAnswer` (`Rev 3`) |
| `Q3` | **A**: Restored `Held` shows base + `uncertain`     | Zero callbacks on boot/`retry` (`Records I14`)     |
| `Q4` | **A**: `Entity.order` + `Entity.Order.Type`         | Zero-annotation shared `.orderBy` helpers          |
| `Q5` | **A**: `operations` takes `Bound` & `Domain`        | `Domain.outcomes` binds `E.*`; bare read ok        |
| `Q6` | **A**: `repairSlots = 4`, `forcedRepairMaxAsks = 3` | Bench defaults on step-12 fixtures                 |
