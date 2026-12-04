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
   `Invalidate` on `Running` aborts/clears `run.buf` buffer and restarts page 1 (requiring `p1Asked >= run.p1Asked &&
   p1Asked >= minAsked` on `PageKLand`). Why: user refetch never stalls behind repairs or renders stale pre-invalidation
   pages. Reverse: serialize behind `repairSlots`.
4. **Private `StoreCall` for rebuild, `asked >= minAsked && pages[0].asked`** [decided: agent design-lead 2026-12-01]:
   Secondary rebuild pages `k >= 2` issue exclusively through private `StoreCall` (never sharing `entries.ts`'s
   `O.x.more` active call, upholding @spec.EntityStore.I10 zero cascade, keeping existing `answer.pages[0..P-1]`
   intact during `Running` until page `P` lands and handling `Page1Land(own)` explicitly in `RepairChainTable`);
   landing `more` requires `asked >= minAsked && asked >= pages[0].asked && page.cursor === last.next` (dropping stale
   pre-swap `more` calls cleanly as `Act.ReadReplaced` while judging their entities); **`Gone`/`Denied` replaces
   `Landed` strictly at `k === 1`** (clearing `heldMoreEntries` & stale `pages` cleanly), while `NonTagFailure` AND
   `k >= 2` tag errors (both `RepairChain` and `O.x.more`) keep existing `Landed`/`Gone`/`Denied` state stale with
   transient `lastError` (`RepairChain` aborts `buf` & resets `run = Idle`). Why: user pagination in `entries.ts` and
   multi-page repair must never collide or swap torn pages (`chainGen` drops stale `MoreLand`, `(Gone | Denied)` handles
   `NonTagFailure`/`More` cleanly, and `Leave` with `holders === 0` frees `Running` `repairSlots`). Reverse: cancel or
   share `O.x.more`.
5. **Orthogonal `Confirming`, `Delete` marks, `Bug 5C` / `Adopt` queues** [decided: agent design-lead 2026-12-01]:
   Remove duplicate `AlsoChanged`; keep `EntityRecord.unconfirmed` + orthogonal `world.confirming` (`ConfirmingTracker`
   owns `status: "Asking" | "Overdue"`, `sincePos, fields, asks, triedCount, inFlightAskPos, reask`) alongside
   `world.forcedRepairs` (`RepairAsk` `Asking` starting at `asks: 1` / `Overdue`, tracking `heldSincePos`,
   `heldTriedCount`, `heldReask`, and `reason: "Held" | "Confirming" | "Both"`, downgrading cleanly when one branch
   finishes early). Rules: sequential `Entity.fields` bumps `sincePos` & resets `confirming.asks = 1`, `triedCount = 0`
   without clobbering `Held`; all `CarrierLanded` results require `askPos > sincePos` (older sets `reask`); BOTH
   partial `Pick` and omitting (`ok && !present`) carriers advance `triedCount += 1` (`triedCount < carriers.length` ->
   `Confirming` `Overdue` on exhaustion without `dropFields`!), AND `Held` similarly advances `heldTriedCount` across
   untried carriers on `ok && !present` before settling cleanly via `releaseHeld` (`noCarrier` absence rule — zero
   deadlock!); transient `CarrierFailed` increments active `asks += 1` ONLY (never `triedCount`); `Overdue` wakes on
   `Input.ConnectionRestored` (`step.ts:289` routing to `store` too); `Confirming + Tombstone` drops cleanly; `Delete`
   populates `fields = meta.valueFields` so `Patch` `quietCarried` clears ONLY when `m.removal === false`
   (`entity-marks.ts:291`), and unguarded `Quiet` marks store `base: number` & clear on `Tombstone` or read `>=
   base`; **`carrierOf(ek)` resolves PK from `EntityKey`** (`entity-store-context.ts:207`); `noCarrier` keeps confirmed
   fields intact while clearing `predicting` & popping `queues.releaseHeld(ek, attempt)`; and `settleForced` invokes
   `queues.releaseHeld(ek, attempt)` popping matching `Held` items at ANY index (`Bug 5C` & `Adopt` `restoredHeld`).
   Why: stops `Patch`/`Confirming`/500/carrier races and `.list` `ok && !present` deadlocks. Reverse: single shared
   `asks`/`sincePos` or slot-0-only release.
