---
proposal entity-store-rev3
status accepted agent design-lead 2026-12-01 [@task.V3.T171, @spec.EntityStore, @spec.Hydration, @spec.Records]
supersedes @proposal.entity-store-redesign
description Entity store Rev 3: T172 StillUnknown, Hydration R13 MergeTable, Dormant Adopt, FORMAT 10, & TabChannel.
---
# Entity store Rev 3: converged architecture, hydration, format 10, and multi-tab seams

**Bottom line:** Normalized `Answer`s hold ordered `EntityKey` parts (never duplicating entity blobs), freshness
separates `landedAt` from `staleAfter` (deriving `answer.stale`), `EntityRecord.unconfirmed` unifies `AlsoChanged`
without losing fields on transient carrier failures, T172's displaced/forgotten settle bugs preserve `StillUnknown`
locks and `ForcedRepair` holds, `Hydration.R13` merges confirmed truth under live predictions, lazy `Dormant` records
and claims survive `Boot` into atomic `Adopt`, `Records` steps cleanly from `FORMAT = 9` to `FORMAT = 10`, React
selectors track `(EntityKey, AnswerId)` deps in `O(affected)` instead of `touchedAll = true`, and Multi-Tab
coherence synchronizes confirmed entities and advisory holds over `TabChannel`.

**Prior art:** Converges and resolves all unreviewed blockers in @proposal.entity-store-redesign (Rev 2),
@proposal.entity-store-redesign-review, @proposal.entity-gaps, @proposal.entity-gaps-review, and integrates
@proposal.multitab-coherent-handover and code:packages/flow-state-v3/src/core/entity-store.ts.

## 1. Rev 3 Convergence Fixes (14 Resolved Bugs & Gaps)

1. **No circular anchor hold (`AnswerTable`)** [decided: agent design-lead 2026-12-01]: `Answer` holds ONLY secondary
   `more` page entries (`k >= 2`), never its own anchor entry (`pages[0]`); `more` holds release on anchor
   `CollectDue` or `Disposal.end`. Why: Rev 2's anchor hold created a permanent GC deadlock where neither `Answer` nor
   anchor entry could ever reach 0 holds. Reverse: special-case self-count `1` in `entries.ts`.
2. **Separate `landedAt` & `staleAfter`, derived `answer.stale`** [decided: agent design-lead 2026-12-01]:
   Store `landedAt: Option<number>` apart from `staleAfter` (`FreshnessTable`) and `run.dirtySinceStart`; derive
   `answer.stale = (state !== "Pending") && (run._tag !== "Idle" || staleAfter._tag === "Marked" || (staleAfter._tag
   === "At" && now >= staleAfter.time))`. Clean `Pending -> Gone | Denied` sets `staleAfter = At(now + staleTime)`
   (`stale: false`). Track `minAsked` & `pendingDirty`, guard `Gone`/`Denied` page replacement to `k === 1 && asked >=
   minAsked && (state !== "Landed" || asked >= pages[0].asked)`, and guard `NonTagFailure` with `asked >= minAsked`.
   Why: eliminates Rev 2 `Gone`/`Denied` contradiction. Reverse: single mixed timestamp field.
3. **Repair `trailing` lattice, `Refetch` bypass, `Invalidate` abort** [decided: agent design-lead 2026-12-01]:
   `RepairChainTable` uses `trailing: "None" | "Repair" | "Refetch"` (`Refetch > Repair > None`). Explicit
   `Invalidate`/`O.x.refetch` bumps `minAsked`, promotes `Waiting("Repair")` bypassing `repairSlots` (`4`), and
   `Invalidate` on `Running` aborts/clears `run.pages` buffer and restarts page 1 (requiring `p1Asked >= run.p1Asked &&
   p1Asked >= minAsked` on `PageKLand`). Why: user refetch never stalls behind repairs or renders stale pre-invalidation
   pages. Reverse: serialize behind `repairSlots`.
