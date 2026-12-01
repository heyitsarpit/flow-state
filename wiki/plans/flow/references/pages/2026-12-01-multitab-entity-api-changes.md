---
page multitab-entity-api-changes
description Public API and host behavior changes for Multi-Tab (@task.V3.T27) and Entity Store Rev 3 (@task.V3.T171).
---
# Multi-tab and Entity Store v3: public API changes (2026-12-01)

**Bottom line:** One coherent developer model across Multi-Tab (@proposal.multitab-coherent-handover) and Entity Store
Rev 3 (@proposal.entity-store-rev3): persistence stays safely single-writer with seamless cooperative handover, zero
background `Cmd+Click` lock theft, live cross-tab confirmed entity sync, partial `Pick`/`Entity.fields` support,
`EntityView.error`/`AnswerView.error`, and full `RuntimeCut.domains` inspection (`Host`, `EntityStore`).
and full `RuntimeCut.domains` inspection.

---

## 1. Inventory: Added, Changed, Renamed, Refused

### Multi-Tab Root, React, Store, & Stories
- **`PersistenceStatus`** (**NEW** type): `"Persisted" | "SecondTabNoPersistence" | "OwnershipLost" | "NoPersistence"`
  exported from `"flow-state"` and `"flow-state/inspect"`.
- **`PersistenceClaimOptions`** (**NEW** type): `{ readonly steal?: boolean }` (`steal` defaults to `false`).
- **`Runtime.persistenceStatus()`** (**NEW**): Synchronous current `PersistenceStatus` derived from `world.ownership`.
- **`Runtime.claimPersistence(options?)`** (**NEW**): Returns `Effect<PersistenceStatus, StorageFailure>`.
- **`RuntimeCut.persistence`** (**CHANGED**): Widens union with `"OwnershipLost"` (`Fenced`).
- **`usePersistenceStatus()`** & **`useClaimPersistence()`** (**NEW** React hooks in `"flow-state/react"`).
- **`Store` service optional members** (**NEW**): `loadReadOnly`, `suspend`, `verifyClaim`, `close`.
- **`Fake.locks` & `Fake.storage` + Story steps** (**NEW**): `Fake.locks.{silentLose,reject,absent}`,
  `Fake.storage.failComplete`, `focus(tab)`, `openTab(tab, { hidden })`, `claimPersistence(tab?)`,
  `hide`/`show({ persisted })`.
- **`secondTab` evidence latch** (**DROPPED**): Removed `evidence-log.secondTab()`; status derives cleanly from `World`.

### Entity & Domain DSL, Operators, & Snapshots
- **`EntityPick` via `Entity.pick(...fields)`** (**NEW**): Normalized partial Schema keeping PK + version.
- **`Entity.where(fn)`** (**NEW**): Version-free `RecordRefs<F>` predicate builder (`EntityPredicate<Id>`).
- **`write(tx).fields(E, fieldNames)`** (**NEW**): Partial `PATCH` fields confirmed via `Confirming` reads.
- **`read(c).one(E | Pick, extractor?)`** (**CHANGED**): Accepts `EntityPick` targets and nested output extractor.
- **`.carries(name, E, at, opts?)`** (**NEW**): Normalizes secondary records from nested payloads.
- **`.alsoChanges(targets)`** (**NEW**): Targets derived/server-ranked queries (`Entity.where` / standalone reads).
- **`.staleOnChange()`** (**NEW**): Marks query stale (`Marked`) instead of background repairs.
- **`.denied(tags)` & `.gone(tags | tag)`** (**NEW / CHANGED**): First-class `Denied` state; `GoneDeniedOverlap` check.
- **`serverMatches(input, fields)`** (**CHANGED**): Takes field refs; legacy 1-arg emits `ServerMatchesReadsNothing`.
- **`ReadList.unordered()`** (**CHANGED**): Returns chainable `ReadList` instead of closed `DomainReadEntry`.
- **`Domain.outcomes(...)`** (**CHANGED**): Omitted read/listen `value`/`success` default cleanly to `Flow.ignore`.
- **`O.<Domain>.invalidateAll`** (**NEW**): Marks stale and refetches domain answers (auth/role change escape hatch).
- **`AnswerView`** (**CHANGED**): `{ state: "Pending" | "Landed" | "Gone" | "Denied", stale, error?, items?, hasMore }`.
- **`EntityView.contested` & `.missing`** (**NEW / CHANGED**): `contested` exposes version contests; confirmed `Absent`
  optional fields omit cleanly from `missing`.
