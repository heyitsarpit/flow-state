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
`.alsoChanges`, `.staleOnChange()`, `.denied`, plural `.gone`, `O.Domain.invalidateAll`, `AnswerView`
(`Pending | Landed | Gone | Denied`, breaking union change from pre-Rev3 flat `pages`), `EntityView.contested`,
`Hydration.spec` `R13` `MergeTable`, `Dormant` `Adopt` entity/answer retention, T172 `StillUnknown` + `Bug 5C`
carrier/queue fixes, `SnapshotDeps` `O(affected + expired)` reactivity, expanded `RuntimeCut.domains`, and Multi-Tab
`TabChannel` coherence.

---

## 1. Walkthrough & Complete Before/After Code (`kanban` Step 12)

Consider step-12 `kanban`: `1,024` single-column cards (`S2`), `8` boards with distinct domains (`S3`), `MoveCard`
updates, pushed collaborator frames on `boardEvents`, and versioned deletes with tombstones.

### Before (Manual Read Optimistic Updates — Pre-EntityDomains)

```ts
// existing: Context, Effect, Layer, Schema, resource, transaction, definition, machine, Flow
// user-defined: CardRow, KanbanApi, KanbanApiLive, BoardCardList, MoveCard, DragCardDef
import { Context, Effect, Layer, Schema } from "effect";
import { definition, Flow, machine, resource, transaction } from "flow-state";

const CardRow = Schema.Struct({
  id: Schema.String,
  boardId: Schema.String,
  columnId: Schema.String,
  title: Schema.String,
  position: Schema.Number,
});

export class KanbanApi extends Context.Service<
  KanbanApi,
  {
    readonly listCards: (input: { readonly boardId: string; readonly columnId: string }) =>
      Effect.Effect<ReadonlyArray<typeof CardRow.Type>>;
    readonly moveCard: (
      input: { readonly id: string; readonly boardId: string; readonly columnId: string; readonly position: number },
      opts: { readonly idempotencyKey: string },
    ) => Effect.Effect<void>;
  }
>()("KanbanApi") {}

export const KanbanApiLive = Layer.succeed(
  KanbanApi,
  KanbanApi.of({
    listCards: () => Effect.succeed([] as ReadonlyArray<typeof CardRow.Type>),
    moveCard: () => Effect.void,
  }),
);

const BoardCardList = resource({
  id: "Kanban/boardCards",
  input: { boardId: Schema.String, columnId: Schema.String },
  output: Schema.Array(CardRow),
  key: ["boardId", "columnId"],
  services: [KanbanApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => Effect.flatMap(KanbanApi, (api) => api.listCards(input)),
});

const MoveCard = transaction({
  id: "Kanban/moveCard",
  input: { id: Schema.String, boardId: Schema.String, columnId: Schema.String, position: Schema.Number },
  key: ["id"],
  concurrency: "serialize",
  services: [KanbanApi],
  commit: (input, { attempt }) =>
    Effect.flatMap(KanbanApi, (api) => api.moveCard(input, { idempotencyKey: attempt.id })),
});

const DragCardDef = definition({
  id: "Kanban/DragCard",
  states: ["IDLE", "MOVING", "UNSURE"],
  events: { Move: { id: Schema.String, boardId: Schema.String, columnId: Schema.String, position: Schema.Number } },
  internalEvents: {
    CardsLoaded: { cards: Schema.Array(CardRow) },
    Moved: {},
    MoveUnsure: Flow.uncertain({}),
  },
  operations: ({ E }) => ({
    boardCards: BoardCardList.outcomes({ value: E.CardsLoaded.from((cards) => ({ cards })), failure: {} }),
    moveCard: MoveCard.outcomes({ success: E.Moved, failure: {}, unknown: E.MoveUnsure }),
  }),
});

export const DragCardMachine = machine(DragCardDef, ({ S, O }) => ({
  default: S.IDLE,
  on: {
    Move: { target: S.MOVING, actions: [O.boardCards.refetch(() => ({ boardId: "b-1", columnId: "todo" }))] },
  },
  states: { MOVING: {}, UNSURE: {} },
}));

// Problem before EntityStore:
// 1. Call sites manually patch each BoardCardList entry via optimistic helpers — duplicated per screen.
// 2. Two lists holding the same card can disagree on card.title or position after a crash or cross-actor move.
// 3. No persisted entity cache, version comparison, tombstones, or cross-actor queue serialization per card.
```

### After (Declarative Entity, Domain & Machine Surface)

Note the real `contract.ts` / `definition.ts` extensions explicit here:
- `transaction(...)` (`src/contract.ts:328-330`, `contract-types.ts:560, 578`) ALREADY takes optional `output`,
  `guarded`, and passes `basedOn` in `CommitContextOf`; Rev 3 widens `CommitContextOf.basedOn` from `Option<number>` to
  `Option<number | Date | bigint>`.
- `operations: ({ E }) => ({ ... })` (`definition.ts:136, 154`) preserves its callback shape accepting standalone
  `Bound` ops, `Domain.outcomes({ ... })`, and bare read/listen `Domain`s (`domain.ts:304-310`); Rev 3 defaults omitted
  `value`/`success` inside provided read/listen `Domain.outcomes` entries to `Flow.ignore`.