4. **Private `StoreCall` for rebuild, `asked >= minAsked && pages[0].asked`** [decided: agent design-lead 2026-12-01]:
   Secondary rebuild pages `k >= 2` issue exclusively through private `StoreCall` (never sharing `entries.ts`'s
   `O.x.more` active call, upholding @spec.EntityStore.I10 zero cascade); landing `more` requires `asked >=
   minAsked && asked >= pages[0].asked && page.cursor === last.next` (dropping stale pre-swap `more` calls cleanly as
   `ReadReplaced` while judging their entities). Why: user pagination in `entries.ts` and multi-page repair must never
   collide or swap torn pages. Reverse: cancel or share `O.x.more`.
5. **Orthogonal `Confirming`, `Delete` marks, `Bug 5C` / `Adopt` queues** [decided: agent design-lead 2026-12-01]:
   Remove duplicate `AlsoChanged`; keep `EntityRecord.unconfirmed` + orthogonal `world.confirming` alongside
   `world.forcedRepairs` (`Asking | Overdue`, starting at `asks: 1`, tracking `heldSincePos`/`heldReask`!). Rules:
   sequential `Entity.fields` bumps `sincePos` & resets `asks = 1`; all `CarrierLanded` results require `askPos >
   sincePos` (older sets `reask`); omitting (`ok && !present`) search carriers advance `triedCount += 1` without ever
   calling `dropFields`; transient `CarrierFailed` increments `asks += 1` ONLY (never `triedCount`); `Overdue` wakes on
   `Input.ConnectionRestored`; `Confirming + Tombstone` drops cleanly; `Delete` populates `fields = meta.valueFields` so
   `Patch` `quietCarried` NEVER clears `!m.removal === false` (`entity-marks.ts:291`); **`carrierOf(ek)` resolves PK
   from `EntityKey`** (`entity-store-context.ts:207`); and `settleForced` invokes `queues.releaseHeld(ek)` popping all
   matching `Held` items at ANY index (preventing `Bug 5C` & `Adopt` `restoredHeld` deadlocks!). Why: stops
   `Patch`/`Confirming`/500/carrier races. Reverse: single `RepairAsk` counter or slot-0-only release.
6. **Versionless `Tombstone` `pos = landedPos` & `oldestRunning` `.carries` (`ExistenceTable`, `HoldTable`)**:
   `Tombstone(version: None, pos)` blocks `asked <= pos` (`source.position > t.position` in `entity-judge.ts:143`),
   stays held ONLY while `oldestRunning(entityId) <= pos` across `entries`, `RepairChain` (`k >= 2`), and
   `ForcedRepair` (indexing both `read.entity.id` AND `.carries` entities!), and is **never** pinned forever past
   `entityGcTime` by ordinary `Landed` answers.
7. **`Absent` optional field intake & `view.missing` exclusion**: normalize missing keys in full `Row` or named `Pick`
   and explicit `{ field: undefined }` (Effect Schema json-codec encodes `undefined -> null`) to `FieldValue.Absent`;
   exclude confirmed `Absent` fields from `view.missing` while `evalWhere` treats ONLY unpopulated missing fields as
   `"Maybe"` (`FieldValue.Absent` resolves `"Yes"`/`"No"` deterministically!).
8. **`ListenTable` pruning & batch consolidation**: delete `delivered.delete(ek)` on `CollectDue`; within one listen
   batch, `Entity.delete(v)` supersedes prior `delta`/`row` at `<= v`.
9. **O(affected + expired) `SnapshotDeps` reactivity & deterministic `now`** [decided: agent design-lead 2026-12-01]
   Eliminate `touchedAll = true` in `tx.setEntityStore`; collect touched `{ entities, answers }` per step, record read
   `(EntityKey, AnswerId, earliestStaleAt)` deps passively per computed actor inside `entityReaderAt(world, machines,
   now, tracker)`, swap actor deps ONLY after `snapshotIn` completes (`Bug B7` pre-render preservation), and check
   `pending.touched` union tracked dependents union `placingActors` union `earliestStaleAt <= now` at cut `now`
   (`Host.spec R2`). Why: `Entity.get`, `.carries`, and stale boundary expiries update every reading component with zero
   `PublicationDrift`. Reverse: keep `touchedAll = true`.