6. **Versionless `Tombstone` `pos = landedPos` & `oldestRunning` `.carries` (`ExistenceTable`, `HoldTable`)**:
   `Tombstone(version: None, pos)` blocks `asked <= pos` (`source.position > t.position` in `entity-judge.ts:143`),
   stays held ONLY while `oldestRunning(entityId) <= pos` across `entries`, `RepairChain` (`k >= 2`), and
   `ForcedRepair` (indexing both `read.entity.id` AND `.carries` entities!), and is **never** pinned forever past
   `entityGcTime` by ordinary `Landed` answers.
7. **`Absent` optional field intake & `view.missing` exclusion**: normalize missing keys in full `Row` or named `Pick`
   and explicit `{ field: undefined }` (Effect Schema json-codec encodes `undefined -> null`) to `FieldValue.Absent`;
   exclude confirmed `Absent` fields from `view.missing` while `evalWhere` treats ONLY unpopulated missing fields as
   `"Maybe"` (`FieldValue.Absent` resolves `"Yes"`/`"No"` deterministically!). At reload (`Boot` `EntityRefRows` Row 3),
   explicit `{ absent: true }` installs `FieldValue.Absent`, while declared fields omitted from `SavedEntity.Held.fields`
   (`recordLacks`, e.g. omitted by a partial `Pick`) stay `Dropped` (`unfetched` / `missing` / `Maybe`).
8. **`ListenTable` pruning & batch consolidation**: delete `delivered.delete(ek)` on `CollectDue`, pass `settled =
   !letGo && !settling` to `listen.unsent` (`entity-listen.ts:52-63`), and within one listen batch `Entity.delete(v)`
   supersedes prior `delta`/`row` at `<= v`.