```ts
// existing: resource, transaction, stream, definition, machine, Flow, Schema, Context, Effect, Layer, Option,
//           Predicate, Stream, app, entity, domain, read, write, listen, and, eq, Entity.order, Entity.get,
//           Entity.Record, Entity.Key, Entity.patch, Entity.delta, Entity.row, EntitySnapshot, EntityView,
//           EntityDeleted, Domain.outcomes, Domain.entry.get, read.{byKey, derivedFrom, gone}, write.confirms,
//           Transaction({ output, guarded, basedOn }), O.<Domain>.<entry>.clear (ReadHandle/PlacedReadHandle internal)
// WIDENED / OVERLOADED: Entity.delete (overloaded DeleteInstruction<Id, HasVersion> requiring version option on
//                       .confirms / listen), read.gone (plural array), Domain.outcomes (read/listen entry defaults),
//                       serverMatches(input, fields), ReadList.unordered(), read(c).one(Pick | Entity), AnswerView
//                       (Pending | Landed | Gone | Denied + tag error + lastError?), CommitContextOf.basedOn
// NEW: entity.pick, entity.where, Entity.isDeleted, DerivedAnswerView, O.<Domain>.invalidateAll,
//      read.{carries, denied, staleOnChange}, write.{fields, alsoChanges}, EntityView.contested
// user-defined: User, Card, CardSummary, activeCards, cardOrder, NotFound, Forbidden, Conflict, KanbanApi, KanbanStream,
//               KanbanLayers, cardByIdRes, boardCardsRes, searchCardsRes, columnCountRes, patchTitleTx, moveCardTx,
//               deleteCardTx, boardStream, authCheckRes, AuthDomain, pingTx, columnCountRead, KanbanDomain,
//               DragCardDef, DragCard, kanbanApp
import { Context, Effect, Layer, Option, Predicate, Schema, Stream } from "effect";
import {
  and, app, definition, domain, entity, eq, Flow, listen, machine, read, resource, serverMatches, stream,
  transaction, write, type DerivedAnswerView, type EntitySnapshot,
} from "flow-state";

export const User = entity({                                     // existing
  id: "Kanban/User",
  fields: { id: Schema.String, name: Schema.String, ver: Schema.Number },
  primaryKey: "id",
  version: "ver",
});

export const Card = entity({                                     // existing `entity` (Q1 omits gcTime)
  id: "Kanban/Card",
  fields: {
    id: Schema.String,
    boardId: Schema.String,
    columnId: Schema.String,
    title: Schema.String,
    details: Schema.optional(Schema.String),
    assigneeId: Schema.optional(Schema.String),
    position: Schema.Number,
    revision: Schema.Number,
  },
  primaryKey: "id",
  version: "revision",
});

export const CardSummary = Card.pick("id", "boardId", "columnId", "title", "assigneeId", "position", "revision"); // NEW
export const activeCards = Card.where((c) => eq(c.columnId, "doing")); // NEW: Entity.where
export const cardOrder = Card.order((card, { asc }) => [         // existing (Q4)
  asc(card.position),
  asc(card.id),
]);

class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {}) {}
class Forbidden extends Schema.TaggedError<Forbidden>()("Forbidden", {}) {}
class Conflict extends Schema.TaggedError<Conflict>()("Conflict", {}) {}

class KanbanApi extends Context.Service<KanbanApi, {
  readonly getCard: (input: { readonly id: string }) => Effect.Effect<{
    readonly card: typeof CardSummary.Record.Type; readonly assignee: typeof User.Record.Type | null;
  }, NotFound | Forbidden>;
  readonly listCards: (input: {
    readonly boardId: string; readonly columnId: string; readonly cursor: string | null;
  }) => Effect.Effect<{ readonly cards: ReadonlyArray<typeof Card.Record.Type>; readonly nextCursor: string | null }, Forbidden>;
  readonly searchCards: (input: {
    readonly boardId: string; readonly query: string;
  }) => Effect.Effect<ReadonlyArray<typeof Card.Record.Type>, Forbidden>;
  readonly countCards: (input: {
    readonly boardId: string; readonly columnId: string;
  }) => Effect.Effect<{ readonly count: number }>;
  readonly patchTitle: (
    input: { readonly id: string; readonly title: string },
    opts: { readonly idempotencyKey: string; readonly ifMatch: number | undefined },
  ) => Effect.Effect<{ readonly title: string; readonly boardId: string; readonly revision: number }, Conflict>;
  readonly moveCard: (
    input: { readonly id: string; readonly columnId: string; readonly position: number },
    opts: { readonly idempotencyKey: string; readonly ifMatch: number | undefined },
  ) => Effect.Effect<typeof Card.Record.Type, Conflict>;
  readonly deleteCard: (
    input: { readonly id: string },
    opts: { readonly idempotencyKey: string; readonly ifMatch: number | undefined },
  ) => Effect.Effect<{ readonly deletedAt: number; readonly revision: number }, Forbidden>;
  readonly authCheck: () => Effect.Effect<typeof User.Record.Type, Forbidden>;
  readonly ping: () => Effect.Effect<void>;
}>()("KanbanApi") {}

class KanbanStream extends Context.Service<KanbanStream, {
  readonly subscribeBoard: (input: { readonly boardId: string }) => Stream.Stream<{
    readonly _tag: "Patched" | "Removed";
    readonly card: typeof Card.Record.Type;
  }>;
}>()("KanbanStream") {}

export const KanbanLayers = Layer.merge(
  Layer.succeed(KanbanApi, KanbanApi.of({
    getCard: () => Effect.fail(new NotFound()),
    listCards: () => Effect.succeed({ cards: [], nextCursor: null }),
    searchCards: () => Effect.succeed([]),
    countCards: () => Effect.succeed({ count: 0 }),
    patchTitle: (i) => Effect.succeed({ title: i.title, boardId: "b-1", revision: 2 }),
    moveCard: (i) => Effect.succeed({ id: i.id, boardId: "b-1", columnId: i.columnId, title: "", position: i.position, revision: 2 }),
    deleteCard: () => Effect.succeed({ deletedAt: 1, revision: 3 }),
    authCheck: () => Effect.succeed({ id: "u-1", name: "Ada", ver: 1 }),
    ping: () => Effect.void,
  })),
  Layer.succeed(KanbanStream, KanbanStream.of({
    subscribeBoard: () => Stream.empty,
  })),
);

const cardByIdRes = resource({
  id: "Kanban/cardById",
  input: { id: Schema.String },
  output: Schema.Struct({ card: CardSummary.Record, assignee: Schema.NullOr(User.Record) }),
  key: ["id"],
  services: [KanbanApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => Effect.flatMap(KanbanApi, (api) => api.getCard(input)),
});

const boardCardsRes = resource({
  id: "Kanban/boardCards",
  input: { boardId: Schema.String, columnId: Schema.String, cursor: Schema.NullOr(Schema.String) },
  output: Schema.Struct({ cards: Schema.Array(Card.Record), nextCursor: Schema.NullOr(Schema.String) }),
  key: ["boardId", "columnId", "cursor"],
  services: [KanbanApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => Effect.flatMap(KanbanApi, (api) => api.listCards(input)),
});

const searchCardsRes = resource({
  id: "Kanban/searchCards",
  input: { boardId: Schema.String, query: Schema.String },
  output: Schema.Array(Card.Record),
  key: ["boardId", "query"],
  services: [KanbanApi],
  staleTime: "10 seconds",
  gcTime: "2 minutes",
  lookup: (input) => Effect.flatMap(KanbanApi, (api) => api.searchCards(input)),
});

const columnCountRes = resource({
  id: "Kanban/columnCount",
  input: { boardId: Schema.String, columnId: Schema.String },
  output: Schema.Struct({ count: Schema.Number }),
  key: ["boardId", "columnId"],
  services: [KanbanApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => Effect.flatMap(KanbanApi, (api) => api.countCards(input)),
});

const patchTitleTx = transaction({
  id: "Kanban/patchTitle",
  input: { id: Schema.String, title: Schema.String },
  output: Schema.Struct({ title: Schema.String, boardId: Schema.String, revision: Schema.Number }),
  key: ["id"],
  concurrency: "serialize",
  guarded: true,
  services: [KanbanApi],
  commit: (input, { attempt, basedOn }) =>
    Effect.flatMap(KanbanApi, (api) =>
      api.patchTitle(input, {
        idempotencyKey: attempt.id,
        ifMatch: Option.getOrUndefined(Option.filter(basedOn, Predicate.isNumber)),
      }),
    ),
});

const moveCardTx = transaction({
  id: "Kanban/moveCard",
  input: { id: Schema.String, columnId: Schema.String, position: Schema.Number },
  output: Card.Record,
  key: ["id"],
  concurrency: "serialize",
  guarded: true,                                                 // existing: supplies basedOn version for server compare
  services: [KanbanApi],
  commit: (input, { attempt, basedOn }) =>
    Effect.flatMap(KanbanApi, (api) =>
      api.moveCard(input, {
        idempotencyKey: attempt.id,
        ifMatch: Option.getOrUndefined(Option.filter(basedOn, Predicate.isNumber)),
      }),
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
    Effect.flatMap(KanbanApi, (api) =>
      api.deleteCard(input, {
        idempotencyKey: attempt.id,
        ifMatch: Option.getOrUndefined(Option.filter(basedOn, Predicate.isNumber)),
      }),
    ),
});

const boardStream = stream({
  id: "Kanban/boardStream",
  input: { boardId: Schema.String },
  output: Schema.Struct({ _tag: Schema.Literals(["Patched", "Removed"]), card: Card.Record }),
  key: ["boardId"],
  services: [KanbanStream],
  delivers: "every",                                             // existing (@spec.Streams): "every" | "latest"
  subscribe: (input) => Stream.unwrap(Effect.map(KanbanStream, (s) => s.subscribeBoard(input))),
});

const authCheckRes = resource({
  id: "Kanban/authCheck",
  output: User.Record,
  services: [KanbanApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: () => Effect.flatMap(KanbanApi, (api) => api.authCheck()),
});

export const AuthDomain = domain("Auth", {                       // existing: bare read/listen Domain
  me: read(authCheckRes).one(User).byKey(() => ({ id: "u-1" })).denied(["Forbidden"]),
});

const pingTx = transaction({
  id: "Kanban/ping",
  services: [KanbanApi],
  commit: () => Effect.flatMap(KanbanApi, (api) => api.ping()),
});

const columnCountRead = read(columnCountRes)
  .derivedFrom(Card, ["boardId", "columnId"])                    // existing: .derivedFrom(Entity, fields?)
  .where(({ record, input }) =>
    and(eq(record.boardId, input.boardId), eq(record.columnId, input.columnId)),
  );

export const KanbanDomain = domain("Kanban", {                   // existing: domain(id, entries)
  cardById: read(cardByIdRes)
    .one(CardSummary, ({ output }) => output.card)               // WIDENED: accepts EntityPick & output extractor
    .byKey(({ input }) => ({ id: input.id }))                    // existing: .byKey
    .carries("assignee", User, ({ output }) => (output.assignee ? [output.assignee] : [])) // NEW: .carries
    .gone(["NotFound"])                                          // WIDENED: plural tag list
    .denied(["Forbidden"]),                                      // NEW: .denied tag list
  boardCards: read(boardCardsRes)
    .list(Card, ({ output }) => output.cards)
    .where(({ record, input }) =>
      and(eq(record.boardId, input.boardId), eq(record.columnId, input.columnId)),
    )
    .orderBy(cardOrder)
    .pagedBy("cursor", ({ output }) => output.nextCursor)
    .denied(["Forbidden"]),
  searchCards: read(searchCardsRes)
    .list(Card, ({ output }) => output)
    .where(({ record, input }) =>
      and(eq(record.boardId, input.boardId), serverMatches(input.query, [record.title])), // WIDENED: 2-arg
    )
    .staleOnChange()                                             // NEW: mark stale, skip background repair
    .denied(["Forbidden"]),
  columnCount: columnCountRead,
  patchTitle: write(patchTitleTx)
    .fields(Card, ["title"])                                     // NEW: write.fields partial Confirming target
    .predicts(({ input }) => Card.patch({ id: input.id }, { title: input.title }))
    .confirms(({ input, output }) => Card.delta({ id: input.id }, { revision: output.revision })) // partial PATCH omits title -> Confirming confirms title
    .alsoChanges(({ output }) => [activeCards, columnCountRead.where({ boardId: output.boardId })]), // NEW
  moveCard: write(moveCardTx)
    .one(Card)
    .predicts(({ input }) =>
      Card.patch({ id: input.id }, { columnId: input.columnId, position: input.position }),
    )
    .alsoChanges(({ output }) => [columnCountRead.where({ boardId: output.boardId })]),
  deleteCard: write(deleteCardTx)
    .predicts(({ input }) => Card.delete({ id: input.id }))
    .confirms(({ input, output }) =>                             // existing .confirms; DeleteInstruction requires version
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
    ResetAll: {},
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
  operations: ({ E }) => ({                                      // existing: Mixes Bound ops + Domain bindings cleanly
    Kanban: KanbanDomain.outcomes({                              // WIDENED: read/listen omit value/success -> ignore
      cardById: {
        value: E.CardLoaded.from((c) => ({ title: c.title })),
        failure: { NotFound: E.CardMissing, Forbidden: Flow.ignore },
      },
      boardCards: { failure: { Forbidden: Flow.ignore } },
      searchCards: { failure: { Forbidden: Flow.ignore } },
      patchTitle: { success: Flow.ignore, failure: { Conflict: E.MoveConflict }, unknown: Flow.ignore },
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
    Auth: AuthDomain,                                            // existing (domain.ts:304-310): bare read/listen ok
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
    ResetAll: { actions: [O.Kanban.invalidateAll] },             // NEW: domain-wide invalidateAll
    MoveUnsure: { target: S.UNSURE },
  },
  states: {
    UNSURE: { on: { Retry: { actions: [O.Kanban.moveCard.retry(({ event }) => ({ id: event.id }))] } } },
  },
}));

export const kanbanApp = app({ id: "kanban-app", machines: { drag: DragCard } });

// Passive snapshot reads (outside render / Story / view)
const readCardView = (snap: EntitySnapshot) => {
  const card = Card.get(snap, { id: "c-1" }, ["title", "columnId", "position"]);
  return card === undefined || Card.isDeleted(card) ? card : card.title; // NEW: Entity.isDeleted guard
};
const readBoardList = (snap: EntitySnapshot) => {
  const board = KanbanDomain.boardCards.get(snap, { boardId: "b-1", columnId: "todo" });
  return board?.state === "Landed" ? board.items : [];                    // WIDENED: AnswerView discriminated union
};
const readColumnCount = (snap: EntitySnapshot): DerivedAnswerView<{ readonly count: number }> | undefined =>
  KanbanDomain.columnCount.get(snap, { boardId: "b-1", columnId: "todo" }); // NEW: DerivedAnswerView over .derivedFrom
```