10. **T172 displaced-settle `StillUnknown` + `forgottenAnswered` + `BoundPassed`**: pass `cells.ts`'s `delivered`
    ending (`Move.Answer`) — never raw `settled.channel` — from `applyDisplaced` (`lane-displaced.ts`),
    `everyLane(BoundPassed)` (`lanes.ts:525`), and `forgottenAnswered` (`lanes.ts:476`) into `store.laneMoved`; inside
    `headLeft` (`entity-store.ts:264-285`), call `marks.requestForced(ek)` strictly BEFORE `queues.keep(head, true)`;
    pass `settled = !letGo && !settling` to `listen.unsent`; read `EntityMark.predicting` inside `keptClaims`
    (`entity-view.ts:203`); and include `world.displaced.values()` in `claimsOn`, `heldRecords`, and `echoed`.
11. **`Hydration.R13` `MergeTable`, `signatureOf`, `sensitive` exclusion, & clock skew** (Section 2).
12. **Dormant entity/answer `Boot` preservation & atomic `Adopt`** (Section 3).
13. **`Records` `FORMAT = 10` (reconciled against live `FORMAT = 9`)** (Section 4).
14. **API polish, Effect 4.1.4 Schema types, escape hatches, `RuntimeCut.domains`, & `TabChannel` sync** (Sections 5-6).

## 2. `Hydration.spec` R13 Entity Merge Specification

1. **Signature & `sensitive` Gate (`Hydration.R4/R5/R14`):** `signatureOf` includes every declared entity (`id`, `pk`,
   `version` + codec, `fields` + `optional` + `sensitive` + codec) and every domain read (`entity`/`Pick`/`.carries`
   targets, `kind`, `pagedBy`, `.staleOnChange`, `.gone`, `.denied`). `capture` omits `sensitive` fields, omits entity
   records whose PK is `sensitive`, and omits `Answer`s whose inputs or carried entities use `sensitive` keys (`parts`
   redacted cleanly), plus predictions, claims, tombstones, unconfirmed marks, and contests. `hydrate` gate rejects
   entities/answers; (4) `hydrate` gate rejects leaked `sensitive` keys or markers (`HydrationMalformed`), and
   staged lazy pieces validate on `Adopt` (newer lazy `entity/*`/`answer/*` updates staged piece rather than locking
   first-wins).
2. **Client Mutation Dirty Bit & Skew (`Hydration.R7`):** `world.entityHydrateDirty: boolean` resets on `Boot` and flips
   `true` on any post-ready entity delta, claim, mark, or queued write. New `SavedAnswer` computes `landedAt = now -
   (Math.max(0, payload.capturedAt - savedAnswer.at) + Math.max(0, now - payload.capturedAt))`.
3. **R13 `MergeTable` & React `Overlay`:**
   - **Confirmed Fields (`inF` vs `stF`):** absent `stF` -> install `inF` (keep `settled` untouched so live predictions
     replay seamlessly). Against `Tombstone(version: None)` -> keep `Tombstone`; against `Tombstone(version: Some(v))`
     -> `Greater` resurrects, otherwise keep `Tombstone`. Against `Present`: `Greater` installs `inF` and closes open
     `ContestedField` on that field; `Lower` keeps `stF`; `Equal` equivalent keeps `stF`, differing opens/absorbs
     `ContestedField` (keeping client value); `Incomparable` keeps `stF` (if value differs, marks unversioned mismatch
     for refresh).
   - **`Answer` (`Landed | Gone | Denied`):** if client already holds `Landed | Gone | Denied`, keep client pages and
     mark `staleAfter = Marked("hydrate")` when incoming `parts`/cursors/`hasMore`/state differ. If client sits in
     `Pending`, install incoming SSR `Landed` pages right away (`Pending -> Landed`) and mark `staleAfter =
     Marked("hydrate")` if dirty/claimed so client sees SSR content immediately while background load completes!
   - **Lazy pieces & React Overlay:** un-adopted lazy entities/answers store in `world.staged` and merge on `Adopt`;
     `react-overlay.ts` `Overlay` extends across decoded SSR `entities` & `answers` so initial client & SSR renders
     match with zero flash.

## 3. Dormant Entity/Answer Retention & Atomic `Adopt`