9. **O(affected + expired) `SnapshotDeps` reactivity & deterministic `now`** [decided: agent design-lead 2026-12-01]
   Keep `EntityStoreState` nested in `world.entityStore` (`core/world.ts:605`, written via `tx.setEntityStore`), remove
   `touchedAll = true`, collect touched `{ entities, answers, entries }` per step, keep ONE mutable `publishedCut`
   cell `{ world, at, cutSeq }` updated strictly at `publication.ts` `publish` step 3 so un-republished / newly
   mounted actors read fresh `entityReader` (with `cutSeq` checked on React `useView` `subscribe` mount to close the
   render-to-subscribe race!), track read `(entities, answers, entries, earliestStaleAt)` inside `entityReaderAt` on
   real reads (`useView` stages initial mount reads until `subscribe` attaches and synchronously commits
   `SnapshotDeps[subId]` + `scheduleStaleTimer` on every active client `getSelected()` completion including
   `slicesEqual` bailouts; imperative readers track per active subscription token `subId`), evaluate `p.touched` union
   tracked dependents union `placingActors` union `expiredActors(now)` at cut `now` (`@spec.Host.S27`, `R25`), and
   preserve structural `reuse` field refs while allocating a fresh outer `Snapshot` wrapper on `entityInvalidated`.
   Why: `Entity.get`, `Domain.entry.get`, `.carries`, and stale boundary expiries update every reading component with
   zero `PublicationDrift`. Reverse: keep `touchedAll = true`.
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
   records whose PK is `sensitive`, and omits `Answer`s whose inputs or carried entities use `sensitive` keys
   (eliminating sensitive PK leaks inside `SavedAnswer.pages[].parts`; never digesting!), plus predictions, claims,
   tombstones, unconfirmed marks, `Pending` answers, and contests.
   The `hydrate` gate rejects leaked `sensitive` keys or markers (`HydrationMalformed`), and `hydration-gate.ts#lazyOf`
   routes unloaded lazy `entity/*`/`answer/*` pieces into `S4`, comparing lazy entity updates **per field via
   `compareEntityVersion`** (never full-record `capturedAt` overwrite!) and lazy answers monotonically on newer
   `(asked/state)` / `capturedAt > staged.capturedAt` until `Adopt` validates and merges them.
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
   - **`Answer` (`Landed | Gone | Denied`):** if client already holds `Landed | Gone | Denied`, keep client state/pages
     and mark `staleAfter = Marked("hydrate")` when incoming state/`parts`/cursors/`hasMore` differ. If client sits in
     `Missing | Pending`, install incoming SSR `Landed | Gone | Denied` cleanly right away (`Missing | Pending ->
     Landed | Gone | Denied`, stamping `pages[0].asked = 0 <= client L1.asked`) and mark `staleAfter = Marked("hydrate")`
     when `world.entityHydrateDirty` or covering any claimed/unconfirmed record (else `At(landedAt + staleTime)`) so
     client sees SSR content immediately while background load completes!
   - **Lazy pieces & React Overlay:** un-adopted lazy entities/answers store in `world.staged` and merge on `Adopt`;
     `src/host/react-overlay.ts` `Overlay` extends across decoded SSR `entities` & `answers` so initial client & SSR
     renders match with zero flash.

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
  - `SavedEntity = Held({ fields }) | Tombstone({ version: Schema.Json })` (persisted only when versioned; versionless
    tombstones stay RAM-only).
  - `SavedClaim = { kind: "Patch" | "Delete", entity, keyText, fields, basedOn?: Schema.Json }` with `kind === "Patch"
    => fields.length > 0`; `basedOn` encoded/decoded via `meta.version` JSON codec.
  - `SavedAnswer` (`answer/<domain>|<entry>|<keyText>`): `{ state: "Landed" | "Gone" | "Denied", tag?, value?, pages:
    Array<{ cursor, next, hasMore?, parts: Record<EntityId, Array<KeyText>> }>, at }` (`value` holds confirmed scalar
    for `.derivedFrom` when `Landed`). `Pending` answers NEVER persist.
  - `Mark` adds `Answer(domain, entry, keyText)` beside `Entity(entity, keyText)`.

## 5. Public API Before / After & Escape Hatches (Exact Verified Flow v3 Surface)

### Before (Shipped Pre-Redesign)
- Domain reads hold full record blobs inside `entry/*`; no `Entity.pick`, no `Entity.fields` partial confirm, no
  `.carries`, no `.alsoChanges`, no `.staleOnChange()`, no `.denied`, no plural `.gone([...])`, no `.derivedFrom`, no
  `Entity.isDeleted`, single-arg `serverMatches` (reading no field!), non-chainable `ReadList.unordered()`, and
  `AnswerView` hides read errors.

### After (Complete Compilable Example — Zero `...`)

