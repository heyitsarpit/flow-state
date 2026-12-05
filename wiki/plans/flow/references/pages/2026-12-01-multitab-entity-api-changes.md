---
page multitab-entity-api-changes
description Public API and host behavior changes for Multi-Tab (@task.V3.T27) and Entity Store Rev 3 (@task.V3.T171).
---
# Multi-tab and Entity Store v3: public API changes (2026-12-01)

**Bottom line:** One coherent developer model across Multi-Tab (@proposal.multitab-coherent-handover) and Entity Store
Rev 3 (@proposal.entity-store-rev3): persistence stays safely single-writer with seamless cooperative handover, zero
background `Cmd+Click` lock theft, live cross-tab confirmed entity sync, partial `Pick`/`Entity.fields` support,
`EntityView.contested`, tagged `AnswerView` (`Pending | Landed | Gone | Denied` with `.error`), and full
`RuntimeCut.domains` inspection (`Host`, `EntityStore`).

---

## 1. Inventory: Added, Changed, Renamed, Refused

### Multi-Tab Root, React, Store, & Stories
- **`PersistenceStatus`** (**NEW** type): `"Persisted" | "SecondTabNoPersistence" | "OwnershipLost" | "NoPersistence"`
  exported from `"flow-state"` and `"flow-state/inspect"`.
- **`PersistenceClaimOptions`** (**NEW** type): `{ readonly steal?: boolean }` (`steal` defaults to `false`).
- **`Runtime.persistenceStatus()`** (**NEW**): Synchronous current `PersistenceStatus` derived from `world.ownership`.
- **`Runtime.claimPersistence(options?)`** (**NEW**): Returns `Effect<PersistenceStatus, StorageFailure>` — always
  resolving `PersistenceStatus` (`"OwnershipLost"` in `Fenced`, `"NoPersistence"` in `Disabled`) and failing
  `StorageFailure` only on IDB/lock I/O errors.
- **`RuntimeCut.persistence`** (**CHANGED**): Widens union with `"OwnershipLost"` (`Fenced`); `OwnershipLost` is NEW in
  `CATALOG` (`core/catalog.ts`, omitted from `IssueCode`).
- **`usePersistenceStatus()`** (`() => PersistenceStatus`) & **`useClaimPersistence()`**
  (`() => (options?: PersistenceClaimOptions) => Promise<PersistenceStatus>`) (**NEW** React hooks in
  `"flow-state/react"`).
- **`Store` service `load` (`CHANGED`) & optional members (`NEW`):** `Store.load` (`host/store.ts:56`) widens its TypeScript
  return type to `ReadonlyMap<string, string> | StoreLoadResult` (`{ records, claim, priorClaim?, scopeEpoch? }`, so
  existing custom `Store` adapters keep compiling unchanged while runtime normalizes legacy maps / omitted fields to
  conservative `{ records, claim: 1, priorClaim: Number.MAX_SAFE_INTEGER, scopeEpoch: 0 }`); optional new members
  `loadReadOnly` (returns `{ records, claim, scopeEpoch }`), `suspend`, `verifyClaim`, `close` (IDB `Transaction` takes
  internal `"readonly" | "readwrite"` mode).
- **`Fake.locks` & `Fake.storage` + Story steps** (**NEW** on top of existing `Fake.locks.absent` at
  `testing/fake.ts:1141` and `closeTab`/`openTab` at `testing/steps.ts:129-130`): `Fake.locks.{silentLose,reject}`,
  `Fake.storage.failComplete`, `focus(tab)`, `openTab(tab, { hidden })`, `claimPersistence(tab?)`,
  `hide`/`show({ persisted })`.
- **`secondTab` evidence latch** (**DROPPED**): Removed `evidence-log.secondTab()`; status derives cleanly from `World`.

### Entity & Domain DSL, Operators, & Snapshots
- **`EntityPick` via `Entity.pick(...fields)`** (**NEW**): Normalized partial Schema keeping PK + version.
- **`Entity.where(fn)`** (**NEW**): Version-free `RecordRefs<F>` predicate builder (`EntityPredicate<Id>`).
- **`Entity.isDeleted(view)` & overloaded `Entity.delete`** (**NEW / CHANGED**): `Entity.isDeleted` narrows
  `EntityView | EntityDeleted`; `Entity.delete(key)` returns `DeleteInstruction<Id, false>` for `.predicts` while
  `Entity.delete(key, { version })` returns `DeleteInstruction<Id, true>` required by `.confirms` & `listen.as` on
  versioned entities (`SavedEntity.Tombstone` persists ONLY versioned tombstones with `version: Json`).
- **`write(tx).fields(E, fieldNames)`** (**NEW**): Partial `PATCH` fields confirmed via `Confirming` reads.
- **`read(c).one(E | Pick, extractor?)` & `.derivedFrom`** (**CHANGED / EXISTING**): Accepts `EntityPick` targets and
  nested output extractor; `.derivedFrom` exposes `DerivedAnswerView<V, G, D>` (`Pending { stale: false, lastError? } |
  Landed { value: V, stale, lastError? } | Gone { error: G, stale, lastError? } | Denied { error: D, stale,
  lastError? }`).