1. **`Boot` (`step.ts`, `entity-boot.ts`, `entry-store.ts`, `incarnations.ts`):** Stage 1 (`CacheKey`: `Entity | Entry |
   Answer`) classifies `format > FORMAT` as `Kept(Newer)` (never deleted), bad JSON/envelope as `Discard`, `FORMAT 9`
   domain array `entry/*` blobs as `Discard` (BOTH at `Boot` AND lazily inside `Adopt`!), loaded as `Live`,
   declared-lazy unloaded as `world.dormantCache` (never deleted!), and unknown removed as `Kept(Orphan)`. Boot
   collects `dormantClaims` from `world.dormant` `work/` heads: loaded entities hit by a `dormantClaim` report
   `uncertain: true` and prevent GC while holding **zero** `RecordQueue` and triggering **zero** `ForcedRepair` until
   adoption (@spec.EntityStore `RecordQueueTable`).
2. **`Adopt`:** (1) Check duplicate machine, operation, domain, entity, `byKey` loader, and context cycle collisions
   atomically BEFORE mutating state (`I15` whole rollback on failure); (2) admit & install `world.dormantCache`
   entities and answers for adopted closure BEFORE `incarnations.adopt`; (3) merge staged entity/answer hydration
   pieces alongside `incarnations.adopt` (`restoredHeld` via key-based `carrierOf` + `queues.releaseHeld`),
   decoding `SavedClaim.basedOn` via `meta.version` JSON codec and fixing `EmptyHeld` false discards on all-optional
   `Absent` entities.

## 4. `Records` `FORMAT = 10` Spec (From Production `FORMAT = 9`)

- `export const FORMAT = 10;` (unified with `ENTITY_FORMAT` in `core/record-shape.ts:10` and
  `core/entity-record.ts:287`). `envelopeOf` widens to `[6, 7, 8, 9, 10]`; cache envelopes accept `[9, 10]`.
- Keeping `SavedClaim.kind: "Patch" | "Delete"` preserves live `FORMAT = 9` `work/*` and versioned `entity/*`
  tombstones verbatim under `onExcessProperty: "error"` with zero data loss! Old `FORMAT = 9` domain array blobs in
  `entry/*` classify `Discard` both at `Boot` and lazily at `Adopt`.
- Exact codecs:
  - `SavedEntityField = Schema.Union([{ value: Schema.Json, version?: Schema.Json }, { absent: Schema.Literal(true),
    version?: Schema.Json }])` (fixes `{ absent: true }` skipping in `entity-record.ts:317` and false `EmptyHeld`).
  - `SavedEntity = Held({ fields }) | Tombstone({ version: Schema.Json })` (persisted only when versioned).
  - `SavedClaim = { kind: "Patch" | "Delete", entity, keyText, fields, basedOn?: Schema.Json }` with `kind === "Patch"
    => fields.length > 0`; `basedOn` encoded/decoded via `meta.version` JSON codec.
  - `SavedAnswer` (`answer/<domain>|<entry>|<keyText>`): `{ state: "Landed" | "Gone" | "Denied", tag?, pages: Array<{
    cursor, next, hasMore?, parts: Record<EntityId, Array<KeyText>> }>, at }`. `Pending` answers NEVER persist.
  - `Mark` adds `Answer(domain, entry, keyText)` beside `Entity(entity, keyText)`.

## 5. Public API Before / After & Escape Hatches (Exact Verified Flow v3 Surface)

### Before (Shipped Pre-Redesign)
- Domain reads hold full record blobs inside `entry/*`; no `Entity.pick`, no `Entity.fields` partial confirm, no
  `.carries`, no `.alsoChanges`, no `.staleOnChange()`, no `.denied`, no plural `.gone([...])`, single-arg
  `serverMatches` (reading no field!), non-chainable `ReadList.unordered()`, and `AnswerView` hides read errors.

### After (Complete Compilable Example — Zero `...`)