### Added vs Dropped

- **Authoring builders**
  - *Added:* `entity.pick`, `entity.where`, `Entity.isDeleted`, overloaded `Entity.delete` (`DeleteInstruction<Id,
    HasVersion>` requiring `version` on `.confirms` / `listen`), `.carries`, `.denied`, `.staleOnChange()`, `write.fields`,
    `.alsoChanges`, `O.<Domain>.invalidateAll` over existing `entity`, `Entity.order`, `Entity.get`, `domain`,
    `Domain.outcomes`, `Domain.entry.get`, `read.{one, list, byKey, derivedFrom, gone}` (Rev 3 widens `.gone` to
    plural tag array and `.one` to `Pick` + extractor), `write.{one, list, predicts, confirms}`, `listen.{as, covers}`,
    `O.<Domain>.<entry>.clear` (`PlacedReadHandle.clear`/`ReadHandle.clear` internal handle types), `serverMatches(input,
    fields)` (2-arg), `Transaction` (`output`/`guarded` options, `CommitContextOf.basedOn` widened to
    `EntityVersion`), and Rev 3 `Domain.outcomes` read/listen entry defaults (`value`/`success` -> `Flow.ignore`).
  - *Dropped / Forbidden:* `entity({ gcTime? })` (Q1); `AlsoChanged` duplicate mark; call-site `.optimistic`,
    `O.x.setData`, client `Domain.read.{add, remove}`, and `concurrency: "cancel"` on predicting domain writes.
- **Snapshot & Testing**
  - *Added / Widened:* `DerivedAnswerView<V, G, D>`, `AnswerView<R, G, D>` widened to `Pending | Landed | Gone | Denied`
    (with `items`/`hasMore` on `Landed`, persisted tag literal `error: G | D` on `Gone | Denied`, and transient
    `lastError?: unknown` across all 4 states, with no stale `items?` on `Gone`), `Entity.isDeleted`,
    `EntityView.contested` / `EntityView.missing` (excluding confirmed `Absent` & `predicted`), `EntitySnapshot`
    `publishedCut` reactivity, `cp.entity`, `domainPropertyOptions`.
  - *Dropped / Forbidden:* `compareEntityVersion` on public `Entity` face and `provides` (kept internal inside
    `src/core/entity-version.ts` for @task.V3.T115); `EntityStoreTypes`; importing `src/host/snapshot-types.ts` from
    `src/entity.ts` / `src/domain.ts` (`hostFromCore`); duplicating entity fields across normalized `Answer` caches.