- **`.carries(name, E, at, opts?)`** (**NEW**): Normalizes secondary records from nested payloads.
- **`.alsoChanges(targets)`** (**NEW**): Targets derived/server-ranked queries (`Entity.where` / standalone reads).
- **`.staleOnChange()`** (**NEW**): Marks query stale (`Marked`) instead of background repairs.
- **`.denied(tags)` & `.gone(tags | tag)`** (**NEW / CHANGED**): First-class `Denied` state; `GoneDeniedOverlap` check.
- **`serverMatches(input, fields)`** (**CHANGED**): Takes field refs; legacy 1-arg emits `ServerMatchesReadsNothing` (`WARNING`).
- **`ReadList.unordered()`** (**CHANGED**): Returns chainable `ReadList` instead of closed `DomainReadEntry`.
- **`Domain.outcomes(...)`** (**existing, CHANGED entry defaults**): Omitted whole entries already default cleanly
  (`src/domain.ts:259-263`); Rev 3 also defaults omitted `value`/`success` on provided read/listen entries to
  `Flow.ignore`.
- **`O.<Domain>.invalidateAll`** (**NEW**): Marks stale and refetches domain answers (`ReservedDomainOperationName`
  reserves `invalidateAll` & `outcomes`).
- **`O.<Domain>.<entry>.clear`** (**KEPT**): Exposed cleanly inside machine actions (`PlacedReadHandle` & `ReadHandle`
  internal types in `src/handle-types.ts:116, 184`).
- **`AnswerView`** (**BREAKING CHANGE**): Tagged union `Pending { stale: false, lastError? } | Landed { items, hasMore,
  stale, lastError? } | Gone { error: G, stale, lastError? } | Denied { error: D, stale, lastError? }` replacing
  pre-Rev3 flat `{ pages }` (`lastError?: unknown` holds transient runtime error across all 4 states, while semantic
  `error: G | D` is the declared literal error-tag string persisted losslessly across reload & `TabChannel`, with zero
  stale `items?` leaked on `Gone`).
- **`EntityView.contested` & `.missing`** (**NEW / CHANGED**): `contested` exposes contested field names; confirmed
  `Absent` optional fields omit cleanly from `missing` (while omitted partial `Pick` fields stay `missing`/`Maybe`
  across reload!).
- **`CHECKS` vs `CATALOG` vs `Evidence`/`Act`:** Existing `WrongKind` stays a static `CHECKS` refusal (non-PK string in
  `Entity.order`), existing `HiddenOrder`, `VersionRequiredOnDelta`, `Act.InvalidUpdate` / `Evidence.InvalidUpdate`
  (`store: Option<string>` already present, `Needs` widening `actor: Option<Who>` at `evidence-of.ts:122-126` &
  `evidence.ts:194-198`, and `InvalidKey` if needed for headless `StoreListen` keys), and widened `ReadReplaced`
  (`core/evidence-of.ts:103`) live in `Evidence`/`Act`, while `ModuleDisabled` (also in `Decline`) and `OwnershipLost`
  join `CATALOG` (`SYSTEM_UNKNOWN_TAGS` includes `"Disposed"`, never `"TimeoutError"`).
- **`Entity.get` / `Domain.entry.get`** (**CHANGED**): Per-consumer `SnapshotDeps` `O(affected + expired)` reactivity
  via `publication.ts` `publishedCut` `{ world, at, cutSeq }` cell (closing React render-to-subscribe races and
  preserving structural `reuse` identity with a fresh wrapper on invalidated reads).
- **`RuntimeCut.domains`** (**CHANGED**): Fixed `entity/` prefix bug; exposes confirmed, unconfirmed, contested,
  claims, queues, marks, forced repairs, `answers`, and `listen`.
- **Refused / Kept Out:** `persist: "tab"`, `O6` unpersisted writes in `Second`, `O.x.setData`, and client
  `Domain.read.{add, remove}` (with `Decline` keeping `"NoPersistence"` for multi-tab `Second`/`Fenced` and
  `"ModuleDisabled"` reserved for fatal EntityStore defect lockdown).

---

## 2. Multi-Tab Lifecycle & Persistence Control: Complete Before / After

### Before (Shipped Pre-T27)
- A second tab calls `ScopeLock.claim` -> gets `SecondTabNoPersistence`, writes the permanent `evidence.secondTab()`
  latch, sets `EdgePhase.Closed()`, never loads IDB data, and stays stranded forever even after Tab 1 closes.
- `onPagehide`/`onPageshow` ignore `persisted`; Chrome `freeze`/`resume` is unhandled; Android Chrome falls back to
  uncoordinated writes without live fencing over `BroadcastChannel`; no runtime or React status API exists.

### After (Coordinated Handover + Live Entity Sync + `PersistenceStatus`)