```tsx
// existing: Context, Effect, Layer, Option, Schema, Stream, actorRef, app, entity, domain, read, write, listen,
//           and, eq, definition, machine, transaction, resource, stream, Flow, useActorByRef, useView, serverMatches
// NEW: entity.pick, entity.where, write(tx).fields, .carries, .alsoChanges, .staleOnChange, .denied, .gone(tags),
//      O.<Domain>.invalidateAll, AnswerView.error, CardSummary.Record, EntityView.contested
// CHANGED: serverMatches(input, fields), ReadList.unordered() (chainable), Read.one(Entity | Pick, extractor?)
// user-defined: BoardApi, BoardStream, BoardLayers, Assignee, Card, CardSummary, titledFresh, cardOrder, getDetail,
//               patchTitleTx, searchCards, getCount, countRead, boardStream, BoardDomain, BoardDef, BoardMachine,
//               BoardPanel
import { Context, Effect, Layer, Option, Schema, Stream } from "effect";
import {
  actorRef,                                          // existing (from root package)
  and,                                               // existing
  app,                                               // existing
  definition,                                        // existing
  domain,                                            // existing
  entity,                                            // existing
  eq,                                                // existing
  Flow,                                              // existing
  listen,                                            // existing
  machine,                                           // existing
  Outcome,                                           // existing
  read,                                              // existing
  resource,                                          // existing
  serverMatches,                                     // CHANGED: 2-arg (input, fields)
  stream,                                            // existing
  transaction,                                       // existing
  write,                                             // existing
} from "flow-state";
import { useActorByRef, useView } from "flow-state/react"; // existing

export const Assignee = entity({                     // existing
  id: "Board/Assignee",
  fields: {
    id: Schema.String,
    name: Schema.String,
    avatarUrl: Schema.optional(Schema.String),
    rev: Schema.Number,
  },
  primaryKey: "id",
  version: "rev",
});

export const Card = entity({                         // existing
  id: "Board/Card",
  fields: {
    id: Schema.String,
    boardId: Schema.String,
    title: Schema.String,
    assigneeId: Schema.optional(Schema.String),
    detailsNote: Schema.optional(Schema.String),     // omitted in CardSummary => keep or Absent
    position: Schema.Number,
    rev: Schema.Number,
  },
  primaryKey: "id",
  version: "rev",
});

// NEW: entity.pick enforces PK ("id") + Version ("rev") at compile & runtime; produces Pick schema & Entity handle
export const CardSummary = Card.pick("id", "boardId", "title", "assigneeId", "position", "rev");

// NEW: entity.where builds version-free EntityPredicate<"Board/Card">
export const titledFresh = Card.where((r) => eq(r.title, "Fresh"));

export const cardOrder = Card.order((r, { asc }) => [asc(r.position), asc(r.id)]); // existing

export class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {}) {}
export class Forbidden extends Schema.TaggedError<Forbidden>()("Forbidden", {}) {}
export class BoardUnavailable extends Schema.TaggedError<BoardUnavailable>()("Unavailable", {}) {}
export class NoResponse extends Schema.TaggedError<NoResponse>()("NoResponse", {}) {}

export class BoardApi extends Context.Service<
  BoardApi,
  {
    readonly getDetail: (input: { readonly id: string }) => Effect.Effect<
      {
        readonly card: typeof CardSummary.Record.Type;
        readonly assignee: typeof Assignee.Record.Type | null;
        readonly total: number;
      },
      NotFound | Forbidden | BoardUnavailable
    >;
    readonly search: (input: {
      readonly boardId: string;
      readonly text: string;
      readonly cursor: string | null;
    }) => Effect.Effect<
      {
        readonly cards: ReadonlyArray<typeof Card.Record.Type>;
        readonly assignees: ReadonlyArray<typeof Assignee.Record.Type>;
        readonly nextCursor: string | null;
      },
      Forbidden
    >;
    readonly getCount: (input: { readonly boardId: string }) => Effect.Effect<{ readonly count: number }, Forbidden>;
    readonly patchTitle: (
      input: { readonly id: string; readonly title: string },
      opts: { readonly key: string; readonly ifMatch: number | undefined },
    ) => Effect.Effect<{ readonly title: string; readonly boardId: string; readonly rev: number }, NoResponse>;
  }
>()("Board/Api") {}

export class BoardStream extends Context.Service<
  BoardStream,
  {
    readonly subscribe: (input: { readonly boardId: string }) => Stream.Stream<{
      readonly _tag: "Patched";
      readonly id: string;
      readonly title: string;
      readonly rev: number;
    }>;
  }
>()("Board/Stream") {}

export const BoardLayers = Layer.merge(
  Layer.succeed(
    BoardApi,
    BoardApi.of({
      getDetail: (input) =>
        Effect.tryPromise({
          try: async () => {
            const r = await fetch(`/api/cards/${encodeURIComponent(input.id)}`);
            if (r.status === 404) throw new NotFound();
            if (r.status === 403) throw new Forbidden();
            return (await r.json()) as {
              readonly card: typeof CardSummary.Record.Type;
              readonly assignee: typeof Assignee.Record.Type | null;
              readonly total: number;
            };
          },
          catch: (e) => (e instanceof NotFound || e instanceof Forbidden ? e : new BoardUnavailable()),
        }),
      search: (input) =>
        input.boardId === "restricted"
          ? Effect.fail(new Forbidden())
          : Effect.succeed({
              cards: [] as ReadonlyArray<typeof Card.Record.Type>,
              assignees: [] as ReadonlyArray<typeof Assignee.Record.Type>,
              nextCursor: null as string | null,
            }),
      getCount: (input) =>
        input.boardId === "restricted" ? Effect.fail(new Forbidden()) : Effect.succeed({ count: 0 }),
      patchTitle: (input, opts) =>
        Effect.succeed({ title: input.title, boardId: "b1", rev: (opts.ifMatch ?? 0) + 1 }).pipe(
          Effect.mapError(() => new NoResponse()),
        ),
    }),
  ),
  Layer.succeed(
    BoardStream,
    BoardStream.of({
      subscribe: () => Stream.make({ _tag: "Patched" as const, id: "c1", title: "Fresh", rev: 2 }),
    }),
  ),
);

export const getDetail = resource({                  // existing
  id: "Board/getDetail",
  input: { id: Schema.String },
  output: Schema.Struct({
    card: CardSummary.Record,
    assignee: Schema.NullOr(Assignee.Record),
    total: Schema.Number,
  }),
  key: ["id"],
  services: [BoardApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => Effect.flatMap(BoardApi, (api) => api.getDetail(input)),
});

export const searchCards = resource({                // existing
  id: "Board/searchCards",
  input: { boardId: Schema.String, text: Schema.String, cursor: Schema.NullOr(Schema.String) },
  output: Schema.Struct({
    cards: Schema.Array(Card.Record),
    assignees: Schema.Array(Assignee.Record),
    nextCursor: Schema.NullOr(Schema.String),
  }),
  key: ["boardId", "text", "cursor"],
  services: [BoardApi],
  staleTime: "10 seconds",
  gcTime: "2 minutes",
  lookup: (input) => Effect.flatMap(BoardApi, (api) => api.search(input)),
});

export const getCount = resource({                   // existing
  id: "Board/getCount",
  input: { boardId: Schema.String },
  output: Schema.Struct({ count: Schema.Number }),
  key: ["boardId"],
  services: [BoardApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => Effect.flatMap(BoardApi, (api) => api.getCount(input)),
});

export const patchTitleTx = transaction({            // existing
  id: "Board/patchTitle",
  input: { id: Schema.String, title: Schema.String },
  output: Schema.Struct({ title: Schema.String, boardId: Schema.String, rev: Schema.Number }),
  key: ["id"],
  concurrency: "serialize",
  guarded: true,
  services: [BoardApi],
  commit: (input, { attempt, basedOn }) =>
    Effect.flatMap(BoardApi, (api) =>
      api.patchTitle(input, { key: attempt.id, ifMatch: Option.getOrUndefined(basedOn) }).pipe(
        Effect.catchTag("NoResponse", (err) => Outcome.unknown(err)),
      ),
    ),
});

export const boardStream = stream({                  // existing
  id: "Board/stream",
  delivers: "every",
  input: { boardId: Schema.String },
  output: Schema.Struct({
    _tag: Schema.Literal("Patched"),
    id: Schema.String,
    title: Schema.String,
    rev: Schema.Number,
  }),
  key: ["boardId"],
  services: [BoardStream],
  subscribe: (input) => Stream.unwrap(Effect.map(BoardStream, (s) => s.subscribe(input))),
});

const countRead = read(getCount)                     // pre-declared so rename.alsoChanges avoids circular init
  .derivedFrom(Card, ["boardId"])
  .where(({ record, input }) => eq(record.boardId, input.boardId))
  .denied(["Forbidden"]);

export const BoardDomain = domain("Board", {
  detail: read(getDetail)
    .one(CardSummary, ({ output }) => output.card)   // CHANGED: accepts Pick & optional extractor
    .byKey(({ input }) => ({ id: input.id }))
    .carries("assignee", Assignee, ({ output }) => (output.assignee ? [output.assignee] : [])) // NEW
    .gone(["NotFound"])                              // CHANGED: accepts array of error tags too
    .denied(["Forbidden"]),                          // NEW: Denied answer state
  search: read(searchCards)
    .list(Card, ({ output }) => output.cards)
    .carries("assignees", Assignee, ({ output }) => output.assignees) // NEW
    .where(({ record, input }) =>
      and(eq(record.boardId, input.boardId), serverMatches(input.text, [record.title])), // CHANGED
    )
    .pagedBy("cursor", ({ output }) => output.nextCursor)
    .denied(["Forbidden"])                           // NEW
    .staleOnChange(),                                // NEW: mark stale, skip eager repair
  count: countRead,
  rename: write(patchTitleTx)
    .fields(Card, ["title"])                         // NEW: partial PATCH confirmed via Confirming
    .predicts(({ input }) => Card.patch({ id: input.id }, { title: input.title }))
    .confirms(({ input, output }) => Card.delta({ id: input.id }, { title: output.title, rev: output.rev }))
    .alsoChanges(({ output }) => [countRead.where({ boardId: output.boardId })]), // NEW
  events: listen(boardStream)
    .as([Card], (ev) => Card.delta({ id: ev.id }, { title: ev.title, rev: ev.rev }))
    .covers(({ record, input }) => eq(record.boardId, input.boardId)),
});

export const BoardDef = definition({                 // existing
  id: "Board/View",
  states: ["Ready"],
  memory: {
    boardId: Flow.input(Schema.String),
    query: Flow.initial(Schema.String, ""),
  },
  events: {
    Rename: { id: Schema.String, title: Schema.String },
    LoadMore: {},
    AuthRefreshed: {},
  },
  operations: () => ({
    // NEW: read/listen `value`/`success` defaults omitted cleanly to Flow.ignore
    board: BoardDomain.outcomes({
      detail: { failure: { NotFound: Flow.ignore, Forbidden: Flow.ignore, Unavailable: Flow.ignore } },
      search: { failure: { Forbidden: Flow.ignore } },
      count: { failure: { Forbidden: Flow.ignore } },
      rename: { success: Flow.ignore, failure: {}, unknown: Flow.ignore },
    }),
  }),
});

export const BoardMachine = machine(BoardDef, ({ S, O }) => ({
  default: S.Ready,
  states: {
    Ready: {
      activities: [
        O.board.search.subscribe(({ memory }) => ({ boardId: memory.boardId, text: memory.query, cursor: null })),
        O.board.count.subscribe(({ memory }) => ({ boardId: memory.boardId })),
        O.board.events.subscribe(({ memory }) => ({ boardId: memory.boardId })),
      ],
      on: {
        Rename: { actions: [O.board.rename.commit(({ event }) => event)] },
        LoadMore: { actions: [O.board.search.more(({ memory }) => ({ boardId: memory.boardId, text: memory.query }))] },
        AuthRefreshed: { actions: [O.board.invalidateAll] }, // NEW: domain-wide invalidate escape hatch
      },
    },
  },
}));

export const boardApp = app({                        // existing
  id: "board-app",
  machines: { board: BoardMachine },
});

export function BoardPanel(props: { readonly boardId: string; readonly query: string }) {
  const actor = useActorByRef(actorRef(BoardMachine, { boardId: props.boardId }), {}); // existing
  const vm = useView(actor, (s) => {
    const search = BoardDomain.search.get(s, { boardId: props.boardId, text: props.query });
    const count = BoardDomain.count.get(s, { boardId: props.boardId });
    if (!search || search.state === "Pending") return { status: "loading" as const, count, error: search?.error };
    if (search.state === "Denied") return { status: "forbidden" as const, error: search.error };
    if (search.state === "Gone") return { status: "missing" as const, error: search.error };
    return {
      status: "ready" as const,
      stale: search.stale,
      error: search.error,
      count,
      cards: search.items.map((item) => {
        const assignee = item.assigneeId ? Assignee.get(s, { id: item.assigneeId }) : undefined;
        return {
          card: item,
          assignee: assignee && !("_tag" in assignee) ? assignee.name : undefined,
        };
      }),
    };
  });
  if (vm.status === "loading") return <div>Loading...</div>;
  if (vm.status === "forbidden") return <div>Access denied: {vm.error}</div>;
  if (vm.status === "missing") return <div>Not found: {vm.error}</div>;
  return (
    <section>
      {vm.cards.map((row) => (
        <div key={row.card.id}>
          {row.card.title} ({row.assignee ?? "Unassigned"})
        </div>
      ))}
    </section>
  );
}
```