- **Persistence, Catalog, & Evidence**
  - *Added / Widened:* `CacheKey.Answer`, `SavedEntityField { absent: true }`, `SavedAnswer`, `Mark.Answer`,
    `WaitRecord` non-head `Lane` encoding, `EntityRefRows`; in `CHECKS`: `GoneDeniedOverlap`,
    `ReservedDomainOperationName`, `ServerMatchesReadsNothing`, `ListenUnversionedWarn` (on top of existing
    `WrongKind`, `UndeclaredEntity`, `ListenRequiresEvery`, etc.); in `CATALOG`: `ModuleDisabled` (also in `Decline`)
    and `OwnershipLost` (on top of existing `EntityDiscarded`, `FieldDropped`, `StorageFailure`, `SchemaValidation`,
    `Defect`); in `Evidence` / `Act`: `ReadReplaced` widened to entity/repair staleness alongside existing
    `InvalidUpdate`, `Stale`, `ContestedField`, `HiddenOrder`, `VersionRequiredOnDelta`, `PredictionFault`,
    `RecordHeld`, `RepairOverdue`, and `GuardContradicted` (`Needs` widening `Act.InvalidUpdate` &
    `Evidence.InvalidUpdate` `actor: Option<Who>` in `core/evidence-of.ts:122-126` & `core/evidence.ts:194-198` — plus
    `InvalidKey` if needed — to accept headless `StoreListen` without `ActorId`, since `CleanupOf` stays scoped to
    `CleanupFailed`).
  - *Dropped / Forbidden:* `DisplacedAttempt.claims` (Q2); persisted `at` on `Held`/`Tombstone` (Q1); optional
    `Tombstone.version` on disk (`SavedEntity.Tombstone` requires `version: Json`; versionless stay RAM-only); old
    `FORMAT = 9` array-blob domain caches inside `entry/*` (discarded at Boot and Adopt); breaking `SavedClaim.kind`
    rename; `*Shape` TypeScript identifiers (`pickKey` only); delimited template `BucketKey` strings; invented
    `StorageRefused` codes.

---

## 2. State Inventory & Single-Owner Rules

Every mutable EntityStore field lives inside `world.entityStore: EntityStoreState` (`core/world.ts:605`, modified via
`tx.setEntityStore` without setting `touchedAll = true`, while `world.counter` lives on `World`; prose shorthand
`world.<field>` refers to `world.entityStore.<field>`), each with one owning module inside `src/core/` matching
@spec.EntityStore (`StateInventory`). The order of writes within one step is @spec.EntityStore `EntityStepOrder`; the
rows per state are `RecordQueueTable`, `ForcedRepairTable`, `MarkTable`, `RepairChainTable`, and `ListenTable`:

- **`world.entities`** (`Map<EntityKey, EntityState>`, owner: `core/entity-store.ts`, persisted as `SavedEntity`):
  mutated only by boot/adopt admission, `EntityJudge` (`confirmField`, `confirmDelete`), `collectDue`, and
  `disposeEntityStore` (`disposal.ts#end()`).
- **`world.claimsByRecord`, `world.claimsRev`** (`Map<EntityKey, ActiveClaim[]>`, `Map<EntityKey, number>`, owner:
  `core/entity-store.ts`, derived index from `Head.claims` + `world.displaced` + `dormantClaims`): updated atomically
  whenever heads promote, settle, cancel, leave, supersede, retarget, or forget, and cleared in `disposal.ts#end()`.
- **`world.recordQueues`** (`Map<EntityKey, RecordQueueEntry[]>`, owner: `core/entity-queues.ts`, in-memory only):
  mutated by `joinRecordQueue`, `settleWrite`, `releaseHeld`, `abortLane`, `forgetActor`, `retargetHeldLane`, and the
  yield check.
- **`world.marksByRecord`, `world.forcedRepairs`, `world.confirming`** (owners: **`core/entity-marks.ts`**, `Held`
  rebuilt from `Head`): orthogonal `Asking` (`asks: 1`) / `Overdue` `RepairAsk` executor, partial `Entity.fields`
  `ConfirmingTracker` (`asks`, `triedCount`, `sincePos`, `reask`), and `Held` / `Quiet` marks (`MarkTable`).
- **`world.entityAnswers`, `answersByRecord`, `answersByEntity`, `derivedByEntity`, `repairQueue`, `repairInFlight`**
  (owner: **`core/entity-answers.ts`**, persisted as `SavedAnswer`): normalized `Pending | Landed | Gone | Denied`
  answers with `chainGen`, derived `answer.stale` (`FreshnessTable`), `minAsked`, `lastError`, nested `eqBuckets`,
  `RepairHeap`, and `repairInFlight` (`RepairQueue` cleared in `disposal.ts#started()`, `repairInFlight` in `end()`).
- **`world.unechoed`** (`Map<EntityKey, Map<FieldName, UnechoedWrite>>`, owner: `core/entity-listen.ts`): mutated by
  `recordWriteDispatch`, `settleWrite`, `onListenFrame`, `applyReadResponse` (only when `!isPeerObserved`),
  `collectDue`, and `disposal.ts#end()`.
- **`world.dormantCache`, `world.dormantClaims`** (`Map<string, DormantCacheEntry>`, `Map<EntityKey, DormantClaim[]>`,
  owner: `core/entity-store.ts`, pure S2–S5 rules in `core/fate.ts`, `@spec.Records.S4`): mutated by `boot`,
  `incarnations.adopt`, `forgetActor`, and `end()`.
- **`world.remoteHeldKeys`, `ramOnlyEntities`, `ramOnlyAnswers`, `ownerLastTouchSeq`, `ownerEntityTouchSeq`,
  `answerInvalidationEpoch`, `bootClaim`** (inside `world.entityStore`): Multi-Tab `TabChannel` (`BatchLanded`,
  `ReadObserved`, `AnswerInvalidated`, `WorkAdvisory`, `SyncResponse`) and `Promote` safety state (every confirmed
  `Owner` write/delete/listen mutates both `ownerLastTouchSeq[ek]` and `ownerEntityTouchSeq[eid]` via
  `tx.mintPosition()`, covering RAM-only tombstones and frames; `ReadObserved` validates `ownerEntityTouchSeq`
  unconditionally across ALL `.list`/`.derivedFrom` and `.carries`/`.one.where` dependencies; `Boot`/`SecondReadOnly`/
  `ScopeCleared` store `bootClaim` cleanly for `Source.Promote`).
- **`world.entityHydrateDirty`, `world.storeDisabled`, monotonic `tx.mintPosition()` (`world.counter`)**: session disable
  lock, hydrate dirty flag, and shared monotonic sequence clock (`UnechoedWrite.writeSeq` / `askedAtSeq` reuse
  `world.counter`; no duplicate `nextMintSeq`), owned by `core/entity-store.ts` (`world.counter` owned by `core/tx.ts`).

---

## 3. Resolving Hole H12 (@task.V3.T125) — `CacheKey`, `EntityRefRows`, GC & Internal Comparator (`FORMAT = 10`)

### 3.1 `CacheKey` Separation & Normal Form (`Records.spec I8`)

- **Preserving `RecordKey.owner` (`record-key.ts:12-17`):** Extracting **`CacheKey`** (`Entry | Entity | Answer`)
  with `parseCacheKey` leaves `RecordKey.owner` intact while unifying `entry-store.ts`, `entity-store.ts`, and
  `entity-answers.ts` inside `record-structure.ts` (`Structured.cache`) and `admit.ts`. `CacheKey.Entity` encodes
  `entity/<escapedEntityId>|<keyText>` and `CacheKey.Answer` encodes `answer/<domain>|<entry>|<keyText>`.