```tsx
// existing: Context, Effect, Layer, Option, Outcome, Predicate, Schema, Stream, actorRef, app, entity, domain,
//           Domain.outcomes, O.<Domain>.<entry>.clear (ReadHandle/PlacedReadHandle internal), read, write, listen, and,
//           eq, Entity.order, Entity.get, definition, machine, transaction, resource, runtimeSetup, stream, Flow,
//           FlowProvider, useActorByRef, useView, layerMemory
// WIDENED / OVERLOADED: Entity.delete (overloaded DeleteInstruction<Id, HasVersion> requiring version on .confirms /
//                       listen), read.gone (plural array), Domain.outcomes (read/listen omit value/success -> ignore),
//                       AnswerView (Pending | Landed | Gone | Denied + tag error + lastError?), basedOn (EntityVersion),
//                       serverMatches(input, fields), ReadList.unordered() (chainable), read(c).one(Pick | Entity),
//                       EntityView.missing (omits confirmed Absent fields; omitted partial Pick fields stay unfetched)
// NEW: entity.pick, entity.where, Entity.isDeleted, DerivedAnswerView, write(tx).fields, .carries, .alsoChanges,
//      .staleOnChange, .denied, O.<Domain>.invalidateAll, EntityView.contested
// user-defined: NotFound, Forbidden, BoardUnavailable, NoResponse, BoardApi, BoardStream, BoardLayers, Assignee, Card,
//               CardSummary, titledFresh, cardOrder, getDetail, patchTitleTx, searchCards, getCount, countRead,
//               boardStream, BoardDomain, BoardDef, BoardMachine, boardApp, boardSetup, BoardPanel, BoardRoot
import { useMemo } from "react";
import { Context, Effect, Layer, Option, Predicate, Schema, Stream } from "effect";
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
  runtimeSetup,                                      // existing
  serverMatches,                                     // CHANGED: 2-arg (input, fields)
  stream,                                            // existing
  transaction,                                       // existing
  write,                                             // existing
} from "flow-state";
import { layerMemory } from "flow-state/persistence";        // existing
import { FlowProvider, useActorByRef, useView } from "flow-state/react"; // existing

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
            if (!r.ok) throw new BoardUnavailable();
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
        Effect.tryPromise({
          try: async () => {
            const r = await fetch(`/api/cards/${encodeURIComponent(input.id)}`, {
              method: "PATCH",
              headers: {
                "content-type": "application/json",
                "idempotency-key": opts.key,
                ...(opts.ifMatch !== undefined ? { "if-match": String(opts.ifMatch) } : {}),
              },
              body: JSON.stringify({ title: input.title }),
            });
            if (!r.ok) throw new Error(String(r.status));
            return (await r.json()) as { readonly title: string; readonly boardId: string; readonly rev: number };
          },
          catch: () => new NoResponse(),
        }),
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
      api
        .patchTitle(input, {
          key: attempt.id,
          ifMatch: Option.getOrUndefined(Option.filter(basedOn, Predicate.isNumber)),
        })
        .pipe(Effect.catchTag("NoResponse", (err) => Outcome.unknown(err))),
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
    .confirms(({ input, output }) => Card.delta({ id: input.id }, { rev: output.rev })) // partial PATCH omits title -> Confirming confirms title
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
    SetQuery: { query: Schema.String },
    Rename: { id: Schema.String, title: Schema.String },
    LoadMore: {},
    AuthRefreshed: {},
  },
  operations: () => ({
    // CHANGED: read/listen `value`/`success` defaults omitted cleanly to Flow.ignore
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
        SetQuery: { updateMemory: ({ event }) => ({ query: event.query }) },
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

export function BoardPanel(props: { readonly boardId: string }) {
  const actor = useActorByRef(useMemo(() => actorRef(BoardMachine, { boardId: props.boardId }), [props.boardId]), {}); // existing
  const vm = useView(actor, (s) => {
    const search = BoardDomain.search.get(s, { boardId: props.boardId, text: s.memory.query });
    const count = BoardDomain.count.get(s, { boardId: props.boardId });
    const derivedCount = count?.state === "Landed" ? count.value.count : undefined; // DerivedAnswerView<V, G, D>
    if (!search || search.state === "Pending") {
      return { status: "loading" as const, query: s.memory.query, count: derivedCount, lastError: search?.lastError };
    }
    if (search.state === "Denied") return { status: "forbidden" as const, error: search.error };
    if (search.state === "Gone") return { status: "missing" as const, error: search.error };
    return {
      status: "ready" as const,
      query: s.memory.query,
      stale: search.stale,
      lastError: search.lastError,
      count: derivedCount,
      cards: search.items.map((item) => {
        const assignee = item.assigneeId ? Assignee.get(s, { id: item.assigneeId }) : undefined;
        return {
          card: item,
          assignee: assignee && !Assignee.isDeleted(assignee) ? assignee.name : undefined,
        };
      }),
    };
  });
  if (vm.status === "loading") return <div>{vm.lastError ? `Error: ${String(vm.lastError)}` : "Loading..."}</div>;
  if (vm.status === "forbidden") return <div>Access denied: {String(vm.error)}</div>;
  if (vm.status === "missing") return <div>Not found: {String(vm.error)}</div>;
  return (
    <section>
      <input
        value={vm.query}
        onChange={(e) => actor.send({ _tag: "SetQuery", query: e.currentTarget.value })}
      />
      {vm.count !== undefined ? <div>Total: {vm.count}</div> : null}
      {vm.lastError ? <div>Refresh failed: {String(vm.lastError)}</div> : null}
      {vm.cards.map((row) => (
        <div key={row.card.id}>
          {row.card.title} ({row.assignee ?? "Unassigned"})
        </div>
      ))}
    </section>
  );
}

export const boardSetup = runtimeSetup({             // existing
  app: boardApp,
  services: Layer.merge(BoardLayers, layerMemory()),
});

export function BoardRoot(props: { readonly boardId: string }) {
  return (
    <FlowProvider setup={boardSetup}>
      <BoardPanel boardId={props.boardId} />
    </FlowProvider>
  );
}
```