- **`Entity.get` / `Domain.entry.get`** (**CHANGED**): Per-actor `SnapshotDeps` `O(affected + expired)` reactivity.
- **`RuntimeCut.domains`** (**CHANGED**): Fixed `entity/` prefix bug; exposes confirmed, unconfirmed, contested,
  claims, queues, marks, forced repairs, `answers`, and `listen`.
- **Refused / Kept Out:** `persist: "tab"`, `O6` unpersisted writes in `Second`, and `Domain.read.{clear,add,remove}`.

---

## 2. Multi-Tab Lifecycle & Persistence Control: Complete Before / After

### Before (Shipped Pre-T27)
- A second tab calls `ScopeLock.claim` -> gets `SecondTabNoPersistence`, writes the permanent `evidence.secondTab()`
  latch, sets `EdgePhase.Closed()`, never loads IDB data, and stays stranded forever even after Tab 1 closes.
- `onPagehide`/`onPageshow` ignore `persisted`; Chrome `freeze`/`resume` is unhandled; Android Chrome falls back to
  uncoordinated writes without live fencing over `BroadcastChannel`; no runtime or React status API exists.

### After (Coordinated Handover + Live Entity Sync + `PersistenceStatus`)

```tsx
// existing: Context, Effect, Layer, Schema, actorRef, app, definition, machine, transaction, domain, entity, write,
//           runtimeSetup, layerIndexedDb, Flow, FlowProvider, useActorByRef, useView
// NEW: PersistenceStatus, PersistenceClaimOptions, Runtime.persistenceStatus, Runtime.claimPersistence,
//      usePersistenceStatus, useClaimPersistence, Store.{loadReadOnly,suspend,verifyClaim,close}, TabChannel
// user-defined: OrderItem, OrderApiError, OrderService, submitOrderTx, OrderDomain, CheckoutDef, CheckoutMachine,
//               checkoutRef, checkoutApp, checkoutSetup, CheckoutStatusBanner, CheckoutRoot
import { Context, Effect, Layer, Schema } from "effect";
import { useState } from "react";
import {
  actorRef,                                          // existing
  app,                                               // existing
  definition,                                        // existing
  domain,                                            // existing
  entity,                                            // existing
  Flow,                                              // existing
  machine,                                           // existing
  type PersistenceClaimOptions,                      // NEW
  type PersistenceStatus,                            // NEW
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

export class OrderService extends Context.Service<
  OrderService,
  {
    readonly submitOrder: (
      input: { readonly id: string; readonly qty: number; readonly rev: number },
      key: string,
    ) => Effect.Effect<{ readonly rev: number }, OrderApiError>;
  }
>()("Shop/OrderService") {}

export const OrderServiceLive = Layer.succeed(
  OrderService,
  OrderService.of({
    submitOrder: (input, key) =>
      Effect.tryPromise({
        try: async () => {
          const res = await fetch(`/api/orders/${encodeURIComponent(input.id)}`, {
            method: "POST",
            headers: { "idempotency-key": key, "if-match": String(input.rev), "content-type": "application/json" },
            body: JSON.stringify({ qty: input.qty }),
          });
          if (!res.ok) throw new Error(String(res.status));
          return (await res.json()) as { readonly rev: number };
        },
        catch: (e) => new OrderApiError({ code: String(e) }),
      }),
  }),
);

export const submitOrderTx = transaction({           // existing
  id: "Shop/submitOrder",
  input: { id: Schema.String, qty: Schema.Number, rev: Schema.Number },
  output: Schema.Struct({ rev: Schema.Number }),
  key: ["id"],
  concurrency: "reject",
  guarded: true,
  services: [OrderService],
  commit: (input, { attempt }) =>
    Effect.flatMap(OrderService, (svc) => svc.submitOrder(input, attempt.id)),
});

export const OrderDomain = domain("Shop", {          // existing
  submit: write(submitOrderTx)
    .predicts(({ input }) => OrderItem.patch({ id: input.id }, { qty: input.qty }))
    .confirms(({ input, output }) => OrderItem.delta({ id: input.id }, { qty: input.qty, rev: output.rev })),
});

export const CheckoutDef = definition({              // existing
  id: "Shop/Checkout",
  persist: true,                                     // existing: survives reload & hands over on tab focus/close
  states: ["Editing", "Submitted"],
  memory: { message: Flow.initial(Schema.String, "") },
  events: { Submit: { id: Schema.String, qty: Schema.Number, rev: Schema.Number } },
  internalEvents: { Done: {}, Declined: { reason: Schema.String } },
  operations: ({ E }) => ({
    shop: OrderDomain.outcomes({
      submit: {
        success: E.Done,
        failure: { OrderApiError: Flow.ignore },
        unknown: Flow.ignore,
        notSent: E.Declined.from((e) => ({
          reason: e._tag === "NoPersistence" ? "Active in another tab" : e._tag,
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
  const actor = useActorByRef(checkoutRef);                       // existing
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
// existing: Context, Effect, Layer, Option, Schema, Stream, actorRef, app, entity, domain, read, write, listen,
//           and, eq, definition, machine, transaction, resource, stream, Flow, useActorByRef, useView, serverMatches
// NEW: entity.pick, entity.where, write(tx).fields, .carries, .alsoChanges, .staleOnChange, .denied, .gone(tags),
//      O.<Domain>.invalidateAll, AnswerView.error, EntityView.contested
// CHANGED: serverMatches(input, fields), ReadList.unordered() (chainable), read(c).one(Pick | Entity, extractor?),
//          Domain.outcomes omitted read/listen default handlers, EntityView.missing omits confirmed Absent fields
// user-defined: User, Issue, IssueRow, ownedByMe, NotFound, Forbidden, NetErr, NoReply, IssuesApi, IssuesStream,
//               fetchIssue, searchIssues, countIssues, patchTitle, issueStream, countRead, IssuesDomain, IssuesDef,
//               IssuesMachine, issuesApp, IssueBoard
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
        Effect.succeed({ title: input.title, projectId: "p1", ver: (opts.ifMatch ?? 0) + 1 }).pipe(
          Effect.mapError(() => new NoReply()),
        ),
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
      api.rename(input, { idempotencyKey: attempt.id, ifMatch: Option.getOrUndefined(basedOn) }).pipe(
        Effect.catchTag("NoReply", (err) => Outcome.unknown(err)),
      ),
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
    .confirms(({ input, output }) => Issue.delta({ id: input.id }, { title: output.title, ver: output.ver }))
    .alsoChanges(({ output }) => [countRead.where({ projectId: output.projectId })]), // NEW
  events: listen(issueStream)
    .as([Issue], (ev) => Issue.delta({ id: ev.id }, { title: ev.title, ver: ev.ver }))
    .covers(({ record, input }) => eq(record.projectId, input.projectId)),
});

export const IssuesDef = definition({                // existing
  id: "Issues/Board",
  states: ["Ready"],
  memory: { projectId: Flow.input(Schema.String), q: Flow.initial(Schema.String, "") },
  events: { Rename: { id: Schema.String, title: Schema.String }, More: {}, SignOutOrSwitchRole: {} },
  operations: () => ({
    // CHANGED: read/listen omit boilerplate `value: Flow.ignore` while failure handlers remain explicit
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
        Rename: { actions: [O.issues.rename.commit(({ event }) => event)] },
        More: { actions: [O.issues.search.more(({ memory }) => ({ projectId: memory.projectId, q: memory.q }))] },
        SignOutOrSwitchRole: { actions: [O.issues.invalidateAll] }, // NEW: domain-wide invalidate
      },
    },
  },
}));

export const issuesApp = app({ id: "issues-app", machines: { board: IssuesMachine } }); // existing

export function IssueBoard(props: { readonly projectId: string; readonly q: string }) {
  const actor = useActorByRef(actorRef(IssuesMachine, { projectId: props.projectId }), {}); // existing
  const vm = useView(actor, (s) => {
    const search = IssuesDomain.search.get(s, { projectId: props.projectId, q: props.q });
    if (!search || search.state === "Pending") return { status: "loading" as const, error: search?.error };
    if (search.state === "Denied") return { status: "forbidden" as const, error: search.error };
    if (search.state === "Gone") return { status: "missing" as const, error: search.error };
    return {
      status: "ready" as const,
      stale: search.stale,
      error: search.error,
      items: search.items.map((item) => {
        const author = item.authorId ? User.get(s, { id: item.authorId }) : undefined;
        return {
          issue: item,
          author: author && !("_tag" in author) ? author.name : undefined,
        };
      }),
    };
  });
  if (vm.status === "loading") return <div>Loading...</div>;
  if (vm.status === "forbidden") return <div>Forbidden: {vm.error}</div>;
  if (vm.status === "missing") return <div>Missing: {vm.error}</div>;
  return (
    <section>
      {vm.items.map((row) => (
        <div key={row.issue.id}>
          {row.issue.title} ({row.author ?? "No author"})
        </div>
      ))}
    </section>
  );
}
```