- **Unified `FORMAT = 10` & Backward-Compatible Upgrade from Live `FORMAT = 9`:** `record-shape.ts:10` and
  `entity-record.ts#ENTITY_FORMAT` (`287`) step from live `FORMAT = 9` to `FORMAT = 10`; `envelopeOf` widens to `[6..10]`,
  cache envelopes (`Entry`, `Entity`, `Answer`) accept `[9, 10]`. Keeping `SavedClaim.kind: "Patch" | "Delete"` and
  required `Tombstone.version` (versionless tombstones stay RAM-only!) preserves every `FORMAT = 9` `work/*` and
  versioned `entity/*` record verbatim under `onExcessProperty: "error"`. Old `FORMAT = 9` array-blob domain read
  caches inside `entry/*` classify `Discard` cleanly both at `Boot` AND at lazy `Adopt` (populating fresh normalized
  `answer/*` records while keeping plain `resource` `entry/*` intact). Unloaded lazy `entity/*` and `answer/*` bytes
  stay untouched inside `world.dormantCache`.
- **Normal Form (`Records.spec I8` & `I4`):** Primary-key fields NEVER repeat inside `Held.fields`. `SavedEntityField`
  unifies `{ value, version? } | { absent: true, version? }`, and `Held.fields: {}` is valid even on optional-only
  records (fixing the false `EmptyHeld` discard). Persisted `Tombstone` carries required `{ version }` on versioned
  entities; unversioned `Tombstone`s stay RAM-only (`asked <= pos` where `pos = landedPos`, held ONLY by
  `oldestRunning <= pos`, never pinned past `entityGcTime` by plain `Landed` answers).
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
- **3. `cache.Entity.Held.fields[f].{value|absent}`** -> `Dropped | Dropped | Dropped | Never`
  - *Post:* PK in `Held.fields` -> `Discard` whole record. Confirmed `{ absent: true }` installs `FieldValue.Absent`;
    declared fields omitted from `Held.fields` (`recordLacks`, e.g. omitted by partial `Pick` or PATCH) stay `Dropped`
    (`unfetched` / `missing` / `Maybe`, NEVER fabricated `FieldValue.Absent`!). `Held.fields: {}` stays valid across
    all-optional records (no false `EmptyHeld` discard). Unheld boot sets `unheldSince := now` (`Q1`).
- **4. `cache.Entity.Held.fields[f].version`** -> `Dropped | Dropped | Starts | Never`
  - *Post:* `lacksName` clears version to `None` (stale); `recordLacks` sets `None` if declared.
- **5. `cache.Entity.Tombstone.version`** -> `Discard | Discard | Discard | Dormant`
  - *Post:* Unversioned entities NEVER persist tombstones (`recordLacks` always `Discard`).
- **6. `cache.Answer.{domain, entry, keyText, value?, tag?, pages}`** -> `Discard | Discard | Never | Dormant`
  - *Post:* Expired `now - at >= gcTime` -> `Discard`; `tag?` restores declared `Gone`/`Denied` error tag cleanly; zero
    circular anchor `pages[0]` holds (`AnswerTable`).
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

- **Held Definition:** A `Present` (or eligible) `EntityState` is held if ANY holds: (1) listed in `answersByRecord`
  (holds `Present` truth ONLY, never pinning unversioned `Tombstone(version: None, pos)` past `entityGcTime`), (2)
  active `.byKey` loader subscription, (3) non-empty `claimsByRecord` or in-queue write, (4) non-empty
  `marksByRecord` (`Held` or `Quiet`, never auto-evicted), or (5) unversioned `Tombstone(version: None, pos)` with
  `oldestRunning(entityId) <= pos` (covering `entries`, `RepairChain` `k >= 2`, `ForcedRepair`, AND `.carries`).
- **Single Clock & Shutdown (`Q1`, `disposal.ts:21-32, 61-97`, `step.ts:164, 320`, `alarm-drift.ts`):**
  - Hold `1 -> 0` sets `unheldSince := now` and schedules `Alarm.CollectEntity { entityKey }` at
    `now + RuntimeDefaults.entityGcTime` (default `5 minutes` = `300_000 ms`, zero persisted `at`, Q1; when
    `entityGcTime <= 0`, defers cleanly to step-end collection). Hold `0 -> 1` cancels the alarm; `alarm-drift.ts` checks
    `CollectEntity` in `owed`/`ownedBy`.
  - When `Life.Disposing` is active (`disposal.ts#started()` `:76`), `settleWrite` / `requestForcedRepair` schedule NO new
    `ForcedRepair` `Lookup`s, `RepairHeap` (`world.repairQueue`) clears, and `Alarm.CollectEntity` clears — while
    `world.entities`, `world.claimsByRecord`, `world.recordQueues`, and `world.marksByRecord` stay intact until
    `disposal.ts#end()` (`:61`) so `OnWire` writes can still settle during `Life.Disposing`. `disposal.ts#end()` clears
    `world.entities`, `claimsByRecord`, `claimsRev`, `recordQueues`, `marksByRecord`, `forcedRepairs`,
    `repairInFlight`, `unechoed`, derived indexes, and dormant stashes.
- **Internal Version Comparator (`compareEntityVersion(incoming, stored)`):**
  - Lives internally in `src/core/entity-version.ts` for @task.V3.T115 SSR hydrate merge (not exported on public
    `Entity` or `provides`). Parameter order is consistently **`(incoming, stored)`**:
    - Both `None` -> `"Incomparable"`; `Some` vs `None` -> `"Greater"`; `None` vs `Some` -> `"Lower"`.
    - Finite `number`, valid `Date` (`getTime()`), or `bigint` -> exact numeric `"Greater" | "Equal" | "Lower"`.
    - `NaN` / non-finite / invalid `Date` -> `"Incomparable"`. `Schema.String` version fields fail statically with
      `InvalidVersionField`.

---

## 4. Resolving Hole H8 (@task.V3.T126) — Claims in `Head.claims`, `WaitRecord`, & Races

### 4.1 Ownership Cleanup & Drop of `DisplacedAttempt.claims` (`Q2`)

Per Q2 (`[decided: user 2026-11-27]`), `Cancel` on `OnWire` moves to `Cancelling` without creating a `displaced`
entry (`core/cells.ts:285` calls `displace(false)` for `CommitCancel` + `OnWire`, `cells.ts:287` calls `releaseFor` on
`Held`, while predicting domain writes forbid `concurrency: "cancel"` via `DomainWriteCancelConcurrency`), and
`admit-work.ts:207-238` restores `displaced` without a `Lane`. Claims persist **exclusively in `Head.claims`** (no
`DisplacedAttempt.claims`).
- **Atomic Pop & Clear:** Any `CommitLatest` supersede (`Move.Replace`), `Cancel` (`EndUnsent`, `Release`), `Leave`
  (`Release`, `StepAside`), `DisposalStarts` (`EndUnsent`, `Recapturing/Resending -> Held`), or `answered`
  (`settleWrite`) pops joined `RecordQueue` entries and clears `ActiveClaim` in the same `Tx` cut.
- **`Cancelling -> Answered` (`cells.ts:358`):** An in-flight `Cancelling` write resolving with `unknown Cancelled`
  keeps `Held` + live mark + coalesced forced repair cleanly (distinct from `entry-view.ts:365-375` `"removed"`
  projection on finished local cancellation).
- **`Forget` & `retargetHeldLane`:** `incarnations.ts` (`dispose(actor, true)`) explicitly drops domain lanes
  and purges `claimsByRecord`, `recordQueues` and `dormantClaims` owned by `actor`, waking slot-0 waiters; the actor's
  `Held` marks are given up, never deleted (@spec.EntityStore `MarkTable`). `lane-adopt.ts`
  (`retargetHeldLane`) re-owners `ClaimOwner` across `claimsByRecord`, `marksByRecord`, and `recordQueues` atomically.