### Summary of Public Changes, Inspection & Escape Hatches
- **Added:** `Entity.pick`, `Entity.where` (version-free `EntityPredicate`), `write.fields(E, fieldNames)`, `.carries`,
  `.alsoChanges`, `.staleOnChange()`, `.denied`, plural `.gone`, `O.<Domain>.invalidateAll` (auth/session invalidation
  escape hatch), `AnswerView` `{ state: "Pending" | "Landed" | "Gone" | "Denied", stale, error?, items?, hasMore }`,
  and omitted `value`/`success` defaults inside `Domain.outcomes`.
- **Changed:** `read(c).one(E | Pick, extractor?)`, `serverMatches(input, fields)` (1-arg keeps warning),
  `ReadList.unordered()` remains chainable, `EntityView.missing` omits confirmed `Absent` optional fields.
- **Refused / Dropped:** `AlsoChanged` duplicate mark dropped; client-side `clear`/`add`/`remove` on domain reads stay
  excluded (@plan.EntityDomains.C1).
- **`RuntimeCut.domains` (`inspect-cut.ts:497-514`):** Fix `key.split("|")[0]` prefix bug; return per-entity confirmed /
  unconfirmed / contested fields, active claims, queues, marks, and forced repairs, plus per-domain `answers`
  (`state`, `stale`, `staleAfter`, `error`, `hasMore`, `pages`, `run`) and `listen` pending echoes.