### Summary of Public Changes, Inspection & Escape Hatches
- **Added / Overloaded:** `Entity.pick`, `Entity.where` (version-free `EntityPredicate`), `Entity.isDeleted`,
  overloaded `Entity.delete` (`DeleteInstruction<Id, HasVersion>` requiring `{ version }` on `.confirms` & `listen`),
  `write.fields(E, fieldNames)`, `.carries`, `.alsoChanges`, `.staleOnChange()`, `.denied`, plural `.gone`,
  `O.<Domain>.invalidateAll` (`ReservedDomainOperationName` reserves `invalidateAll` & `outcomes`),
  `DerivedAnswerView<V, G, D>`, `AnswerView<R, G, D>` (`Pending { stale: false, lastError? } | Landed { items, hasMore,
  stale, lastError? } | Gone { error: G, stale, lastError? } | Denied { error: D, stale, lastError? }`; **breaking
  change** from flat `pages`, with tag error `G | D` persisted losslessly and zero leaked stale `items?` on `Gone`),
  and omitted `value`/`success` defaults inside `Domain.outcomes`.
- **Changed:** `read(c).one(E | Pick, extractor?)`, `serverMatches(input, fields)` (1-arg keeps warning
  `ServerMatchesReadsNothing`), `ReadList.unordered()` remains chainable, `CommitContextOf.basedOn` widened to
  `EntityVersion`, `EntityView.missing` omits confirmed `Absent` optional fields (omitted partial `Pick` fields stay
  `missing`/`Maybe` across reload!); existing `WrongKind` keeps guarding non-PK strings in `Entity.order`, while
  `Evidence` / `Act` keep `VersionRequiredOnDelta`, `HiddenOrder`, etc. plus widened `ReadReplaced`
  (`core/evidence-of.ts:103`) and `Needs` widening `Act.InvalidUpdate` / `Evidence.InvalidUpdate`
  (`actor: Option<Who>` at `evidence-of.ts:122-126`, `evidence.ts:194-198`, and `InvalidKey` if needed for headless
  `StoreListen`, leaving `CleanupOf` untouched on `CleanupFailed`), and `CATALOG` adds `ModuleDisabled` (also in
  `Decline`) & `OwnershipLost`.
- **Refused / Dropped:** `AlsoChanged` duplicate mark dropped; client-side `setData` and `Domain.read.{add, remove}` stay
  excluded (@plan.EntityDomains.C1), while `O.<Domain>.<entry>.clear` stays available inside machine actions
  (`PlacedReadHandle` & `ReadHandle` internal in `src/handle-types.ts:116, 184`).
- **`RuntimeCut.domains` (`inspect-cut.ts:497-514`):** Fix `key.split("|")[0]` prefix bug; return per-entity confirmed /
  unconfirmed / contested fields, active claims, queues, marks, and forced repairs, plus per-domain `answers`
  (`state`, `tag?`, `stale`, `staleAfter`, `landedAt`, `error?`, `lastError?`, `hasMore`, `pages`, `run`, `placedBy`)
  and `listen` pending echoes.

## 6. Cross-Tab Entity Synchronization Contract (`TabChannel` Seam)