### 4.2 Two-Stage Serialization, `WaitRecord` Lane Persistence & Multi-Target Rebase

```
  [lane.queue] ─▶ [WaitRecord head] ─front of all RecordQueues─▶ [Persist Ack] ─▶ [Phase.OnWire / Held]
  draft only       started = None                                 writes Head.claims  on wire
  no RecordQueue   persists in Lane.queue (NO Head, NO claims)
  no saved claim   crash here ─▶ restores NotSent { Restored }!
```

1. **`WaitRecord` Persistence (`record-shape.ts#Lane`, `lane-moves.ts`, `lanes.ts#sendPromoted`):** The non-head branch
   of `Lane` already accepts `{ queue: Array(Json), displaced: Array(DisplacedAttempt) }` checked with `queue.length
   > 0 || displaced.length > 0`. A slot `>= 1` `WaitRecord` head keeps `started = None`, guards `sendPromoted` against
   early dispatch, and serializes `[head.rest, ...queue]` inside `Lane.queue` with NO `Head` and NO `claims` —
   restoring cleanly as `NotSent { Restored }`. If `world.storeDisabled` is set on promotion, it declines `NotSent {
   ModuleDisabled }` (`vocabulary.ts`).
2. **Numeric `mintSeq` & `[K, L]` Rebase:** `Head`, `RecordQueueEntry`, and `ActiveClaim` record monotonic numeric `pos`
   / `mintSeq` via `tx.mintPosition()` (`world.counter`, never comparing string `"att-...-10" < "att-...-2"`!).
   Multi-target writes acquire queues in sorted `(entityId, keyText)` order (and if `O.x.retry()` re-joins after a
   partial `releaseHeld`, `leave` releases still-held slots first before re-joining `[K, L]` whole with `retrying = true`,
   keeping canonical lock order cycle-free with zero AB-BA deadlock!). When waiter `N` reaches slot `0` of ALL targets
   `[K, L]`, it rebases `basedOn[T]` for each target `T` **only** if all intervening base updates (writes +
   `StoreListen` deltas) came from strictly earlier `mintSeq` successes advancing monotonically from `N`'s initial base
   version across every target; then it re-runs `N.predicts`, persists `Ack` with `Head.claims`, and enters
   `Phase.OnWire`.
3. **`predicts` Fault Isolation:** Per-field throws, schema rejections, or frozen mutations emit `PredictionFault` +
   `Uncomputed` falling back beneath; top-level callback throws emit `PredictionFault` / `Defect` without overlay. In
   both cases the server write itself still enqueues and executes cleanly.

### 4.3 Reload, Already-Heard `Held`, & `O.x.retry()` Race Guard

- **Already-Heard `Held` (`admit-work.ts:241-274`, `Records.spec:399-403, 971-974`):** When a persisted `Head` reloads
  with `saved.hold === "Held" && saved.unknown === undefined`, `admitWork` preserves `unknown: None` (never re-owing
  `unknown Restored`) while `EntityStore` still restores `ActiveClaim` (`origin: "Restored"`), `EntityMark.Held`, and
  schedules coalesced forced repair.
- **Canonical Determinism & `Q3`:** Restored `Held` claims carry zero saved prediction values and invoke no `predicts`
  callbacks (`Q3`, `I8`), surfacing confirmed base + `uncertain: true` + `unconfirmed` sorted by
  `byCodeUnits(actorKey, subjectPath, op, laneKeyText, attemptId)`.
- **`O.x.retry()` Race Guard & Multi-Target AB-BA Deadlock Prevention:** A settling `ForcedRepair` clears
  `ForcedRepairState`, updates confirmed base, and pops matching `Held` entries on `ek` for that `attempt` via
  `queues.releaseHeld(ek, attempt)` at ANY queue index ONLY while `Phase.$is("Held")(head.phase) && !head.retrying`
  (unblocking `Adopt` `restoredHeld` behind eager writes too while skipping any `Resending`/`OnWire` or retried head!).
  Whenever `O.x.retry()` runs on a `Held` head whose targets were partially popped (`!inAllQueues(head)`),
  `entity-queues.ts` atomically calls `queues.leave(head.id)` FIRST (popping remaining slots WITHOUT waking),
  `queues.join(lane, head)` in canonical sorted `(entityId, keyText)` order with `retrying = true`, and ONLY THEN calls
  `queues.wakeFront(freed)` once (resetting `head.retrying = false` upon entering `OnWire` or re-entering `Held`, so a
  subsequent `Unknown` releases normally while zero AB-BA deadlock can occur!). Waiters behind unheld slots remain in
  `WaitRecord`.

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

- **Catalog & Target Alignment:** Report whole-batch mapper failures via `Act.Defect` (`ListenerThrew`) +
  `Act.InvalidUpdate` and drop only offending versionless `Entity.delta` frames via `Act.VersionRequiredOnDelta` +
  `Act.InvalidUpdate` (`Needs` amendment to `core/evidence-of.ts` / `core/evidence.ts`: widen `Act.InvalidUpdate` &
  `Evidence.InvalidUpdate` `actor: Option<Who>` in `core/evidence-of.ts:122-126` & `core/evidence.ts:194-198` — plus
  `InvalidKey` if needed — to accept headless `StoreListen` without `ActorId`, leaving `CleanupOf` untouched on
  `CleanupFailed`). `listen(stream)` requires `delivers: "every"` (`ListenRequiresEvery` in `CHECKS`); undeclared
  entities fail `UndeclaredEntity` (`CHECKS`).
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
  - `write(tx).fields(E, fieldNames)` & `.alsoChanges(...)`: `write(tx).fields` marks affected fields unconfirmed and
    schedules confirming reads, while `.alsoChanges(E | Pick | E.where(...) | readEntry.where(...))` unconditionally
    invalidates/repairs matching placed answers and predicates (including `.staleOnChange()` lists & aggregates) even
    on server-ranked results.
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
export type EntitySnapshot = { readonly state: string }; // matches src/entity-types.ts:226 (hostFromCore clean)

export type PatchInstruction<Id extends string, I = unknown> = Branded<"instruction"> & {
  readonly _tag: "Patch";
  readonly entity: Id;
  readonly "~input"?: (input: I) => void;
};

export type DeleteInstruction<Id extends string, HasVersion extends boolean = boolean> = Branded<"instruction"> & {
  readonly _tag: "Delete";
  readonly entity: Id;
  readonly "~hasVersion"?: HasVersion;
};

export type Entity<
  Id extends string,
  F extends Schema.Struct.Fields,
  PK extends ReadonlyArray<keyof F & string>,
  V extends Exclude<keyof F & string, PK[number]> | undefined,