```tsx
// existing: Context, Effect, Layer, Option, Outcome, Predicate, Schema, actorRef, app, definition, machine, resource,
//           transaction, domain, entity, read, write, runtimeSetup, layerIndexedDb, Flow, FlowProvider, useActorByRef,
//           useView
// NEW: PersistenceStatus, PersistenceClaimOptions, Runtime.persistenceStatus, Runtime.claimPersistence,
//      usePersistenceStatus, useClaimPersistence, Store.{loadReadOnly,suspend,verifyClaim,close}
// user-defined: OrderItem, OrderApiError, OrderNoReply, OrderService, OrderServiceLive, fetchOrderRes, submitOrderTx,
//               OrderDomain, CheckoutDef, CheckoutMachine, checkoutRef, checkoutApp, checkoutSetup,
//               CheckoutStatusBanner, CheckoutRoot
import { Context, Effect, Layer, Option, Predicate, Schema } from "effect";
import { useState } from "react";
import {
  actorRef,                                          // existing
  app,                                               // existing
  definition,                                        // existing
  domain,                                            // existing
  entity,                                            // existing
  Flow,                                              // existing
  machine,                                           // existing
  Outcome,                                           // existing
  type PersistenceClaimOptions,                      // NEW
  type PersistenceStatus,                            // NEW
  read,                                              // existing
  resource,                                          // existing
  runtimeSetup,                                      // existing
  transaction,                                       // existing
  write,                                             // existing
} from "flow-state";
import { layerIndexedDb } from "flow-state/persistence";       // existing
import {
  FlowProvider,                                      // existing
  useActorByRef,                                     // existing
  useClaimPersistence,                               // NEW
  usePersistenceStatus,                              // NEW
  useView,                                           // existing
} from "flow-state/react";

export const OrderItem = entity({                    // existing
  id: "Shop/OrderItem",
  fields: {
    id: Schema.String,
    qty: Schema.Number,
    rev: Schema.Number,
  },
  primaryKey: "id",
  version: "rev",
});

export class OrderApiError extends Schema.TaggedError<OrderApiError>()("OrderApiError", {
  code: Schema.String,
}) {}
export class OrderNoReply extends Schema.TaggedError<OrderNoReply>()("OrderNoReply", {}) {}

export class OrderService extends Context.Service<
  OrderService,
  {
    readonly getOrder: (input: { readonly id: string }) => Effect.Effect<typeof OrderItem.Record.Type, OrderApiError>;
    readonly submitOrder: (
      input: { readonly id: string; readonly qty: number },
      key: string,
      ifMatch: number | undefined,
    ) => Effect.Effect<{ readonly rev: number }, OrderApiError | OrderNoReply>;
  }
>()("Shop/OrderService") {}

export const OrderServiceLive = Layer.succeed(
  OrderService,
  OrderService.of({
    getOrder: (input) =>
      Effect.tryPromise({
        try: async () => {
          const res = await fetch(`/api/orders/${encodeURIComponent(input.id)}`);
          if (!res.ok) throw new OrderApiError({ code: String(res.status) });
          return (await res.json()) as typeof OrderItem.Record.Type;
        },
        catch: (e) => (e instanceof OrderApiError ? e : new OrderApiError({ code: String(e) })),
      }),
    submitOrder: (input, key, ifMatch) =>
      Effect.tryPromise({
        try: async () => {
          const res = await fetch(`/api/orders/${encodeURIComponent(input.id)}`, {
            method: "POST",
            headers: {
              "idempotency-key": key,
              "content-type": "application/json",
              ...(ifMatch !== undefined ? { "if-match": String(ifMatch) } : {}),
            },
            body: JSON.stringify({ qty: input.qty }),
          });
          if (!res.ok) throw new OrderApiError({ code: String(res.status) }); // 4xx/5xx server reply
          return (await res.json()) as { readonly rev: number };
        },
        catch: (e) => (e instanceof OrderApiError ? e : new OrderNoReply()),  // network/abort -> Unknown -> Held
      }),
  }),
);

export const fetchOrderRes = resource({              // existing (provides carrier for ForcedRepair & confirmed rev)
  id: "Shop/fetchOrder",
  input: { id: Schema.String },
  output: OrderItem.Record,
  key: ["id"],
  services: [OrderService],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => Effect.flatMap(OrderService, (svc) => svc.getOrder(input)),
});

export const submitOrderTx = transaction({           // existing
  id: "Shop/submitOrder",
  input: { id: Schema.String, qty: Schema.Number },
  output: Schema.Struct({ rev: Schema.Number }),
  key: ["id"],
  concurrency: "reject",
  guarded: true,                                     // EntityStore supplies `basedOn` from confirmed OrderItem.rev
  services: [OrderService],
  commit: (input, { attempt, basedOn }) =>
    Effect.flatMap(OrderService, (svc) =>
      svc.submitOrder(input, attempt.id, Option.getOrUndefined(Option.filter(basedOn, Predicate.isNumber))).pipe(
        Effect.catchTag("OrderNoReply", (err) => Outcome.unknown(err)),
      ),
    ),
});

export const OrderDomain = domain("Shop", {          // existing
  order: read(fetchOrderRes)
    .one(OrderItem)
    .byKey(({ input }) => ({ id: input.id })),
  submit: write(submitOrderTx)
    .fields(OrderItem, ["qty"])
    .predicts(({ input }) => OrderItem.patch({ id: input.id }, { qty: input.qty }))
    .confirms(({ input, output }) => OrderItem.delta({ id: input.id }, { rev: output.rev })), // partial PATCH omits qty -> Confirming confirms
});

export const CheckoutDef = definition({              // existing
  id: "Shop/Checkout",
  persist: true,                                     // existing: survives reload & hands over on tab focus/close
  states: ["Editing", "Unsure", "Submitted"],
  memory: { message: Flow.initial(Schema.String, "") },
  events: { Submit: { id: Schema.String, qty: Schema.Number }, Retry: {} },
  internalEvents: { Done: {}, SubmitUnsure: Flow.uncertain({}), Declined: { reason: Schema.String } },
  operations: ({ E }) => ({
    shop: OrderDomain.outcomes({
      order: { failure: { OrderApiError: Flow.ignore } },
      submit: {
        success: E.Done,
        failure: { OrderApiError: Flow.ignore },
        unknown: E.SubmitUnsure,                     // keeps Held on Unknown + surfaces uncertain: true
        notSent: E.Declined.from((e) => ({
          reason: e._tag === "NoPersistence" ? "Persistence inactive or active in another tab" : e._tag,
        })),
      },
    }),
  }),
});

export const CheckoutMachine = machine(CheckoutDef, ({ S, O }) => ({
  default: S.Editing,
  states: {
    Editing: {
      on: {
        Submit: { actions: [O.shop.submit.commit(({ event }) => event)] },
        Done: { target: S.Submitted, updateMemory: () => ({ message: "Submitted" }) },
        SubmitUnsure: { target: S.Unsure, updateMemory: () => ({ message: "Confirming order status..." }) },
        Declined: { updateMemory: ({ event }) => ({ message: event.reason }) },
      },
    },
    Unsure: {
      on: {
        Retry: {
          guard: O.shop.submit.retryable({ times: 2 }),
          actions: [O.shop.submit.retry()],
        },
        Done: { target: S.Submitted, updateMemory: () => ({ message: "Submitted" }) },
        Declined: { updateMemory: ({ event }) => ({ message: event.reason }) },
      },
    },
    Submitted: {},
  },
}));

export const checkoutRef = actorRef(CheckoutMachine, "main"); // existing (CheckoutDef has no Flow.input)
export const checkoutApp = app({ id: "shop", machines: { checkout: CheckoutMachine } }); // existing

export const checkoutSetup = runtimeSetup({          // existing
  app: checkoutApp,
  scope: "user-1",
  persistence: { captureMs: 0 },
  services: Layer.merge(OrderServiceLive, layerIndexedDb()),
});

export function CheckoutStatusBanner(props: { readonly claimOptions?: PersistenceClaimOptions }) {
  const status: PersistenceStatus = usePersistenceStatus();       // NEW hook (provider-bound, zero inspect leak)
  const claimPersistence = useClaimPersistence();                 // NEW hook (bound to active FlowProvider)
  const actor = useActorByRef(checkoutRef, {});                   // existing (`{}` guarantees non-null Actor)
  const note = useView(actor, (s) => s.memory.message);           // existing
  const [claimError, setClaimError] = useState<string | null>(null);

  if (status === "OwnershipLost") {
    return (
      <button type="button" onClick={() => window.location.reload()}>
        Another tab took over ({status}). Reload to resume saving.
      </button>
    );
  }

  if (status === "SecondTabNoPersistence") {
    return (
      <button
        type="button"
        onClick={() => {
          setClaimError(null);
          void claimPersistence({ steal: props.claimOptions?.steal ?? false })
            .then((next) => {
              if (next === "SecondTabNoPersistence") {
                setClaimError("Other tab is still actively saving");
              }
            })
            .catch((err) => setClaimError(String(err)));
        }}
      >
        Read-only tab ({note || claimError || "idle in other tab"}). Take over persistence here
      </button>
    );
  }

  return null;
}

export function CheckoutRoot() {
  return (
    <FlowProvider setup={checkoutSetup}>
      <CheckoutStatusBanner />
    </FlowProvider>
  );
}
```