## 6. Cross-Tab Entity Synchronization Contract (`TabChannel` Seam)

1. **`TabMessage.BatchLanded` & `ReadObserved` (`TabChannel`):** Whenever `Owner` commits confirmed entity facts,
   `Tombstone.version`, `SavedAnswer`s, or actor snapshots, it broadcasts `BatchLanded` (updating `ownerLastTouchSeq` /
   `answerInvalidationEpoch`); receiving `Second` tabs run `EntityJudge` via `Input.PeerEntitySync` keeping local
   `ActiveClaim`s and marking hidden `Answer`s `Marked("peer")`. `Second` broadcasts network `Read` responses via
   `ReadObserved` (`Owner` verifies `ownerLastTouchSeq[ek] <= afterBatchSeq`, `afterInvalidationEpoch`, and ignores
   un-adopted lazy entities) and retains `ramOnly*` across `Promote` unless IDB `diskClaim > bootClaim`.
2. **`TabMessage.AnswerInvalidated`:** `Owner` shares `invalidateAll` / `.alsoChanges` invalidations cleanly.
3. **`TabMessage.WorkAdvisory`:** `Owner` broadcasts full-replacement `heldKeys` on `Held`/`Overdue` attempts so peers
   surface `uncertain: true` without stealing `AttemptId` ownership or spawning N-tab `ForcedRepair`s.
4. **Promote & Fenced Cleanup:** `Promote` replaces peer advisories with IDB-restored `Held` claims using fixed
   `carrierOf(ek)` (Bug 5C + `Adopt` `restoredHeld`), reconciles `ramOnly*` when valid, and reconciles `persist: true`
   incarnations; `Fenced` stops `Acknowledging` calls and keeps `Held` retries honest (`Bug 2C`).