> = Branded<"entity"> & {
  readonly "~entity"?: () => readonly [Id, F, PK, V];
  readonly id: Id;
  readonly primaryKey: PK;
  // Runtime property (`src/entity.ts:270`; omitted from type `Entity` at `src/entity-types.ts:232-280`, encoded in `"~entity"`; `Declared` lives on `Definition` at `src/definition.ts:196`)
  readonly version?: V;
  readonly Record: Schema.Struct<F>;                             // typeof Entity.Record.Type (Schema.Struct<F>["Type"])
  readonly Key: Schema.Struct<Pick<F, PK[number]>>;              // typeof Entity.Key.Type
  readonly Order: { readonly Type: EntityOrder<Id> };            // Q4: alias for shared helpers
  readonly order: <
    const O extends readonly [
      OrderTermOf<keyof F & string>,
      ...ReadonlyArray<OrderTermOf<keyof F & string>>,
    ],
  >(
    build: (record: RecordRefs<F>, ops: OrderOps) => O,
    ...total: OrderCheck<O, F, PK, V>                            // matches src/entity-types.ts:245-253
  ) => EntityOrder<Id>;
  readonly patch: <K extends ExactEntityKey<F, PK> | ReadonlyArray<ExactEntityKey<F, PK>>, P extends ValidPatch<F, V>>(
    key: K,
    fields: P,
  ) => PatchInstruction<Id, PatchInputOf<P>>;
  readonly delete: V extends keyof F & string
    ? {
        <K extends ExactEntityKey<F, PK>>(key: K): DeleteInstruction<Id, false>; // allowed in .predicts
        <K extends ExactEntityKey<F, PK>>(
          key: K,
          options: { readonly version: F[V]["Type"] },
        ): DeleteInstruction<Id, true>;                          // required in .confirms & listen.as
      }
    : <K extends ExactEntityKey<F, PK>>(key: K) => DeleteInstruction<Id, true>;
  readonly where: (predicate: (record: RecordRefs<F>) => WhereExpr<never>) => EntityPredicate<Id>;
  readonly delta: V extends keyof F & string
    ? <K extends ExactEntityKey<F, PK>>(
        key: K,
        fields: Partial<RecordWithoutPK<F, PK>> & { readonly [P in V]: F[P]["Type"] },
      ) => ListenInstruction<Id>
    : never;
  readonly row: (record: Schema.Struct<F>["Type"]) => ListenInstruction<Id>;
  readonly pick: <const Ks extends ValidPickTuple<F, PK, V>>(
    ...fields: Ks
  ) => EntityPick<Id, F, PK, V, Ks>;
  readonly isDeleted: <const S extends ReadonlyArray<keyof F & string>>(
    view: EntityView<F, PK, S> | EntityDeleted | undefined,
  ) => view is EntityDeleted;
  readonly get: <const S extends ReadonlyArray<keyof F & string> = ReadonlyArray<keyof F & string>>(
    snapshot: EntitySnapshot,
    key: ExactEntityKey<F, PK>,
    pick?: S,
  ) => EntityView<F, PK, S> | EntityDeleted | undefined;
};

export type EntityPick<
  Id extends string,
  F extends Schema.Struct.Fields,
  PK extends ReadonlyArray<keyof F & string>,
  V extends Exclude<keyof F & string, PK[number]> | undefined,
  Ks extends ReadonlyArray<keyof F & string>,
> = Branded<"entityPick"> & {
  readonly id: Id;
  readonly "~entity"?: () => readonly [Id, Pick<F, Ks[number]>, PK, V extends string ? V : never];
  readonly Record: Schema.Struct<Pick<F, Ks[number]>>;
  readonly Key: Schema.Struct<Pick<F, PK[number]>>;
  readonly isDeleted: <const S extends ReadonlyArray<Ks[number]>>(
    view: EntityView<Pick<F, Ks[number]>, PK, S> | EntityDeleted | undefined,
  ) => view is EntityDeleted;
  readonly get: (
    snapshot: EntitySnapshot,
    key: ExactEntityKey<F, PK>,
  ) => EntityView<Pick<F, Ks[number]>, PK, Ks> | EntityDeleted | undefined;
};

// Also added on read/write/handle builders:
// read.one(E | EntityPick, extractor?); ReadList.unordered(); read/list .carries/.denied/.gone(tags)/.staleOnChange()
// .alsoChanges(({ output }) => [E | EntityPick | E.where(...) | readEntry.where(partial)])
// write(tx).fields(E, [...]).predicts(...).confirms(...); DomainReadEntry.where(partial)
// DomainOutcomeHandles: `invalidateAll` action token; PlacedReadHandle.clear / ReadHandle.clear; serverMatches(input, fields)
// CommitContextOf.basedOn widens beyond `Option<number>` to `Option<number | Date | bigint>` (entity version type)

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
export type AnswerView<R, G extends string = string, D extends string = string> =
  | { readonly state: "Pending"; readonly stale: false; readonly lastError?: unknown }
  | {
      readonly state: "Landed";
      readonly stale: boolean;
      readonly items: ReadonlyArray<R>;
      readonly hasMore: boolean;
      readonly lastError?: unknown;
    }
  | { readonly state: "Gone"; readonly stale: boolean; readonly error: G; readonly lastError?: unknown }
  | { readonly state: "Denied"; readonly stale: boolean; readonly error: D; readonly lastError?: unknown };

export type DerivedAnswerView<V, G extends string = string, D extends string = string> =
  | { readonly state: "Pending"; readonly stale: false; readonly lastError?: unknown }
  | { readonly state: "Landed"; readonly stale: boolean; readonly value: V; readonly lastError?: unknown }
  | { readonly state: "Gone"; readonly stale: boolean; readonly error: G; readonly lastError?: unknown }
  | { readonly state: "Denied"; readonly stale: boolean; readonly error: D; readonly lastError?: unknown };
```

- **`hostFromCore` Boundary (root `vite.config.ts:69, 569`):** `src/entity.ts` and `src/domain.ts` sit outside
  `src/host/`, so `Entity.get` and `Domain.entry.get(snapshot, input)` MUST NOT import `src/host/snapshot-types.ts`.
  They type `snapshot: EntitySnapshot` via pure root/core types (which `Snapshot<D, "inside" | "outside">` satisfies
  structurally) and invoke the host reader registered via a shared core symbol in `src/core/entity-snapshot.ts`
  (matching `src/tokens.ts` for `O.x.get`).
- Also exposed cleanly: read builders `.ignoring(...)` & `.unaffectedBy(...)`, `Domain.outcomes(...)`, and Story
  `cp.entity`.

### Why `census.test-d.ts` Passes (`ErasedIn = never`) & Root `vite.config.ts` Overrides

- `tests/types/census.test-d.ts:13-52`: `HasErasedMember` (`:13`) guards symbols via `Extract<keyof M, symbol> extends
  never`, while `IsErasedElement` (`:35-52`) flags `unknown`, `object`, `Values`, `unknown[]`, or `Container` (`<= 3`
  depth). Every new
  export (`entity.pick`, `entity.where`, `Entity.isDeleted`, `Domain.entry.get`, `DerivedAnswerView`, `cp.entity`,
  `domainPropertyOptions`) alongside shipped exports (`entity`, `domain`, `read`, `write`, `listen`, AST combinators,
  `Entity.order`, `Entity.get`) preserves concrete generic or branded types with zero erased members
  (`ErasedIn = never`).
- Static `CHECKS` (`core/checks.ts`) add `GoneDeniedOverlap`, `ReservedDomainOperationName`,
  `ServerMatchesReadsNothing` (`WARNING`), and `ListenUnversionedWarn` (`WARNING`) alongside existing `WrongKind`,
  `UndeclaredEntity`, `ListenRequiresEvery`, `GuardedUnbound`, `GuardedWithoutVersion`, `GuardedWithoutTarget`,
  `InvalidVersionField`, and `DeleteVersionMissing`; runtime `CATALOG` (`core/catalog.ts`) adds `ModuleDisabled` and
  `OwnershipLost` alongside existing `EntityDiscarded`, `FieldDropped`, `StorageFailure`, `SchemaValidation`, and
  `Defect` (`ListenerThrew`), while `Evidence` & `Act` (`core/evidence.ts` / `core/evidence-of.ts`) host existing
  `InvalidUpdate`, `Stale`, `ContestedField`, `HiddenOrder`, `VersionRequiredOnDelta`, `PredictionFault`, `RecordHeld`,
  `RepairOverdue`, `GuardContradicted`, and widened `ReadReplaced`.
- Root `vite.config.ts:424, 449-475` (`Needs` on merge): `contract.ts`, `contract-types.ts`, and `handle-types.ts` are
  already exempt from `lint-bomb/no-optional-domain-properties`; merging Rev 3 / T27 adds `src/entity.ts`,
  `src/entity-types.ts`, `src/domain.ts`, `src/domain-types.ts`, `src/host/store.ts`, and `src/host/inspect-cut.ts`
  (`RuntimeCut.domains.answers` `tag?`, `error?`, `lastError?`) to that override list.

### Two-Sided Type Pins (`PT7`, written in `tests/types/entity-domain.test-d.ts`)

```ts
// 1. PT3 unannotated helper snippet + positive/negative Order pins (Q4)
const cardTitle = (card: typeof Card.Record.Type) => card.title;
expectTypeOf(cardTitle).parameter(0).toEqualTypeOf<{
  readonly id: string; readonly boardId: string; readonly columnId: string;
  readonly title: string; readonly details?: string; readonly assigneeId?: string;
  readonly position: number; readonly revision: number;
}>();
expectTypeOf(cardOrder).toEqualTypeOf<typeof Card.Order.Type>();
// @ts-expect-error IncompleteOrderTail: primaryKey `id` omitted at tail
Card.order((c, { asc }) => [asc(c.position)]);
// @ts-expect-error WrongKind: non-PK string field forbidden inside orderBy (PK string allowed)
Card.order((c, { asc }) => [asc(c.title), asc(c.id)]);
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
// @ts-expect-error missing required `revision` on delta (runtime equivalent: Act.VersionRequiredOnDelta)
Card.delta({ id: "c1" }, { title: "Push" });