---

## 3. Entity Store Rev 3 (`Entity`, `Domain`, `Answer`, & Escape Hatches): Complete Before / After

### Before (Shipped Pre-Redesign)
- Only full-entity `Card.Record` exists (no `Card.pick` partial schema); `write` requires full `.confirms` or misses
  partial PATCH `Confirming` tracking; domain reads lack `.carries`, `.alsoChanges`, `.staleOnChange()`, `.denied`, and
  plural `.gone`; `serverMatches` takes 1 arg without entity field refs; `ReadList.unordered()` stops chaining;
  `Domain.outcomes` requires explicit read `value: Flow.ignore`; no `O.<Domain>.invalidateAll`; `AnswerView` hides read
  errors on stale answers; omitted optional fields cannot distinguish `Absent` vs `Keep` across persistence.

### After (Normalized `Pick`, `.carries`, `Entity.fields`, `.denied`/`.gone`, `.alsoChanges`, `invalidateAll`)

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
// user-defined: NotFound, Forbidden, NetErr, NoReply, User, Issue, IssueRow, ownedByMe, IssuesApi, IssuesStream,
//               IssuesLayers, fetchIssue, searchIssues, countIssues, patchTitle, issueStream, countRead, IssuesDomain,
//               IssuesDef, IssuesMachine, issuesApp, issuesSetup, IssueBoard, IssueBoardRoot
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