1. **`TabMessage.BatchLanded` & `ReadObserved` (`TabChannel`):** Whenever `Owner` commits confirmed entity facts,
   required `Tombstone.version` (versionless tombstones stay RAM-only), `SavedAnswer`s, or actor snapshots, it
   broadcasts claim-scoped `BatchLanded` (updating `ownerLastTouchSeq` / `ownerEntityTouchSeq` /
   `world.entityStore.answerInvalidationEpoch`, resetting all three on `Promote` / `StepDownSecond`!); `Boot` /
   `SecondReadOnly` / `ScopeCleared` / `StepDownSecond` persist `bootClaim` in `world.entityStore` and `Source.Promote`
   carries `bootClaim` explicitly so Core compares `priorClaim > bootClaim || interveningClaimed`. Receiving `Second` tabs run `EntityJudge` via
   `Input.PeerEntitySync` keeping local `ActiveClaim`s, marking affected `Answer`s `Marked("peer")` across **all
   `Second` tabs (both visible and hidden)**, and suppressing background `RepairHeap` across all `Second` tabs while an
   `Owner` exists. `Second` snapshots `{ ownerClaim, afterBatchSeq, afterInvalidationEpoch }` at read start (`Ask`) and
   broadcasts network `Read` responses via `ReadObserved` (`Owner` bumps `ownerEntityTouchSeq[eid]` on EVERY read
   including empty `[]`/`.derivedFrom`/`.carries`/`.gone`/`.denied`, verifies `msg.ownerClaim === currentClaim`,
   `ownerEntityTouchSeq[eid] <= afterBatchSeq` unconditionally across ALL `.list`/`.derivedFrom` and
   `.carries`/`.one.where` dependencies — whether `parts`/`.carries` is empty OR non-empty! — plus
   `ownerLastTouchSeq[ek] <= afterBatchSeq` across all parts + `.carries` + exact `.byKey` PK, and
   `afterInvalidationEpoch === (world.entityStore.answerInvalidationEpoch.get(aid) ?? 0)`, ignores un-adopted lazy
   entities, and applies with `isPeerObserved: true` so peer reads never confirm `Owner` mutations) and retains
   `ramOnly*` across `Promote` unless `priorClaim > bootClaim || interveningClaimed`.
2. **`TabMessage.AnswerInvalidated` & `SyncResponse`:** `Owner` shares `invalidateAll` / `.alsoChanges` invalidations
   and serves state sync on `SyncRequest` cleanly (`StepDownSecond` releases `persisted(actor)` RAM `Held`/`WaitRecord`
   claims & queues into `remoteHeldKeys` while preserving `persist: false` local slots, cancels active `RepairChain`
   rebuilds, clears persisted-actor `Held` `ForcedRepair`s, and gates remaining `Confirming` / `persist: false`
   repairs cleanly to `"Owner" | "SingleTab"`).
3. **`TabMessage.WorkAdvisory`:** `Owner` broadcasts full-replacement `heldKeys` on `Held`/`Overdue` attempts so peers
   surface `uncertain: true` without stealing `AttemptId` ownership or spawning N-tab `ForcedRepair`s.
4. **Promote & Fenced Cleanup:** `Edge.promote()` transitions `Inactive -> Quiet` BEFORE `Input.Promote`, which replaces
   peer advisories with IDB-restored `Held` claims using fixed `carrierOf(ek)` (Bug 5C + `Adopt` `restoredHeld`),
   reconciles `ramOnly*` when `priorClaim <= bootClaim`, enqueues placed non-`.staleOnChange()` answers currently
   `Marked("peer") || Marked("resume")` into `RepairHeap`, and reconciles `persist: true` incarnations; `Fenced` stops
   `Acknowledging` calls cleanly, keeps `Held` retries honest (`Bug 2C`), and marks placed answers stale honestly.

## 7. Real-World Use Cases & Explicit Out-of-Scope Boundaries