// 3. Covered read input & Domain ops positive + negative pins
const validRead = read(boardCardsRes)
  .list(Card, ({ output }) => output.cards)
  .where(({ record, input }) => and(eq(record.boardId, input.boardId), eq(record.columnId, input.columnId)))
  .orderBy(cardOrder)
  .pagedBy("cursor", ({ output }) => output.nextCursor);
expectTypeOf(validRead).toEqualTypeOf<
  DomainReadEntry<"Kanban/boardCards", typeof Card, typeof boardCardsRes, "orderedList", "cursor">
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
   `draft(field)` copies top-level `World` maps only on first write per step, `tx.mintPosition()` exposes `world.counter`,
   and `tx.setEntityStore` updates `world.entityStore` (`EntityStoreState`) collecting touched `{ entities, answers,
   entries }` without setting `touchedAll = true`!
   `host/publication.ts` holds ONE mutable `publishedCut` cell `{ world, at, cutSeq }` updated strictly at `publish`
   step 3 (bumping `cutSeq` on entity/answer/entry/expiry changes) so un-republished or newly mounted components never
   read stale worlds through `outside.entityReader`; `host/snapshot.ts#entityReaderAt(world, machines, now, tracker)`
   records read `(entities, answers, entries, earliestStaleAt)`: inside React `useView`, initial render stages
   `{ deps, renderCutVersion: publishedCut.cutSeq }` into a hook-local ref flushed when `useSyncExternalStore`'s
   `subscribe` attaches (flagging `mustRecheckSelected = true` if `cutSeq` or staged deadlines expired meanwhile so
   React's immediate post-`subscribe` `getSelected()` recomputes fresh!) and every subsequent active `getSelected()`
   completion synchronously and idempotently updates `SnapshotDeps[subId]` + `scheduleStaleTimer` (even when
   `slicesEqual` bails out and skips `useLayoutEffect`!); imperative `subscribe` listeners prime/capture under
   `activeSubId` around notification callbacks (`scheduleStaleTimer` executes strictly AFTER step 4–5 listeners and
   `emits.deliver`!).
   `host/publication.ts` evaluates `pending.touched` union tracked dependents union `placingActors` union
   `expiredActors(now)` (`@spec.Host.S27`, `R25`), preserving field-level `reuse` identity (`sameValue`) while emitting
   a fresh outer `Snapshot` wrapper with refreshed `entityReader` when `entityInvalidated` holds (`PublicationDrift`
   stays green).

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

- **`core/record-key.ts` & `entry-store.ts`:** Extract `CacheKey` (`Entry | Entity | Answer`) keeping `RecordKey.owner`
  intact.
- **`core/record-shape.ts` & `record-format.test.ts`:** `FORMAT = 10` (from live `FORMAT = 9`), `envelopeOf` `[6..10]`,
  cache `[9, 10]` (discarding old `FORMAT = 9` domain `entry/*` array blobs cleanly on `Boot` and `Adopt`),
  `SavedEntity` (`{ value | absent: true }`, required `Tombstone.version` — versionless stay RAM-only) without `at`,
  `SavedAnswer`, `SavedClaim` `kind` in `Head.claims` (no `DisplacedAttempt.claims`), `WaitRecord` non-head `Lane`,
  `bodiesDigest()`.
- **`core/admit.ts`, `admit-work.ts`, `incarnations.ts`, `lanes.ts`, `tx.ts`, `entity-*.ts`:** `EntityRefRows`,
  `Dormant` `world.dormantCache` + `Adopt` collision check, `T172` displaced settles passing `cells.ts` `delivered`
  outcome (`Move.Answer`), `Bug 5C` key-only `carrierOf` + `queues.releaseHeld(ek, attempt)` on any queue index,
  `Confirming` orthogonal state (`status: "Asking" | "Overdue"`), `entity-listen.ts:52-63` (`unsent` `settled` arg,
  `displaced` echo scan, same-batch `Delete(v)` fold), `entity-collect.ts` (keep versioned unheld `Tombstone`, respect
  `oldestRunning`, sweep `unechoed`), `entity-marks.ts` (`entity-record.ts:129-137` `Quiet.base` +
  `releaseHeld(ek, attempt)`), `entity-answers.ts` (normalize records, clear `Gone` `pages`).
- **`core/evidence-of.ts`, `evidence.ts`, `checks.ts`, `catalog.ts`:** Widen `Act.InvalidUpdate` / `Evidence.InvalidUpdate`
  (`actor: Option<Who>`; + `InvalidKey` if needed) for headless `StoreListen` (leaving `CleanupOf` untouched on
  `CleanupFailed`), add Rev 3 `CHECKS` (`GoneDeniedOverlap`, `ReservedDomainOperationName`, `ServerMatchesReadsNothing`,
  `ListenUnversionedWarn`), add `CATALOG` (`ModuleDisabled`, `OwnershipLost`), and widen `Act.ReadReplaced`
  (`evidence-of.ts:103`, mapping via `Evidence.Lane({ kind: "Superseded" })`) beside existing `VersionRequiredOnDelta`,
  `ContestedField`, `HiddenOrder`, `PredictionFault`, `RepairOverdue`, `GuardContradicted`.
- **`src/contract-types.ts`, `handle-types.ts`, `definition.ts`, `entity.ts`, `domain.ts`, `core/entity-*.ts`,
  `src/host/`, root `vite.config.ts`:** Widen `CommitContextOf.basedOn` to `EntityVersion`, keep
  `O.<Domain>.<entry>.clear` (`PlacedReadHandle` & `ReadHandle` in `src/handle-types.ts:116, 184`), add
  `Entity.isDeleted`, overloaded `Entity.delete`, `DerivedAnswerView`, `EntitySnapshot` + `host/react-trace.ts:136`
  `selectViewOnce`, `host/publication.ts` `publishedCut` + `SnapshotDeps` outer-wrapper refresh, `host/edge.ts`
  `Edge.promote()`, `inspect-cut.ts` `RuntimeCut.domains` (`tag?, landedAt, placedBy`), `Transaction` extensions,
  `operations: ({ E }) => ...` Domain support, and step-12 fixtures:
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