export class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {}) {}
export class Forbidden extends Schema.TaggedError<Forbidden>()("Forbidden", {}) {}
export class NetErr extends Schema.TaggedError<NetErr>()("NetErr", {}) {}
export class NoReply extends Schema.TaggedError<NoReply>()("NoReply", {}) {}

export const User = entity({                         // existing
  id: "Issues/User",
  fields: {
    id: Schema.String,
    name: Schema.String,
    bio: Schema.optional(Schema.String),
    ver: Schema.Number,
  },
  primaryKey: "id",
  version: "ver",
});

export const Issue = entity({                        // existing
  id: "Issues/Issue",
  fields: {
    id: Schema.String,
    projectId: Schema.String,
    title: Schema.String,
    authorId: Schema.optional(Schema.String),
    body: Schema.optional(Schema.String),            // omitted in IssueRow => preserved when already loaded
    rank: Schema.Number,
    ver: Schema.Number,
  },
  primaryKey: "id",
  version: "ver",
});

// NEW: Pick schema keeping PK ("id") + Version ("ver")
export const IssueRow = Issue.pick("id", "projectId", "title", "authorId", "rank", "ver");

// NEW: Entity.where produces reusable version-free EntityPredicate<Id> (matches Entity.order style)
export const ownedByMe = Issue.where((r) => eq(r.authorId, "me"));

export class IssuesApi extends Context.Service<
  IssuesApi,
  {
    readonly getIssue: (input: { readonly id: string }) => Effect.Effect<
      { readonly issue: typeof IssueRow.Record.Type; readonly author: typeof User.Record.Type | null },
      NotFound | Forbidden | NetErr
    >;
    readonly search: (input: {
      readonly projectId: string;
      readonly q: string;
      readonly cursor: string | null;
    }) => Effect.Effect<
      {
        readonly items: ReadonlyArray<typeof Issue.Record.Type>;
        readonly users: ReadonlyArray<typeof User.Record.Type>;
        readonly nextCursor: string | null;
      },
      Forbidden
    >;
    readonly count: (input: { readonly projectId: string }) => Effect.Effect<{ readonly total: number }, Forbidden>;
    readonly rename: (
      input: { readonly id: string; readonly title: string },
      opts: { readonly idempotencyKey: string; readonly ifMatch: number | undefined },
    ) => Effect.Effect<{ readonly title: string; readonly projectId: string; readonly ver: number }, NoReply>;
  }
>()("Issues/Api") {}

export class IssuesStream extends Context.Service<
  IssuesStream,
  {
    readonly subscribe: (input: { readonly projectId: string }) => Stream.Stream<{
      readonly _tag: "TitleChanged";
      readonly id: string;
      readonly title: string;
      readonly ver: number;
    }>;
  }
>()("Issues/Stream") {}

export const IssuesLayers = Layer.merge(
  Layer.succeed(
    IssuesApi,
    IssuesApi.of({
      getIssue: (input) =>
        Effect.tryPromise({
          try: async () => {
            const res = await fetch(`/api/issues/${encodeURIComponent(input.id)}`);
            if (res.status === 404) throw new NotFound();
            if (res.status === 403) throw new Forbidden();
            if (!res.ok) throw new NetErr();
            return (await res.json()) as {
              readonly issue: typeof IssueRow.Record.Type;
              readonly author: typeof User.Record.Type | null;
            };
          },
          catch: (e) => (e instanceof NotFound || e instanceof Forbidden || e instanceof NetErr ? e : new NetErr()),
        }),
      search: (input) =>
        input.projectId === "restricted"
          ? Effect.fail(new Forbidden())
          : Effect.succeed({
              items: [] as ReadonlyArray<typeof Issue.Record.Type>,
              users: [] as ReadonlyArray<typeof User.Record.Type>,
              nextCursor: null as string | null,
            }),
      count: (input) =>
        input.projectId === "restricted" ? Effect.fail(new Forbidden()) : Effect.succeed({ total: 0 }),
      rename: (input, opts) =>
        Effect.tryPromise({
          try: async () => {
            const res = await fetch(`/api/issues/${encodeURIComponent(input.id)}`, {
              method: "PATCH",
              headers: {
                "content-type": "application/json",
                "idempotency-key": opts.idempotencyKey,
                ...(opts.ifMatch !== undefined ? { "if-match": String(opts.ifMatch) } : {}),
              },
              body: JSON.stringify({ title: input.title }),
            });
            if (!res.ok) throw new Error(String(res.status));
            return (await res.json()) as { readonly title: string; readonly projectId: string; readonly ver: number };
          },
          catch: () => new NoReply(),
        }),
    }),
  ),
  Layer.succeed(
    IssuesStream,
    IssuesStream.of({
      subscribe: () => Stream.make({ _tag: "TitleChanged" as const, id: "i1", title: "Live", ver: 5 }),
    }),
  ),
);