| Scenario                                         | EntityStore Handling & Recommended Pattern                                                                                                                                                                                                                                                                                           | Explicit Refusal / Out-of-Scope & Why                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Checkout / Idempotent Money**                  | `transaction({ key, concurrency: "serialize", guarded: true })` uses `attempt.id` + `basedOn` (`ifMatch`), serializing writes via `RecordQueue` + `MultiRecordQueueRebase`. `Unknown` enters `Held`, marking cart `uncertain: true` to stop blind double-charge.                                                                     | **Refused:** Client-side price/cart arithmetic (`Domain.read.{add, remove}`, `O.x.setData`) and silent post-reload auto-submit of unsent `WaitRecord` drafts (`NotSent { Restored }`). *Why:* prevents client total drift and unconsented duplicate payments. **Escape hatch:** re-read cart totals via server `.one`/`.list` on restore.                                                 |
| **Paginated / Live Dashboards**                  | `.list` + `Entity.order` (with full `PK` tail), cursor `.pagedBy` + `O.x.more`, normalized `.carries`, `.derivedFrom` (`DerivedAnswerView`), `.unordered()`, `.unaffectedBy`, `.staleOnChange()`, and slot-exempt `Refetch` (`invalidateAll`).                                                                                       | **Refused:** Arbitrary non-PK string sorting (static `WrongKind` rejects non-PK strings; runtime `HiddenOrder` downgrades ties), numeric offset splicing, or client `evalWhere` over `serverMatches(...)` (`Maybe`). *Why:* server full-text/score order cannot be simulated in RAM. **Escape hatch:** `serverMatches(input, fields)` + `.staleOnChange()` or `O.<Domain>.<entry>.clear`. |
| **Chat + Uploads / Outbox**                      | Ordered `serialize` send queue + `listen` stream + `UnechoedWrite` (`Schema.toEquivalence`) + `.gone` delete tombstones (`Tombstone`). Binary uploads run as `persist: false` upload worker returning an immutable `attachmentId`.                                                                                                   | **Refused:** `Blob`/`File`/binary streams inside `EntityStore` or IDB `Head.claims`, and missing runtime versions on `Entity.delta` (`Act.VersionRequiredOnDelta`). *Why:* `Records` codecs require canonical JSON Schema data. **Pattern:** upload binary externally/non-persisted, then persist string `attachmentId` via `write`.                                                      |
| **Auth / Permission Revoke**                     | `.denied(["Forbidden"])` models clean non-failing `AnswerView.state === "Denied"` (tag persisted across reload) without retry storms; `O.<Domain>.invalidateAll` clears domain state on role change; separate `scope` isolates tenant/user IDB stores.                                                                               | **Refused:** Reusing one live `(app, scope)` across user accounts or un-redacted `sensitive` PKs in `SavedAnswer.pages[].parts`. *Pattern:** dispose Runtime on logout and boot new `scope`.                                                                                                                                                                                              |
| **Partial Patch / `Gone` / Version Skew / T172** | `write.fields` confirms missing targets via `ConfirmingTracker` (`ok && !present` advances carriers cleanly); `.gone` writes `Tombstone` blocking stale reads (`oldestRunning` across `.carries`); equal differing versions surface `EntityView.contested`; `T172` displaced settles preserve `Held` + echo watch via `Move.Answer`. | **Refused:** Automatic three-way client merge of conflicting `Equal` edits, `concurrency: "cancel"` on predicting writes (`DomainWriteCancelConcurrency`), and versioned `Entity.delete` without `.confirms` `{ version }` (`DeleteVersionMissing`). **Escape hatch:** wire `guarded: true`, expose `EntityView.contested`, handle `Conflict` failures in machine.                        |
| **Offline-to-Online Reconnect**                  | `ForcedRepairTable` bounds carrier asks (`1..3`) to `Overdue` without wiping fields on `500`, waking on `Input.ConnectionRestored` (`O.x.retry()` reuses `attempt.id`).                                                                                                                                                              | **Refused:** Unbounded auto-sync queue silently replaying hours-old business mutations without machine transitions. **Pattern:** surface `Overdue` / `uncertain` status cleanly and trigger retry/resubmit explicitly.                                                                                                                                                                    |