export const fetchIssue = resource({                 // existing
  id: "Issues/fetchOne",
  input: { id: Schema.String },
  output: Schema.Struct({ issue: IssueRow.Record, author: Schema.NullOr(User.Record) }),
  key: ["id"],
  services: [IssuesApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => Effect.flatMap(IssuesApi, (api) => api.getIssue(input)),
});

export const searchIssues = resource({               // existing
  id: "Issues/search",
  input: { projectId: Schema.String, q: Schema.String, cursor: Schema.NullOr(Schema.String) },
  output: Schema.Struct({
    items: Schema.Array(Issue.Record),
    users: Schema.Array(User.Record),
    nextCursor: Schema.NullOr(Schema.String),
  }),
  key: ["projectId", "q", "cursor"],
  services: [IssuesApi],
  staleTime: "10 seconds",
  gcTime: "2 minutes",
  lookup: (input) => Effect.flatMap(IssuesApi, (api) => api.search(input)),
});

export const countIssues = resource({                // existing
  id: "Issues/count",
  input: { projectId: Schema.String },
  output: Schema.Struct({ total: Schema.Number }),
  key: ["projectId"],
  services: [IssuesApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => Effect.flatMap(IssuesApi, (api) => api.count(input)),
});

export const patchTitle = transaction({              // existing
  id: "Issues/patchTitle",
  input: { id: Schema.String, title: Schema.String },
  output: Schema.Struct({ title: Schema.String, projectId: Schema.String, ver: Schema.Number }),
  key: ["id"],
  concurrency: "serialize",
  guarded: true,
  services: [IssuesApi],
  commit: (input, { attempt, basedOn }) =>
    Effect.flatMap(IssuesApi, (api) =>
      api
        .rename(input, {
          idempotencyKey: attempt.id,
          ifMatch: Option.getOrUndefined(Option.filter(basedOn, Predicate.isNumber)),
        })
        .pipe(Effect.catchTag("NoReply", (err) => Outcome.unknown(err))),
    ),
});

export const issueStream = stream({                  // existing
  id: "Issues/stream",
  delivers: "every",
  input: { projectId: Schema.String },
  output: Schema.Struct({
    _tag: Schema.Literal("TitleChanged"),
    id: Schema.String,
    title: Schema.String,
    ver: Schema.Number,
  }),
  key: ["projectId"],
  services: [IssuesStream],
  subscribe: (input) => Stream.unwrap(Effect.map(IssuesStream, (s) => s.subscribe(input))),
});

const countRead = read(countIssues)
  .derivedFrom(Issue, ["projectId"])
  .where(({ record, input }) => eq(record.projectId, input.projectId))
  .denied(["Forbidden"]);

export const IssuesDomain = domain("Issues", {
  detail: read(fetchIssue)
    .one(IssueRow, ({ output }) => output.issue)     // CHANGED: accepts Pick & optional extractor
    .byKey(({ input }) => ({ id: input.id }))
    .carries("author", User, ({ output }) => (output.author ? [output.author] : [])) // NEW
    .gone(["NotFound"])                              // CHANGED: array of tags
    .denied(["Forbidden"]),                          // NEW
  search: read(searchIssues)
    .list(Issue, ({ output }) => output.items)
    .carries("users", User, ({ output }) => output.users) // NEW
    .where(({ record, input }) =>
      and(eq(record.projectId, input.projectId), serverMatches(input.q, [record.title])), // CHANGED
    )
    .pagedBy("cursor", ({ output }) => output.nextCursor)
    .denied(["Forbidden"])                           // NEW
    .staleOnChange(),                                // NEW
  count: countRead,
  rename: write(patchTitle)
    .fields(Issue, ["title"])                        // NEW: partial PATCH confirmed via Confirming
    .predicts(({ input }) => Issue.patch({ id: input.id }, { title: input.title }))
    .confirms(({ input, output }) => Issue.delta({ id: input.id }, { ver: output.ver })) // omits title -> Confirming confirms
    .alsoChanges(({ output }) => [countRead.where({ projectId: output.projectId })]), // NEW
  events: listen(issueStream)
    .as([Issue], (ev) => Issue.delta({ id: ev.id }, { title: ev.title, ver: ev.ver }))
    .covers(({ record, input }) => eq(record.projectId, input.projectId)),
});

export const IssuesDef = definition({                // existing
  id: "Issues/Board",
  states: ["Ready"],
  memory: { projectId: Flow.input(Schema.String), q: Flow.initial(Schema.String, "") },
  events: { SetQuery: { q: Schema.String }, Rename: { id: Schema.String, title: Schema.String }, More: {}, SwitchRole: {} },
  operations: () => ({
    // CHANGED: provided read/listen entries omit boilerplate `value: Flow.ignore`; failure handlers stay explicit
    issues: IssuesDomain.outcomes({
      detail: { failure: { NotFound: Flow.ignore, Forbidden: Flow.ignore, NetErr: Flow.ignore } },
      search: { failure: { Forbidden: Flow.ignore } },
      count: { failure: { Forbidden: Flow.ignore } },
      rename: { success: Flow.ignore, failure: {}, unknown: Flow.ignore },
    }),
  }),
});

export const IssuesMachine = machine(IssuesDef, ({ S, O }) => ({
  default: S.Ready,
  states: {
    Ready: {
      activities: [
        O.issues.search.subscribe(({ memory }) => ({ projectId: memory.projectId, q: memory.q, cursor: null })),
        O.issues.count.subscribe(({ memory }) => ({ projectId: memory.projectId })),
        O.issues.events.subscribe(({ memory }) => ({ projectId: memory.projectId })),
      ],
      on: {
        SetQuery: { updateMemory: ({ event }) => ({ q: event.q }) },
        Rename: { actions: [O.issues.rename.commit(({ event }) => event)] },
        More: { actions: [O.issues.search.more(({ memory }) => ({ projectId: memory.projectId, q: memory.q }))] },
        SwitchRole: { actions: [O.issues.invalidateAll] }, // NEW: domain-wide invalidate on role change (full logout calls rt.dispose({ forget: true }))
      },
    },
  },
}));

export const issuesApp = app({ id: "issues-app", machines: { board: IssuesMachine } }); // existing

export function IssueBoard(props: { readonly projectId: string }) {
  const actor = useActorByRef(useMemo(() => actorRef(IssuesMachine, { projectId: props.projectId }), [props.projectId]), {}); // existing
  const vm = useView(actor, (s) => {
    const search = IssuesDomain.search.get(s, { projectId: props.projectId, q: s.memory.q });
    const count = IssuesDomain.count.get(s, { projectId: props.projectId });
    const total = count?.state === "Landed" ? count.value.total : undefined; // NEW: DerivedAnswerView<V, G, D>
    if (!search || search.state === "Pending") {
      return { status: "loading" as const, q: s.memory.q, total, lastError: search?.lastError };
    }
    if (search.state === "Denied") return { status: "forbidden" as const, error: search.error };
    if (search.state === "Gone") return { status: "missing" as const, error: search.error };
    return {
      status: "ready" as const,
      q: s.memory.q,
      stale: search.stale,
      lastError: search.lastError,
      total,
      items: search.items.map((item) => {
        const author = item.authorId ? User.get(s, { id: item.authorId }) : undefined;
        return {
          issue: item,
          author: author && !User.isDeleted(author) ? author.name : undefined,
        };
      }),
    };
  });
  if (vm.status === "loading") return <div>{vm.lastError ? `Error: ${String(vm.lastError)}` : "Loading..."}</div>;
  if (vm.status === "forbidden") return <div>Forbidden: {String(vm.error)}</div>;
  if (vm.status === "missing") return <div>Missing: {String(vm.error)}</div>;
  return (
    <section>
      <input value={vm.q} onChange={(e) => actor.send({ _tag: "SetQuery", q: e.currentTarget.value })} />
      {vm.total !== undefined ? <div>Total: {vm.total}</div> : null}
      {vm.lastError ? <div>Refresh failed: {String(vm.lastError)}</div> : null}
      {vm.items.map((row) => (
        <div key={row.issue.id}>
          {row.issue.title} ({row.author ?? "No author"})
        </div>
      ))}
    </section>
  );
}

export const issuesSetup = runtimeSetup({            // existing
  app: issuesApp,
  services: Layer.merge(IssuesLayers, layerMemory()),
});

export function IssueBoardRoot(props: { readonly projectId: string }) {
  return (
    <FlowProvider setup={issuesSetup}>
      <IssueBoard projectId={props.projectId} />
    </FlowProvider>
  );
}
```

---

## 4. Real-World Use Cases & Explicit Out-of-Scope Boundaries

| Real-World Case                                             | Supported Flow API Pattern                                                                                                                                                                                                                           | Refused / Out-of-Scope & Why                                                                                                                                                                                           | Escape Hatch / App Pattern                                                                                                                                          |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. E-commerce cart & checkout**                           | `guarded: true` (`attempt.id` + `basedOn`), `concurrency: "serialize"` (`RecordQueue`), `Unknown` holds `Held` + `uncertain: true`; `Second` declines shared writes `NotSent { NoPersistence }`.                                                     | Client price/stock math (`O.x.setData`, `Domain.read.{add, remove}`) & silent post-reload submit of queued `WaitRecord`s (`NotSent { Restored }`). *Why:* prevents double-charges & client/server drift.               | Re-read totals via `.one`/`.list` on reload and show `useClaimPersistence()` banner in `Second`.                                                                    |
| **2. Multi-tab collaborative doc editor**                   | Discrete `guarded` metadata/revision saves via `EntityStore` + `TabChannel` sync + per-tab `persist: false` UI/cursor state in `Second`.                                                                                                             | Keystroke CRDT / OT over IDB, multi-writer IDB persistence, and `persist: "tab"` (`sessionStorage`). *Why:* IDB thrashes on every keystroke; single-`Owner` avoids split-brain.                                        | Keep keystroke CRDT (e.g. Yjs over `BroadcastChannel`+IDB, or `SharedWorker` on desktop) outside `EntityStore`; persist committed doc versions via `Owner`.         |
| **3. Chat with uploads & outbox**                           | `serialize` outbox + `listen` stream (`UnechoedWrite` `Schema.toEquivalence`) + `.gone` `Tombstone`; `persist: false` upload task yielding `attachmentId` (`Second` declines persisted sends; @spec.Host.R22 separates upload actors).               | Storing `File` / `Blob` binaries in `EntityStore`, `Head.claims`, or `TabChannel`, or versionless `Entity.delta` (`Act.VersionRequiredOnDelta`). *Why:* `Records` codecs require canonical JSON Schema values.         | Upload binary via independent `persist: false` worker/service, then send JSON `attachmentId` through persisted outbox.                                              |
| **4. Paginated / filtered / sorted live dashboards**        | `Entity.order` (full `PK` tail), cursor `pagedBy` + `O.x.more`, `.carries`, `.derivedFrom` (`DerivedAnswerView`), `.unordered()`, `.unaffectedBy`, `.staleOnChange()`, `O.x.clear` (`O.<Domain>.<entry>.clear`), `invalidateAll`.                    | Non-PK string sorts (`WrongKind` static check; runtime `HiddenOrder` downgrades ties), offset splicing, `O.x.setData`, or local filtering over `serverMatches(...)` (`Maybe`). *Why:* server score order stays remote. | Pair `serverMatches(input, fields)` with `.staleOnChange()` or explicit `refetch` / `O.<Domain>.<entry>.clear`.                                                     |
| **5. Auth, logout & account switch**                        | `.denied(["Forbidden"])` (`AnswerView.state === "Denied"`, tag persisted across reload), `O.<Domain>.invalidateAll`, per-account `scope` (`ScopeCleared` syncs across tabs; `Frozen` `Second` verifies `scopeEpoch !== bootScopeEpoch`).             | Swapping `scope` mid-session inside one `Runtime`, `persistence` without `scope` (@spec.Host.R24), or unredacted `sensitive` PKs in SSR `Answer.parts`. *Why:* store & locks bind `(app, scope)` at boot.              | Construct an external `Runtime` (`<FlowProvider runtime={rt}>`) so logout can call `rt.dispose({ forget: true })` and mount a fresh `Runtime` keyed by new `scope`. |
| **6. Offline-to-online reconnect**                          | `ForcedRepair` (`1..3` -> `Overdue`, keeping fields across `500`), automatic `Input.ConnectionRestored` re-ask + explicit `O.x.retry()` reusing `attempt.id` (`EdgePhase.Backoff` separately backs off local IDB store refusals).                    | Silent auto-replay of stale un-sent business queues hours later after reconnect. *Why:* blind deferred submits risk stale permissions/prices.                                                                          | Model explicit pending-draft queue state in app memory and let user confirm `retry()` / submit when online.                                                         |
| **7. Safari bfcache, Chrome freeze & Android WebView**      | `Edge.suspend()` + `Store.suspend()` before `pagehide(persisted=true)` (zero IDB writes), Safari `wasOwner` reload on `pageshow`, Chrome `pauseAndDrain` (`hidden()` `Resume`) / `verifyClaim()`, WebView `ClaimAttempt` channel tie-break.          | Resuming a writing `Owner` across Safari `bfcache` in-place without reload (Safari hangs `12/12` on suspended IDB reads). *Why:* platform IDB connection suspension defect.                                            | Persist user workflow position so Safari reload restores state cleanly (`wasOwner: false` calls `Store.suspend()` & syncs via `scopeEpoch`!).                       |
| **8. 3+ concurrent tabs**                                   | Silent `Cmd+Click` `Second` read-only boot, zero duplicate `RepairHeap` storms (both visible & hidden `Second` tabs mark `Marked("peer")`), `RELOAD_GRACE_MS` (`300 ms`), cooperative handover (`Edge.promote()`), `claimPersistence({ steal })`.    | Concurrent multi-tab active IDB writers or in-place un-reloaded re-promotion of `"OwnershipLost"` (`Fenced`). *Why:* prevents IDB claim ping-pong and torn reads.                                                      | Wire `usePersistenceStatus()` + `useClaimPersistence()` for explicit user handoff or reload on `"OwnershipLost"`.                                                   |
| **9. Partial patches, `Gone` deletes, version skew & T172** | `write.fields` + `ConfirmingTracker` (`ok && !present` advances carriers cleanly), `.gone` `Tombstone` (`oldestRunning` across `.carries`), `EntityView.contested` on `Equal` clash, `T172` displaced `StillUnknown` + echo watch via `Move.Answer`. | Auto-merging `Equal`-version user edits silently, `concurrency: "cancel"` on predicting writes, or un-confirmed versioned deletes (`DeleteVersionMissing`). *Why:* avoids silently overwriting collaborator data.      | Add monotonic `version` fields + `guarded: true`, render `contested` / `uncertain`, and handle `Conflict` explicitly.                                               |
